package com.auto366.mobile.updater

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * 应用内自动更新（Android）。
 *
 * 桌面版通过 `electron-updater` 读取 GitHub Release 的 `latest.yml`；移动端没有
 * `electron-updater`，且仓库只提交一个 APK、没有 `latest.yml`，所以这里直接调用
 * GitHub Releases API 拿到最新版本，比对已安装版本后下载 APK、申请「安装未知应用」
 * 权限并拉起系统安装器。
 *
 * 与 `electron-updater` 的三个阶段一一对应，事件/返回值形状也保持一致，好让桌面
 * 共享的 `modules/app/update.js` 与渲染层现有 UI 原样复用：
 *
 *  - [checkForUpdates] -> GitHub `releases/latest`，比对版本号
 *  - [downloadUpdate]  -> 下载 APK 到应用私有外部目录，过程中发进度事件
 *  - [installUpdate]   -> 检查安装权限（必要时跳到系统设置），再拉起安装
 */
class Auto366UpdaterModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val NAME = "Auto366Updater"
    private const val EVENT_PROGRESS = "Auto366Updater.progress"
    private const val API_LATEST = "https://api.github.com/repos/%s/%s/releases/latest"
    private const val CONNECT_TIMEOUT = 15_000
    private const val READ_TIMEOUT = 30_000
    private const val PROGRESS_INTERVAL_MS = 200L
    private const val DOWNLOAD_BUFFER = 64 * 1024
  }

  private val io = Executors.newCachedThreadPool()

  override fun getName(): String = NAME

  @ReactMethod
  fun addListener(eventName: String) {
    // NativeEventEmitter 在 iOS 需要；Android 保留空实现以保持接口一致。
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // 同上。
  }

  /**
   * 读取 GitHub `releases/latest`，解析版本号 / 更新说明 / APK 资产，并和当前
   * 已安装版本比较。
   */
  @ReactMethod
  fun checkForUpdates(owner: String, repo: String, promise: Promise) {
    io.execute {
      try {
        val url = URL(String.format(Locale.ROOT, API_LATEST, owner, repo))
        val conn = url.openConnection() as HttpURLConnection
        try {
          conn.requestMethod = "GET"
          conn.connectTimeout = CONNECT_TIMEOUT
          conn.readTimeout = READ_TIMEOUT
          conn.setRequestProperty("Accept", "application/vnd.github+json")
          conn.setRequestProperty("User-Agent", "Auto366-Android")
          val code = conn.responseCode
          if (code !in 200..299) {
            promise.reject("E_HTTP", "GitHub API 返回 $code")
            return@execute
          }
          val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
          val root = JSONObject(body)

          val tag = root.optString("tag_name", "").trim().removePrefix("v").removePrefix("V")
          val releaseNotes = root.optString("body", "").trim()
          val releaseDate = root.optString("published_at", "")

          var assetUrl = ""
          var assetName = ""
          var assetSize = 0L
          val assets = root.optJSONArray("assets")
          if (assets != null) {
            for (i in 0 until assets.length()) {
              val asset = assets.getJSONObject(i)
              val name = asset.optString("name", "")
              if (name.lowercase(Locale.ROOT).endsWith(".apk")) {
                assetUrl = asset.optString("browser_download_url", "")
                assetName = name
                assetSize = asset.optLong("size", 0L)
                break
              }
            }
          }

          val current = currentVersion()
          val latest = if (tag.isEmpty()) current else tag
          val hasUpdate = assetUrl.isNotEmpty() && isNewer(latest, current)

          promise.resolve(
            Arguments.createMap().apply {
              putBoolean("hasUpdate", hasUpdate)
              putString("currentVersion", current)
              putString("latestVersion", latest)
              putString("releaseNotes", releaseNotes)
              putString("releaseDate", releaseDate)
              putString("assetUrl", assetUrl)
              putString("assetName", assetName)
              putDouble("assetSize", assetSize.toDouble())
            },
          )
        } finally {
          conn.disconnect()
        }
      } catch (e: Exception) {
        promise.reject("E_CHECK", e)
      }
    }
  }

  /** 下载 APK 到应用私有外部目录，过程中以 200ms 为间隔发进度事件。 */
  @ReactMethod
  fun downloadUpdate(url: String, promise: Promise) {
    io.execute {
      try {
        val target = downloadDir()
        if (!target.exists()) {
          target.mkdirs()
        }
        val file = File(target, "auto366-update.apk")
        if (file.exists()) {
          file.delete()
        }

        val conn = URL(url).openConnection() as HttpURLConnection
        try {
          conn.requestMethod = "GET"
          conn.connectTimeout = CONNECT_TIMEOUT
          // 大文件下载不设读超时，慢速网络下也会一直读下去。
          conn.readTimeout = 0
          conn.setRequestProperty("User-Agent", "Auto366-Android")
          conn.instanceFollowRedirects = true
          val code = conn.responseCode
          if (code !in 200..299) {
            promise.reject("E_HTTP", "下载返回 $code")
            return@execute
          }

          val total = conn.contentLengthLong
          val input: InputStream = conn.inputStream
          var transferred = 0L
          val startedAt = System.currentTimeMillis()
          var lastEmit = 0L
          FileOutputStream(file).use { output ->
            val buffer = ByteArray(DOWNLOAD_BUFFER)
            while (true) {
              val n = input.read(buffer)
              if (n < 0) break
              output.write(buffer, 0, n)
              transferred += n
              val now = System.currentTimeMillis()
              if (now - lastEmit >= PROGRESS_INTERVAL_MS) {
                lastEmit = now
                val percent = if (total > 0) transferred * 100.0 / total else 0.0
                val bytesPerSecond =
                  if (now > startedAt) transferred * 1000.0 / (now - startedAt) else 0.0
                emitProgress(percent, transferred, total, bytesPerSecond)
              }
            }
          }
          input.close()

          emitProgress(100.0, transferred, transferred, 0.0)
          promise.resolve(
            Arguments.createMap().apply {
              putString("filePath", file.absolutePath)
              putDouble("size", transferred.toDouble())
            },
          )
        } finally {
          conn.disconnect()
        }
      } catch (e: Exception) {
        promise.reject("E_DOWNLOAD", e)
      }
    }
  }

  /** 检查「安装未知应用」权限并拉起系统安装器。 */
  @ReactMethod
  fun installUpdate(filePath: String, promise: Promise) {
    try {
      val file = File(filePath)
      if (!file.exists()) {
        promise.reject("ENOENT", "APK 文件不存在：$filePath")
        return
      }
      val result = Arguments.createMap()
      if (Build.VERSION.SDK_INT >= 26 && !reactContext.packageManager.canRequestPackageInstalls()) {
        // 跳到系统「安装未知应用」设置页，用户允许后回应用再点一次安装。
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES)
          .setData(Uri.parse("package:${reactContext.packageName}"))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactContext.startActivity(intent)
        result.putBoolean("needPermission", true)
        result.putBoolean("launched", false)
        promise.resolve(result)
        return
      }
      val uri = FileProvider.getUriForFile(
        reactContext,
        "${reactContext.packageName}.fileprovider",
        file,
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      result.putBoolean("needPermission", false)
      result.putBoolean("launched", true)
      promise.resolve(result)
    } catch (e: Exception) {
      promise.reject("E_INSTALL", e)
    }
  }

  /** 下载目录：应用私有外部目录（无需存储权限），失败回退 cacheDir。 */
  private fun downloadDir(): File {
    val external = reactContext.getExternalFilesDir(null)
    return File(external ?: reactContext.cacheDir, "updates")
  }

  private fun currentVersion(): String {
    return try {
      val info = reactContext.packageManager.getPackageInfo(reactContext.packageName, 0)
      info.versionName ?: ""
    } catch (_: Exception) {
      ""
    }
  }

  /** 数字点分版本比较；current 为空视为「有更新」。 */
  private fun isNewer(latest: String, current: String): Boolean {
    if (current.isEmpty()) return true
    val l = parseVersion(latest)
    val c = parseVersion(current)
    val n = maxOf(l.size, c.size)
    for (i in 0 until n) {
      val a = l.getOrElse(i) { 0 }
      val b = c.getOrElse(i) { 0 }
      if (a != b) return a > b
    }
    return false
  }

  private fun parseVersion(v: String): List<Int> {
    return v.split(Regex("[^0-9]+"))
      .filter { it.isNotEmpty() }
      .mapNotNull { it.toIntOrNull() }
  }

  private fun emitProgress(percent: Double, transferred: Long, total: Long, bytesPerSecond: Double) {
    val payload = Arguments.createMap().apply {
      putDouble("percent", percent)
      putDouble("transferred", transferred.toDouble())
      putDouble("total", total.toDouble())
      putDouble("bytesPerSecond", bytesPerSecond)
    }
    emit(EVENT_PROGRESS, payload)
  }

  private fun emit(name: String, payload: WritableMap) {
    try {
      if (!reactContext.hasActiveReactInstance()) {
        return
      }
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(name, payload)
    } catch (_: Exception) {
      // React 实例已销毁时忽略。
    }
  }
}
