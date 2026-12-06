/**
 * Native in-app updater (`Auto366Updater` on Android and iOS).
 *
 * The desktop build updates itself through `electron-updater` by downloading a
 * GitHub release (`latest.yml`). The mobile repository only publishes an APK /
 * IPA (no `latest.yml`), so the update pipeline lives in a small native module:
 *
 *  - check    -> GitHub `releases/latest`, version comparison,
 *  - download -> (Android) APK download with progress events,
 *  - install  -> (Android) request "unknown apps" permission and launch the
 *                system installer.
 *
 * iOS only implements `check` (it cannot sideload an APK) and returns the
 * latest version plus the asset URL for manual download/sideload.
 *
 * Every function degrades to "not available" when the module is missing (older
 * builds, Jest, Expo Go), so the `electron-updater` shim falls back to the
 * previous "no update available" behaviour instead of crashing.
 */
import {NativeEventEmitter, NativeModules} from 'react-native';

const MODULE_NAME = 'Auto366Updater';
const EVENT_PROGRESS = 'Auto366Updater.progress';

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  /** GitHub 渲染好的 HTML（body_html），与 electron-updater 的 releaseNotes 对齐。 */
  releaseNotes: string;
  releaseDate: string;
  assetUrl: string;
  assetName: string;
  assetSize: number;
}

export interface DownloadResult {
  filePath: string;
  size: number;
}

export interface InstallResult {
  launched: boolean;
  needPermission: boolean;
}

export interface DownloadProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

interface UpdaterModule {
  checkForUpdates(owner: string, repo: string): Promise<UpdateCheckResult>;
  downloadUpdate(url: string): Promise<DownloadResult>;
  installUpdate(filePath: string): Promise<InstallResult>;
}

function updaterModule(): UpdaterModule | null {
  const instance = (NativeModules as any)[MODULE_NAME] as UpdaterModule | undefined;
  return instance ?? null;
}

/** `true` when the native updater is available on this platform/build. */
export function isUpdaterAvailable(): boolean {
  return !!updaterModule();
}

/** Checks GitHub `releases/latest` and compares against the installed version. */
export async function checkForUpdates(
  owner: string,
  repo: string,
): Promise<UpdateCheckResult> {
  const native = updaterModule();
  if (!native) {
    return {
      hasUpdate: false,
      currentVersion: '',
      latestVersion: '',
      releaseNotes: '',
      releaseDate: '',
      assetUrl: '',
      assetName: '',
      assetSize: 0,
    };
  }
  return native.checkForUpdates(owner, repo);
}

/**
 * Subscribes to the native download-progress event. Returns an unsubscribe
 * function; `listener` receives `{percent, transferred, total, bytesPerSecond}`.
 */
export function onDownloadProgress(
  listener: (progress: DownloadProgress) => void,
): () => void {
  const native = updaterModule();
  if (!native) {
    return () => {};
  }
  try {
    const emitter = new NativeEventEmitter(native as any);
    const subscription = emitter.addListener(EVENT_PROGRESS, listener);
    return () => subscription.remove();
  } catch {
    return () => {};
  }
}

/** Downloads the APK; resolves with the local file path once complete. */
export async function downloadUpdate(url: string): Promise<DownloadResult> {
  const native = updaterModule();
  if (!native) {
    throw new Error('[Auto366Updater] 原生更新模块不可用，请重新安装移动端构建');
  }
  return native.downloadUpdate(url);
}

/** Requests install permission (Android) and launches the system installer. */
export async function installUpdate(filePath: string): Promise<InstallResult> {
  const native = updaterModule();
  if (!native) {
    throw new Error('[Auto366Updater] 原生更新模块不可用，请重新安装移动端构建');
  }
  return native.installUpdate(filePath);
}

export default {
  isUpdaterAvailable,
  checkForUpdates,
  onDownloadProgress,
  downloadUpdate,
  installUpdate,
};
