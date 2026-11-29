package com.auto366.mobile.app

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.Rational
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewGroup
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * App 级原生能力（画中画 / 按包名启动应用）。
 *
 * 画中画里不能依赖 RN / WebView 的内容——进入 PiP 时 Activity 进入 paused 状态，
 * Fabric 的帧调度与 WebView 合成都会停掉，普通 View（TextView）的 setText 也不会
 * 触发 PiP 表面的重绘。所以这里维护一份**原生日志环形缓冲**，用一个 `SurfaceView`
 * 直接把日志画到自己的 surface 上、`unlockCanvasAndPost` 推帧给合成器——与视频
 * PiP 同理，即使 JS 线程 / Choreographer 被冻结也能持续刷新。
 *
 * 关键：覆盖层必须在 **进入 PiP 之前** 挂到 Activity 上（此时 Activity 还在
 * 前台、surface 会被合成器正常接管），否则进入 PiP 后才添加的 surface 要等窗口
 * 缩放才会被重新合成。
 *
 * 渲染内容：从上往下显示最近的多条监听日志，每条最多两行（超出省略号），能放几条
 * 放几条；文字/背景颜色与监听日志栏的主题一致；日志四周留边距；窗口竖屏 9:16。
 */
class Auto366AppModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "Auto366App"

  /** 追加一条监听日志栏日志到原生缓冲（level 决定颜色，dark 决定主题）。 */
  @ReactMethod
  fun appendLog(level: String, text: String, dark: Boolean) {
    Companion.append(level ?: "normal", text ?: "", dark)
  }

  /** 清空 PiP 日志缓冲（应用内清空日志时同步调用）。 */
  @ReactMethod
  fun clearLogs() {
    Companion.clear()
  }

  /** 进入画中画；成功（系统接受）返回 true，否则 false。 */
  @ReactMethod
  fun enterPip(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      promise.resolve(false)
      return
    }
    mainHandler.post {
      // 先挂上覆盖层，再进 PiP：surface 必须在 PiP 过渡前就被合成器接管。
      Companion.show(activity)
      val params = PictureInPictureParams.Builder()
        .setAspectRatio(Rational(9, 16))
        .build()
      val ok = try {
        activity.enterPictureInPictureMode(params)
      } catch (_: Exception) {
        false
      }
      promise.resolve(ok)
    }
  }

  /** 退出画中画（把 Activity 重新拉到前台）。 */
  @ReactMethod
  fun exitPip(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    val ok = if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        val intent = activity.intent
        if (intent != null) {
          intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
          activity.startActivity(intent)
          true
        } else {
          false
        }
      } catch (_: Exception) {
        false
      }
    } else {
      false
    }
    promise.resolve(ok)
  }

  /** 当前设备是否支持画中画。 */
  @ReactMethod
  fun isPipSupported(promise: Promise) {
    promise.resolve(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
  }

  /** 当前是否已经处于画中画。 */
  @ReactMethod
  fun isInPip(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    promise.resolve(
      activity != null &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        activity.isInPictureInPictureMode
    )
  }

  /**
   * 拉起另一个应用（可先进入画中画）。
   *
   * 天学网手机版包名 `com.up366.mobile`。按包名启动不经过 scheme，系统不会把
   * `up366mobile://` 当成 Toast 弹出来；只有 `packageName` 为空时才退回 `url`。
   */
  @ReactMethod
  fun launchApp(packageName: String?, url: String?, pictureInPicture: Boolean, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.resolve("no-activity")
      return
    }
    val intent: Intent? = when {
      !packageName.isNullOrEmpty() -> activity.packageManager.getLaunchIntentForPackage(packageName)
      !url.isNullOrEmpty() -> try {
        Intent(Intent.ACTION_VIEW, Uri.parse(url))
      } catch (_: Exception) {
        null
      }
      else -> null
    }
    if (intent == null) {
      promise.resolve("not-found")
      return
    }
    mainHandler.post {
      if (pictureInPicture && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        // 先挂覆盖层再进 PiP，保证 surface 在 PiP 过渡前就绪。
        Companion.show(activity)
        try {
          activity.enterPictureInPictureMode(PictureInPictureParams.Builder().build())
        } catch (_: Exception) {
          // 系统拒绝画中画时仍继续正常启动，不让按钮点了没反应。
        }
      }
      // 连着调用会把画中画动画打断，稍作延迟再拉起目标应用。
      val delay = if (pictureInPicture) 400L else 0L
      mainHandler.postDelayed({
        try {
          activity.startActivity(intent)
        } catch (_: Exception) {
          // 目标应用不存在等场景，忽略。
        }
      }, delay)
      promise.resolve(if (pictureInPicture) "pip" else "plain")
    }
  }

  companion object {
    private const val MAX_LINES = 200

    // 画布设计尺寸（逻辑像素），与 iOS 的 450x800 一致；按 density 换算成像素缓冲。
    private const val DESIGN_W = 450
    private const val DESIGN_H = 800
    // 日志四周边距（逻辑像素）。
    private const val PAD = 20

    private data class Line(val level: String, val text: String)

    private val lines = ArrayDeque<Line>()
    private val mainHandler = Handler(Looper.getMainLooper())

    private var surfaceView: SurfaceView? = null
    private var overlayHost: Activity? = null
    private var darkTheme = false
    private var surfaceWidth = 0
    private var surfaceHeight = 0
    private var density = 1f
    private var bufferW = DESIGN_W
    private var bufferH = DESIGN_H

    @JvmStatic
    fun append(level: String, text: String, dark: Boolean) {
      val cleaned = text.replace(Regex("\\s+"), " ").trim()
      if (cleaned.isEmpty()) {
        return
      }
      darkTheme = dark
      synchronized(lines) {
        lines.addLast(Line(level, cleaned))
        while (lines.size > MAX_LINES) {
          lines.removeFirst()
        }
      }
      requestRender()
    }

    @JvmStatic
    fun clear() {
      synchronized(lines) { lines.clear() }
      requestRender()
    }

    /** 由 `MainActivity.onPictureInPictureModeChanged` 调用。 */
    @JvmStatic
    fun onPipModeChanged(activity: Activity, isInPip: Boolean) {
      if (isInPip) {
        show(activity)
      } else {
        hide(activity)
      }
    }

    private fun snapshot(): Pair<List<Line>, Boolean> =
      synchronized(lines) { lines.toList() to darkTheme }

    private fun requestRender() {
      if (surfaceView != null) {
        mainHandler.post { render() }
      }
    }

    private fun show(activity: Activity) {
      if (surfaceView != null && overlayHost === activity) {
        render()
        return
      }
      hide(overlayHost)

      density = activity.resources.displayMetrics.density
      bufferW = (DESIGN_W * density).toInt().coerceAtLeast(1)
      bufferH = (DESIGN_H * density).toInt().coerceAtLeast(1)

      val sv = SurfaceView(activity)
      sv.setZOrderOnTop(true)
      sv.holder.setFormat(PixelFormat.OPAQUE)
      sv.holder.addCallback(object : SurfaceHolder.Callback {
        override fun surfaceCreated(holder: SurfaceHolder) {
          // 固定缓冲尺寸，避免 surface 因 Activity 暂停/未布局而取到 0 尺寸。
          holder.setFixedSize(bufferW, bufferH)
          render()
        }

        override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
          surfaceWidth = width
          surfaceHeight = height
          render()
        }

        override fun surfaceDestroyed(holder: SurfaceHolder) {
          surfaceWidth = 0
          surfaceHeight = 0
        }
      })

      surfaceView = sv
      overlayHost = activity
      try {
        activity.addContentView(
          sv,
          ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
          ),
        )
      } catch (_: Exception) {
        surfaceView = null
        overlayHost = null
        return
      }
      render()
    }

    private fun hide(activity: Activity?) {
      val sv = surfaceView ?: return
      surfaceView = null
      overlayHost = null
      surfaceWidth = 0
      surfaceHeight = 0
      mainHandler.post {
        try {
          val parent = sv.parent
          if (parent is ViewGroup) {
            parent.removeView(sv)
          }
        } catch (_: Exception) {
          // 视图可能已被系统移除。
        }
      }
    }

    /** 把一帧日志画到 surface 上并提交。 */
    private fun render() {
      val sv = surfaceView ?: return
      var w = surfaceWidth
      var h = surfaceHeight
      if (w <= 0 || h <= 0) {
        w = bufferW
        h = bufferH
      }
      if (w <= 0 || h <= 0) {
        return
      }
      val canvas = try {
        sv.holder.lockCanvas()
      } catch (_: Exception) {
        null
      } ?: return
      try {
        drawFrame(canvas, w, h)
      } finally {
        try {
          sv.holder.unlockCanvasAndPost(canvas)
        } catch (_: Exception) {
          // surface 可能刚被销毁。
        }
      }
    }

    private fun drawFrame(canvas: Canvas, w: Int, h: Int) {
      val (all, dark) = snapshot()
      canvas.drawColor(backgroundColor(dark))

      val paint = TextPaint().apply {
        isAntiAlias = true
        typeface = Typeface.DEFAULT
        // 与 iOS 450pt 宽、26pt 字号同比例，随 density 换算成像素。
        textSize = 26f * density
      }
      val lineHeight = (paint.fontMetrics.descent - paint.fontMetrics.ascent)
        .toInt().coerceAtLeast(1)

      val padX = (PAD * density).toInt()
      val padY = (PAD * density).toInt()
      val textWidth = (w - 2 * padX).coerceAtLeast(1)
      val maxTotalLines = ((h - 2 * padY) / lineHeight).coerceAtLeast(1)

      if (all.isEmpty()) {
        drawEntry(canvas, "暂无日志", colorFor("normal", dark), paint, textWidth, padX.toFloat(), padY.toFloat())
        return
      }

      // 从最新往旧取，每条最多两行，累计行数直到填满窗口。
      val picked = ArrayList<Line>()
      var used = 0
      for (line in all.asReversed()) {
        val n = countLines(line.text, paint, textWidth)
        if (used + n > maxTotalLines) break
        picked.add(line)
        used += n
        if (used >= maxTotalLines) break
      }
      picked.reverse()

      var y = padY.toFloat()
      for (line in picked) {
        val height = drawEntry(canvas, line.text, colorFor(line.level, dark), paint, textWidth, padX.toFloat(), y)
        y += height
        if (y >= h - padY) break
      }
    }

    /** 构造一条最多两行、末尾省略号的布局（复制 paint 以免不同条目的颜色互相污染）。 */
    private fun buildLayout(text: String, paint: TextPaint, width: Int, color: Int): StaticLayout {
      val p = TextPaint(paint)
      p.color = color
      return StaticLayout.Builder
        .obtain(text, 0, text.length, p, width)
        .setMaxLines(2)
        .setEllipsize(TextUtils.TruncateAt.END)
        .setIncludePad(false)
        .build()
    }

    private fun countLines(text: String, paint: TextPaint, width: Int): Int =
      buildLayout(text, paint, width, Color.WHITE).lineCount

    /** 把一条日志画到 (x, y)，返回它占用的高度。 */
    private fun drawEntry(
      canvas: Canvas,
      text: String,
      color: Int,
      paint: TextPaint,
      width: Int,
      x: Float,
      y: Float,
    ): Float {
      val layout = buildLayout(text, paint, width, color)
      canvas.save()
      canvas.translate(x, y)
      layout.draw(canvas)
      canvas.restore()
      return layout.height.toFloat()
    }

    /** PiP 背景色，与应用内监听日志栏面板颜色（`--color-bg-panel`）一致。 */
    private fun backgroundColor(dark: Boolean): Int =
      if (dark) Color.parseColor("#1e2127") else Color.parseColor("#ffffff")

    /** 日志文字颜色，与监听日志栏各类型颜色（深/浅两套）一致。 */
    private fun colorFor(level: String, dark: Boolean): Int = if (dark) {
      when (level) {
        "success" -> Color.parseColor("#4ade80")
        "error", "rule-error" -> Color.parseColor("#f87171")
        "important" -> Color.parseColor("#c084fc")
        "warning" -> Color.parseColor("#fbbf24")
        "info", "rule-success" -> Color.parseColor("#22d3ee")
        "rule" -> Color.parseColor("#fdba74")
        else -> Color.parseColor("#cbd5e1")
      }
    } else {
      when (level) {
        "success" -> Color.parseColor("#16a34a")
        "error", "rule-error" -> Color.parseColor("#dc2626")
        "important" -> Color.parseColor("#7c3aed")
        "warning" -> Color.parseColor("#d97706")
        "info", "rule-success" -> Color.parseColor("#0891b2")
        "rule" -> Color.parseColor("#ea580c")
        else -> Color.parseColor("#475569")
      }
    }
  }
}
