import Foundation

/**
 * 应用内自动更新（iOS）。
 *
 * 与 Android `Auto366UpdaterModule` 保持同一套 JS 协议，但 iOS 无法侧载安装
 * APK / IPA，因此只实现「检查更新」：返回最新版本号、更新说明（GitHub 渲染好的
 * HTML）与 .ipa/.app 资产下载地址，供用户手动下载侧载；不提供下载与安装。
 *
 * 与 Android 一致：最新 release 里必须存在对应平台的安装包（这里是 .ipa/.app）
 * 并且版本号更新，才算「有新版本」；只放了 .apk 的 release 不会被 iOS 当作更新。
 */
@objc(Auto366Updater)
final class Auto366Updater: NSObject {
  private static let apiLatest = "https://api.github.com/repos/%@/%@/releases/latest"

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
    // html+json：让 GitHub 返回渲染好的 body_html（HTML），与桌面端对齐。
    request.setValue("application/vnd.github.html+json", forHTTPHeaderField: "Accept")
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
      // 与 electron-updater 对齐：releaseNotes 返回 GitHub 已渲染好的 HTML（body_html）。
      let notes = (root["body_html"] as? String) ?? (root["body"] as? String) ?? ""
      let date = (root["published_at"] as? String) ?? ""

      var assetUrl = ""
      var assetName = ""
      var assetSize = 0.0
      if let assets = root["assets"] as? [[String: Any]] {
        // iOS 侧载的是 .ipa / .app（未签名）包，不找 .apk。
        let installers = assets.filter {
          let n = ($0["name"] as? String ?? "").lowercased()
          return n.hasSuffix(".ipa") || n.hasSuffix(".app")
        }
        // 仓库可能同时放 Auto366 和天学网（up366）的包，优先选文件名含 auto366 的。
        let picked = installers.first {
          ($0["name"] as? String ?? "").lowercased().contains("auto366")
        } ?? installers.first {
          let n = ($0["name"] as? String ?? "").lowercased()
          return !n.contains("up366") && !n.contains("tianxue")
        } ?? installers.first
        if let asset = picked {
          assetUrl = (asset["browser_download_url"] as? String) ?? ""
          assetName = (asset["name"] as? String) ?? ""
          assetSize = (asset["size"] as? Double) ?? 0.0
        }
      }

      let current = self?.currentVersion() ?? ""
      let latest = tag.isEmpty ? current : tag
      // 与 Android 同一判定：必须挑到对应平台的安装包（.ipa/.app）且版本号更新，
      // 才算有更新；只带 .apk 的 release 不提示 iOS 更新。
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
