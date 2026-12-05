import Foundation

/**
 * 应用内自动更新（iOS）。
 *
 * 与 Android `Auto366UpdaterModule` 保持同一套 JS 协议，也是桌面
 * `electron-updater` 三阶段的映射：check → download → install。仓库只提交一个
 * APK，因此 iOS 上 `checkForUpdates` 仍会返回最新版本信息，但 `installUpdate`
 * 会明确报错——iOS 无法侧载安装 APK（须走 TestFlight / 企业分发）。
 */
@objc(Auto366Updater)
final class Auto366Updater: RCTEventEmitter {
  private static let apiLatest = "https://api.github.com/repos/%@/%@/releases/latest"

  private var session: URLSession?
  private var downloadResolve: RCTPromiseResolveBlock?
  private var downloadReject: RCTPromiseRejectBlock?

  override class func requiresMainQueueSetup() -> Bool {
    false
  }

  override func supportedEvents() -> [String]! {
    ["Auto366Updater.progress"]
  }

  override func startObserving() {}
  override func stopObserving() {}

  @objc(checkForUpdates:repo:resolver:rejecter:)
  func checkForUpdates(
    _ owner: String,
    repo: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let urlString = String(format: Self.apiLatest, owner, repo)
    guard let url = URL(string: urlString) else {
      reject("E_URL", "无效的仓库地址", nil)
      return
    }
    var request = URLRequest(url: url)
    request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
    request.setValue("Auto366-iOS", forHTTPHeaderField: "User-Agent")

    URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
      if let error = error {
        reject("E_CHECK", error.localizedDescription, error)
        return
      }
      guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
            let data = data,
            let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        let status = (response as? HTTPURLResponse)?.statusCode ?? -1
        reject("E_HTTP", "GitHub API 返回 \(status)", nil)
        return
      }

      let tag = ((root["tag_name"] as? String) ?? "")
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
      let notes = (root["body"] as? String) ?? ""
      let date = (root["published_at"] as? String) ?? ""

      var assetUrl = ""
      var assetName = ""
      var assetSize = 0.0
      if let assets = root["assets"] as? [[String: Any]] {
        for asset in assets {
          let name = (asset["name"] as? String) ?? ""
          if name.lowercased().hasSuffix(".apk") {
            assetUrl = (asset["browser_download_url"] as? String) ?? ""
            assetName = name
            assetSize = (asset["size"] as? Double) ?? 0.0
            break
          }
        }
      }

      let current = self?.currentVersion() ?? ""
      let latest = tag.isEmpty ? current : tag
      let hasUpdate = !assetUrl.isEmpty && Self.isNewer(latest, than: current)

      resolve([
        "hasUpdate": hasUpdate,
        "currentVersion": current,
        "latestVersion": latest,
        "releaseNotes": notes,
        "releaseDate": date,
        "assetUrl": assetUrl,
        "assetName": assetName,
        "assetSize": assetSize,
      ])
    }.resume()
  }

  @objc(downloadUpdate:resolver:rejecter:)
  func downloadUpdate(
    _ urlString: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let url = URL(string: urlString) else {
      reject("E_URL", "无效的下载地址", nil)
      return
    }
    downloadResolve = resolve
    downloadReject = reject

    let config = URLSessionConfiguration.default
    let delegate = DownloadDelegate(module: self)
    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    self.session = session
    session.downloadTask(with: url).resume()
  }

  @objc(installUpdate:resolver:rejecter:)
  func installUpdate(
    _ filePath: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    // iOS 无法侧载安装 APK，仓库也没有 IPA，明确报错而不是假装成功。
    reject(
      "E_UNSUPPORTED",
      "iOS 不支持应用内安装 APK，请通过 TestFlight / 企业分发更新",
      nil
    )
  }

  fileprivate func finishDownload(error: Error?) {
    if let error = error {
      let reject = downloadReject
      cleanupDownload()
      reject?("E_DOWNLOAD", error.localizedDescription, error)
      return
    }
    let resolve = downloadResolve
    let path = downloadedPath
    cleanupDownload()
    if let resolve = resolve, let path = path {
      resolve(["filePath": path, "size": fileSize(path)])
    } else {
      resolve?(nil)
    }
  }

  fileprivate func emitProgress(
    percent: Double, transferred: Double, total: Double, bytesPerSecond: Double
  ) {
    sendEvent(withName: "Auto366Updater.progress", body: [
      "percent": percent,
      "transferred": transferred,
      "total": total,
      "bytesPerSecond": bytesPerSecond,
    ])
  }

  private var downloadedPath: String?

  private func cleanupDownload() {
    downloadResolve = nil
    downloadReject = nil
    session?.invalidateAndCancel()
    session = nil
  }

  private func fileSize(_ path: String) -> Double {
    let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? NSNumber) ?? 0
    return (size as? Double) ?? Double(size?.doubleValue ?? 0)
  }

  private func currentVersion() -> String {
    return Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }

  private static func isNewer(_ latest: String, than current: String) -> Bool {
    if current.isEmpty { return true }
    let l = parseVersion(latest)
    let c = parseVersion(current)
    let n = max(l.count, c.count)
    for i in 0..<n {
      let a = i < l.count ? l[i] : 0
      let b = i < c.count ? c[i] : 0
      if a != b { return a > b }
    }
    return false
  }

  private static func parseVersion(_ v: String) -> [Int] {
    let components = v.components(separatedBy: CharacterSet.decimalDigits.inverted)
    return components
      .filter { !$0.isEmpty }
      .compactMap { Int($0) }
  }
}

/** URLSession 下载代理：把下载进度转发给模块，完成后把临时文件落到 caches。 */
private final class DownloadDelegate: NSObject, URLSessionDownloadDelegate {
  private weak var module: Auto366Updater?
  private var startedAt = Date()
  private var lastEmit = Date.distantPast

  init(module: Auto366Updater) {
    self.module = module
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    let now = Date()
    guard now.timeIntervalSince(lastEmit) >= 0.2 else { return }
    lastEmit = now
    let total = Double(totalBytesExpectedToWrite)
    let transferred = Double(totalBytesWritten)
    let percent = total > 0 ? transferred * 100.0 / total : 0.0
    let elapsed = max(now.timeIntervalSince(startedAt), 0.001)
    module?.emitProgress(
      percent: percent,
      transferred: transferred,
      total: total,
      bytesPerSecond: transferred / elapsed
    )
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    let fm = FileManager.default
    let dir = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("updates", isDirectory: true)
    try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let dest = dir.appendingPathComponent("auto366-update.apk")
    try? fm.removeItem(at: dest)
    do {
      try fm.moveItem(at: location, to: dest)
      module?.downloadedPath = dest.path
      module?.emitProgress(percent: 100.0, transferred: 100.0, total: 100.0, bytesPerSecond: 0)
    } catch {
      module?.downloadedPath = nil
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    module?.finishDownload(error: error)
  }
}
