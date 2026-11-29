import Foundation
import AVKit
import AVFAudio
import CoreMedia
import CoreVideo
import UIKit

/**
 * App 级原生能力（iOS）：画中画 + 按 URL 拉起应用。
 *
 * iOS 的「画中画」只能展示视频内容，非视频内容要靠
 * `AVPictureInPictureController` + `AVSampleBufferDisplayLayer`（iOS 15+）：
 * 把日志文本渲染成视频帧，逐帧喂给 `AVSampleBufferDisplayLayer`，系统就能在
 * 画中画窗口里持续显示。日志由原生环形缓冲保存，与 RN / WebView 是否被冻结
 * 无关；从上往下显示最近的多条监听日志——每条最多两行（超出省略号），能放
 * 几条放几条，颜色/背景与监听日志栏的主题一致，窗口竖屏 9:16。
 */
@objc(Auto366App)
final class Auto366App: NSObject {
  private static let maxLines = 50
  private static let frameWidth = 450
  private static let frameHeight = 800

  private struct Line {
    let level: String
    let text: String
  }

  private let lock = NSLock()
  private var lines: [Line] = []
  private var darkTheme = false

  private var pipController: AVPictureInPictureController?
  private var sampleBufferLayer: AVSampleBufferDisplayLayer?
  private var contentViewController: AVPictureInPictureVideoCallViewController?
  private var frameCount: UInt64 = 0
  private var isPipActive = false

  // MARK: - 日志

  @objc(appendLog:text:dark:)
  func appendLog(_ level: String, text: String, dark: Bool) {
    let cleaned = text
      .components(separatedBy: .whitespacesAndNewlines)
      .filter { !$0.isEmpty }
      .joined(separator: " ")
    guard !cleaned.isEmpty else { return }

    lock.lock()
    darkTheme = dark
    lines.append(Line(level: level, text: cleaned))
    while lines.count > Self.maxLines { lines.removeFirst() }
    lock.unlock()

    if isPipActive {
      DispatchQueue.main.async { [weak self] in self?.renderFrame() }
    }
  }

  @objc(clearLogs)
  func clearLogs() {
    lock.lock()
    lines.removeAll()
    lock.unlock()

    if isPipActive {
      DispatchQueue.main.async { [weak self] in self?.renderFrame() }
    }
  }

  // MARK: - 画中画

  @objc(enterPip:rejecter:)
  func enterPip(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 15.0, *),
          AVPictureInPictureController.isPictureInPictureSupported() else {
      resolve(false)
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        resolve(false)
        return
      }
      self.setupAudioSession()
      if self.pipController == nil {
        self.setupPip()
      }
      guard let controller = self.pipController else {
        resolve(false)
        return
      }
      self.renderFrame()
      controller.startPictureInPicture()
      self.isPipActive = true
      resolve(true)
    }
  }

  @objc(exitPip:rejecter:)
  func exitPip(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        resolve(false)
        return
      }
      self.pipController?.stopPictureInPicture()
      self.isPipActive = false
      resolve(true)
    }
  }

  @objc(isPipSupported:rejecter:)
  func isPipSupported(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 15.0, *) {
      resolve(AVPictureInPictureController.isPictureInPictureSupported())
    } else {
      resolve(false)
    }
  }

  @objc(isInPip:rejecter:)
  func isInPip(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve(isPipActive)
  }

  // MARK: - 拉起应用

  @objc(launchApp:url:pictureInPicture:resolver:rejecter:)
  func launchApp(
    _ packageName: String?,
    url: String?,
    pictureInPicture: Bool,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    if pictureInPicture {
      enterPip({ _ in }, rejecter: { _, _, _ in })
    }
    guard let urlString = url, let target = URL(string: urlString) else {
      resolve("not-found")
      return
    }
    // 与 Android 一致：进入画中画后稍作延迟再打开目标应用，避免打断过渡动画。
    let delay = pictureInPicture ? 0.4 : 0.0
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
      UIApplication.shared.open(target, options: [:], completionHandler: nil)
    }
    resolve(pictureInPicture ? "pip" : "plain")
  }

  // MARK: - 画中画内部实现

  private func setupAudioSession() {
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
      try session.setActive(true)
    } catch {
      // 音频会话设置失败不阻断画中画，仅在后台场景可能受影响。
    }
  }

  private func setupPip() {
    guard #available(iOS 15.0, *) else { return }

    let layer = AVSampleBufferDisplayLayer()
    layer.videoGravity = .resizeAspect
    sampleBufferLayer = layer

    let controller = AVPictureInPictureVideoCallViewController()
    controller.preferredContentSize = CGSize(
      width: Self.frameWidth, height: Self.frameHeight)
    controller.view.backgroundColor = backgroundColor(dark: darkTheme)
    layer.frame = controller.view.bounds
    controller.view.layer.addSublayer(layer)
    contentViewController = controller

    let source = AVPictureInPictureController.ContentSource(
      activeVideoCallSourceView: controller.view,
      contentViewController: controller
    )
    let pip = AVPictureInPictureController(contentSource: source)
    pip.delegate = self
    pip.canStartPictureInPictureAutomaticallyFromInline = true
    pipController = pip
  }

  private func snapshot() -> ([Line], Bool) {
    lock.lock()
    defer { lock.unlock() }
    return (lines, darkTheme)
  }

  private func renderFrame() {
    guard let layer = sampleBufferLayer else { return }
    let (all, dark) = snapshot()
    guard let buffer = makeSampleBuffer(lines: all, dark: dark) else {
      return
    }
    if layer.status == .failed {
      layer.flush()
    }
    layer.enqueue(buffer)
  }

  private func renderImage(lines: [Line], dark: Bool) -> UIImage {
    let size = CGSize(width: Self.frameWidth, height: Self.frameHeight)
    let renderer = UIGraphicsImageRenderer(size: size)
    return renderer.image { ctx in
      backgroundColor(dark: dark).setFill()
      ctx.fill(CGRect(origin: .zero, size: size))

      let font = UIFont.systemFont(ofSize: 26, weight: .medium)
      if lines.isEmpty {
        let placeholder = NSAttributedString(
          string: "暂无日志",
          attributes: [
            .font: font,
            .foregroundColor: color(for: "normal", dark: dark),
          ])
        placeholder.draw(at: .zero)
        return
      }

      let lineHeight = font.lineHeight
      let maxTotalLines = max(1, Int(size.height / lineHeight))

      // 从最新往旧取，每条最多两行，累计行数填满画布。
      var picked: [(level: String, text: String, lines: Int)] = []
      var used = 0
      for line in lines.reversed() {
        let n = lineCount(line.text, font: font, maxWidth: size.width)
        if used + n > maxTotalLines { break }
        picked.append((line.level, line.text, n))
        used += n
        if used >= maxTotalLines { break }
      }
      picked.reverse()

      // 无水平边距，从上往下逐条绘制。
      var y: CGFloat = 0
      for item in picked {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        let attributed = NSAttributedString(
          string: item.text,
          attributes: [
            .font: font,
            .foregroundColor: color(for: item.level, dark: dark),
            .paragraphStyle: paragraph,
          ])
        let height = CGFloat(item.lines) * lineHeight
        attributed.draw(
          with: CGRect(x: 0, y: y, width: size.width, height: height),
          options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
          context: nil)
        y += height
        if y >= size.height { break }
      }
    }
  }

  /** 一条日志在当前宽度下占的行数，最多两行（超过按两行算，绘制时截断）。 */
  private func lineCount(_ text: String, font: UIFont, maxWidth: CGFloat) -> Int {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    let attributed = NSAttributedString(
      string: text,
      attributes: [.font: font, .paragraphStyle: paragraph])
    let natural = attributed.boundingRect(
      with: CGSize(width: maxWidth, height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      context: nil)
    return min(2, max(1, Int(ceil(natural.height / font.lineHeight))))
  }

  private func makeSampleBuffer(lines: [Line], dark: Bool) -> CMSampleBuffer? {
    let image = renderImage(lines: lines, dark: dark)
    guard let cgImage = image.cgImage else { return nil }

    var pixelBuffer: CVPixelBuffer?
    let attributes = [
      kCVPixelBufferCGImageCompatibilityKey as String: true,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ] as CFDictionary
    let created = CVPixelBufferCreate(
      kCFAllocatorDefault,
      Self.frameWidth, Self.frameHeight,
      kCVPixelFormatType_32BGRA,
      attributes,
      &pixelBuffer)
    guard created == kCVReturnSuccess, let buffer = pixelBuffer else { return nil }

    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }

    guard let context = CGContext(
      data: CVPixelBufferGetBaseAddress(buffer),
      width: Self.frameWidth,
      height: Self.frameHeight,
      bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue
        | CGBitmapInfo.byteOrder32Little.rawValue
    ) else {
      return nil
    }

    // CG 原点在左下角，翻转后文字才不会被镜像。
    context.translateBy(x: 0, y: CGFloat(Self.frameHeight))
    context.scaleBy(x: 1, y: -1)
    context.draw(
      cgImage,
      in: CGRect(x: 0, y: 0, width: Self.frameWidth, height: Self.frameHeight))

    var formatDescription: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreateForImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: buffer,
      formatDescriptionOut: &formatDescription)
    guard let format = formatDescription else { return nil }

    frameCount += 1
    var timing = CMSampleTimingInfo(
      duration: .invalid,
      presentationTimeStamp: CMTime(value: CMTimeValue(frameCount), timescale: 30),
      decodeTimeStamp: .invalid)

    var sample: CMSampleBuffer?
    CMSampleBufferCreateForImageBuffer(
      allocator: kCFAllocatorDefault,
      imageBuffer: buffer,
      dataReady: true,
      makeDataReadyCallback: nil,
      refcon: nil,
      formatDescription: format,
      sampleTiming: &timing,
      sampleBufferOut: &sample)
    return sample
  }

  // MARK: - 颜色（与监听日志栏深/浅两套颜色一致）

  private func backgroundColor(dark: Bool) -> UIColor {
    return dark
      ? UIColor(red: 0.118, green: 0.129, blue: 0.153, alpha: 1.0)  // #1e2127
      : UIColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)        // #ffffff
  }

  private func color(for level: String, dark: Bool) -> UIColor {
    if dark {
      switch level {
      case "success": return UIColor(red: 0.290, green: 0.871, blue: 0.502, alpha: 1)    // #4ade80
      case "error", "rule-error": return UIColor(red: 0.973, green: 0.443, blue: 0.443, alpha: 1)  // #f87171
      case "important": return UIColor(red: 0.753, green: 0.518, blue: 0.988, alpha: 1)  // #c084fc
      case "warning": return UIColor(red: 0.984, green: 0.749, blue: 0.141, alpha: 1)    // #fbbf24
      case "info", "rule-success": return UIColor(red: 0.133, green: 0.827, blue: 0.933, alpha: 1)  // #22d3ee
      case "rule": return UIColor(red: 0.992, green: 0.729, blue: 0.455, alpha: 1)       // #fdba74
      default: return UIColor(red: 0.796, green: 0.835, blue: 0.882, alpha: 1)           // #cbd5e1
      }
    }
    switch level {
    case "success": return UIColor(red: 0.086, green: 0.639, blue: 0.290, alpha: 1)      // #16a34a
    case "error", "rule-error": return UIColor(red: 0.863, green: 0.149, blue: 0.149, alpha: 1)  // #dc2626
    case "important": return UIColor(red: 0.486, green: 0.227, blue: 0.929, alpha: 1)    // #7c3aed
    case "warning": return UIColor(red: 0.851, green: 0.467, blue: 0.024, alpha: 1)      // #d97706
    case "info", "rule-success": return UIColor(red: 0.031, green: 0.569, blue: 0.698, alpha: 1)  // #0891b2
    case "rule": return UIColor(red: 0.918, green: 0.345, blue: 0.047, alpha: 1)         // #ea580c
    default: return UIColor(red: 0.278, green: 0.333, blue: 0.412, alpha: 1)             // #475569
    }
  }
}

extension Auto366App: AVPictureInPictureSampleBufferPlaybackDelegate {
  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    setPlaying playing: Bool
  ) {
    // 非视频流：无需真正的播放/暂停状态，保持活跃即可。
  }

  func pictureInPictureControllerTimeRangeForPlayback(
    _ pictureInPictureController: AVPictureInPictureController
  ) -> CMTimeRange {
    CMTimeRange(start: .zero, duration: .positiveInfinity)
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    didTransitionToRenderSize newRenderSize: CMVideoDimensions
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self, let view = self.contentViewController?.view else { return }
      self.sampleBufferLayer?.frame = view.bounds
    }
  }
}
