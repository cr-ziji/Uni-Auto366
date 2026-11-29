/**
 * Native app-level capabilities (`Auto366App` on Android and iOS).
 *
 * Wraps the native picture-in-picture implementation and the "launch another
 * app by package name" helper. Every function degrades to `false` / a
 * non-success result when the module is missing (Jest, older builds), so the
 * Electron shims keep working unchanged.
 */
import {NativeModules} from 'react-native';

const MODULE_NAME = 'Auto366App';

interface AppModule {
  appendLog(level: string, text: string, dark: boolean): void;
  clearLogs(): void;
  enterPip(): Promise<boolean>;
  exitPip(): Promise<boolean>;
  isPipSupported(): Promise<boolean>;
  isInPip(): Promise<boolean>;
  launchApp(
    packageName: string | null,
    url: string | null,
    pictureInPicture: boolean,
  ): Promise<string>;
}

function appModule(): AppModule | null {
  const instance = (NativeModules as any)[MODULE_NAME] as AppModule | undefined;
  return instance ?? null;
}

/** `true` when the native app module is present on this platform. */
export function isAppModuleAvailable(): boolean {
  return !!appModule();
}

/**
 * Pushes one log entry into the native ring buffer shown by the PiP window.
 * `level` selects the text colour (matching the in-app log panel), `dark`
 * selects the theme (background + colour palette).
 */
export function appendLog(level: string, text: string, dark: boolean): void {
  const native = appModule();
  if (!native || !text) {
    return;
  }
  try {
    native.appendLog(String(level || 'normal'), String(text), dark === true);
  } catch {
    // Best-effort: the PiP log sink must never break the log pipeline.
  }
}

/** Clears the native picture-in-picture log buffer. */
export function clearLogs(): void {
  const native = appModule();
  if (!native) {
    return;
  }
  try {
    native.clearLogs();
  } catch {
    // Best-effort: the PiP log sink must never break the log pipeline.
  }
}

/** Enters picture-in-picture; resolves `true` when the system accepted it. */
export async function enterPip(): Promise<boolean> {
  const native = appModule();
  if (!native) {
    return false;
  }
  try {
    return await native.enterPip();
  } catch {
    return false;
  }
}

/** Exits picture-in-picture (brings the app back to full screen). */
export async function exitPip(): Promise<boolean> {
  const native = appModule();
  if (!native) {
    return false;
  }
  try {
    return await native.exitPip();
  } catch {
    return false;
  }
}

/** Whether the current device supports picture-in-picture. */
export async function isPipSupported(): Promise<boolean> {
  const native = appModule();
  if (!native) {
    return false;
  }
  try {
    return await native.isPipSupported();
  } catch {
    return false;
  }
}

/** Whether the app is currently in picture-in-picture. */
export async function isInPip(): Promise<boolean> {
  const native = appModule();
  if (!native) {
    return false;
  }
  try {
    return await native.isInPip();
  } catch {
    return false;
  }
}

export interface LaunchAppOptions {
  /** Android package name, e.g. `com.up366.mobile`. */
  packageName?: string | null;
  /** URL scheme fallback (used when the package name is absent). */
  url?: string | null;
  /** Enter picture-in-picture first, then launch the target app. */
  pictureInPicture?: boolean;
}

export interface LaunchAppResult {
  success: boolean;
  /** `pip` / `plain` on Android; `not-found` / `no-activity` on failure. */
  mode?: string;
}

/** Launches another app, optionally entering PiP first. */
export async function launchApp(
  options: LaunchAppOptions,
): Promise<LaunchAppResult> {
  const native = appModule();
  if (!native) {
    return {success: false};
  }
  try {
    const mode = await native.launchApp(
      options.packageName ?? null,
      options.url ?? null,
      options.pictureInPicture === true,
    );
    return {success: mode !== 'not-found' && mode !== 'no-activity', mode};
  } catch {
    return {success: false};
  }
}
