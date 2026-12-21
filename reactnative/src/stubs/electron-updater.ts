/**
 * `electron-updater` shim backed by the native in-app updater.
 *
 * The desktop build updates itself by downloading a GitHub release through
 * `electron-updater`. Mobile and desktop share the same `uni-auto366` release
 * repository, but the mobile asset set is an APK / IPA rather than the desktop
 * `latest.yml`, so this shim keeps the exact `autoUpdater` API surface that
 * `modules/app/update.js` expects, but drives the native `Auto366Updater`
 * module instead of the npm package:
 *
 *  - `checkForUpdates()` -> native GitHub check, emits `update-available` /
 *    `update-not-available`;
 *  - `downloadUpdate()`  -> (Android) native APK download, emits
 *    `download-progress` then `update-downloaded`;
 *  - `quitAndInstall()`  -> (Android) native install, requests the "unknown
 *    apps" permission when needed and resolves with the install result.
 *
 * iOS only checks for updates (it cannot sideload an APK): its native module
 * reports the latest version and the asset URL for manual download/sideload.
 *
 * When the native module is missing (older build, Jest, Expo Go) every method
 * degrades to the previous behaviour: `checkForUpdates` reports "no update".
 */
import {EventEmitter} from 'events';
import {
  checkForUpdates as nativeCheck,
  downloadUpdate as nativeDownload,
  installUpdate as nativeInstall,
  isUpdaterAvailable,
  onDownloadProgress,
} from '../runtime/native/updater';

export interface FeedURLOptions {
  provider?: string;
  owner?: string;
  repo?: string;
  channel?: string;
  url?: string;
  [key: string]: any;
}

export interface UpdateInfo {
  version?: string;
  releaseDate?: string;
  releaseNotes?: string;
  files?: Array<{url: string; [key: string]: any}>;
  [key: string]: any;
}

/** The `update-available` payload the desktop code expects, with the APK URL attached. */
interface InternalUpdateInfo extends UpdateInfo {
  _assetUrl: string;
  _assetName: string;
  currentVersion?: string;
}

export class AppUpdater extends EventEmitter {
  /** The desktop build disables the automatic download; mobile mirrors it. */
  autoDownload = false;
  autoInstallOnAppQuit = true;
  allowDowngrade = false;
  allowPrerelease = false;
  /** The desktop build assigns a custom logger. */
  logger: any = null;

  private feed: FeedURLOptions | null = null;
  private updateInfo: InternalUpdateInfo | null = null;
  private downloadedPath: string | null = null;

  setFeedURL(options: FeedURLOptions): void {
    this.feed = options ? {...options} : null;
  }

  getFeedURL(): FeedURLOptions | null {
    return this.feed;
  }

  /**
   * Checks GitHub `releases/latest` through the native module.
   *
   * Mirrors electron-updater: emits `update-available` (with `info`) or
   * `update-not-available`, and rejects + emits `error` on failure.
   */
  async checkForUpdates(): Promise<any> {
    if (!isUpdaterAvailable()) {
      setTimeout(() => {
        this.emit('update-not-available', {version: ''} as UpdateInfo);
      }, 0);
      return {
        updateInfo: null,
        cancellationToken: null,
        downloadPromise: Promise.resolve([]),
        updateNotAvailable: true,
      };
    }

    const owner = this.feed?.owner || 'cr-ziji';
    const repo = this.feed?.repo || 'uni-auto366';
    try {
      const result = await nativeCheck(owner, repo);
      if (result.hasUpdate) {
        const info: InternalUpdateInfo = {
          version: result.latestVersion,
          // 原生模块已返回 GitHub 渲染好的 HTML（body_html），与桌面端
          // electron-updater 的 releaseNotes 格式一致，渲染层直接 innerHTML。
          releaseNotes: result.releaseNotes,
          releaseDate: result.releaseDate,
          currentVersion: result.currentVersion,
          files: result.assetUrl ? [{url: result.assetUrl, name: result.assetName}] : [],
          _assetUrl: result.assetUrl,
          _assetName: result.assetName,
        };
        this.updateInfo = info;
        this.emit('update-available', info);
        return {updateInfo: info, cancellationToken: null, downloadPromise: null};
      }
      this.emit('update-not-available', {version: result.latestVersion} as UpdateInfo);
      return {
        updateInfo: null,
        cancellationToken: null,
        downloadPromise: Promise.resolve([]),
        updateNotAvailable: true,
      };
    } catch (error) {
      this.emit('error', error);
      throw error;
    }
  }

  /**
   * Downloads the APK through the native module, forwarding the native
   * progress event as electron-updater's `download-progress`.
   */
  async downloadUpdate(): Promise<any> {
    if (!isUpdaterAvailable()) {
      throw new Error(
        '[E2RN] 应用内自动更新在移动端不可用，请通过应用商店更新应用。',
      );
    }
    const info = this.updateInfo;
    if (!info || !info._assetUrl) {
      throw new Error('[Auto366Updater] 尚未检测到可用更新');
    }
    const unsubscribe = onDownloadProgress(progress => {
      this.emit('download-progress', progress);
    });
    try {
      const result = await nativeDownload(info._assetUrl);
      this.downloadedPath = result.filePath;
      this.emit('update-downloaded', info);
      return [result.filePath];
    } finally {
      unsubscribe();
    }
  }

  /**
   * Installs the downloaded APK. Resolves with `{launched, needPermission}` so
   * the renderer can keep the dialog open and ask the user to grant the
   * "unknown apps" permission when necessary.
   */
  async quitAndInstall(_isSilent?: boolean, _isForceRunAfter?: boolean): Promise<any> {
    if (!this.downloadedPath) {
      throw new Error('[Auto366Updater] 尚未下载更新包');
    }
    return nativeInstall(this.downloadedPath);
  }
}

export const autoUpdater = new AppUpdater();

export default {autoUpdater};
