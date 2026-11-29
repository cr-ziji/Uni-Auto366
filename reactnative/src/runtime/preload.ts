/**
 * Builds the script that is injected into the WebView **before** the page's
 * own scripts run.
 *
 * The desktop preload (`preload/index.js` + `preload/bridge.js`) is reused
 * **byte for byte**: a tiny CommonJS loader plus an `electron` module stub
 * are wrapped around it, which restores the `contextBridge` / `ipcRenderer`
 * semantics on top of the React Native message bridge.
 *
 * The generated script therefore provides, inside the page:
 *
 *   window.electronAPI  - what the desktop preload exposes
 *   window.__E2RN__     - the low level bridge transport
 */
import {PRELOAD_BRIDGE_SOURCE} from '../components/preloadBridge';

export {PRELOAD_BRIDGE_SOURCE};

/**
 * Marks the desktop tutorial as completed inside the page.
 *
 * `renderer/dialogs/tutorial.js` shows a 14-step quiz on the first launch and
 * only writes `tutorial-completed` once every question is answered correctly.
 * That quiz is written for the desktop layout and blocks the phone UI behind a
 * long form, so mobile builds seed the same keys the last tutorial step writes
 * and boot straight into the application. Set the constant to `false` to bring
 * the tutorial back (`设置 → 重播教程` still works either way).
 */
const SKIP_DESKTOP_TUTORIAL = true;

const SKIP_TUTORIAL_SOURCE = SKIP_DESKTOP_TUTORIAL
  ? `(function () {
  try {
    window.localStorage.setItem('tutorial-completed', 'true');
    window.localStorage.setItem('tutorial-version', '5');
    window.localStorage.removeItem('tutorial-step');
    window.localStorage.removeItem('tutorial-progress-version');
  } catch (error) {
    console.warn('[e2rn] could not mark the tutorial as completed', error);
  }
})();`
  : '';

/**
 * The desktop preload sources, copied verbatim from the Electron project
 * (`preload/index.js` and `preload/bridge.js`).
 *
 * They are inlined as template literals so that the mobile bundle does not
 * depend on the asset manifest. The sources themselves are never modified.
 */
const DESKTOP_PRELOAD_INDEX_SOURCE = `const { contextBridge, ipcRenderer: nativeIpc } = require('electron');
const { createBridge, legacyBridge } = require('./bridge');
const ipcRenderer = legacyBridge(nativeIpc);
// 旧导航和设置页会在同一次点击调用两个入口，共用一次目录选择。
let directoryChoosing = null;
const chooseDirectory = () => {
  if (!directoryChoosing) {
    directoryChoosing = ipcRenderer.invoke('open-directory-choosing').finally(() => { directoryChoosing = null; });
  }
  return directoryChoosing;
};

contextBridge.exposeInMainWorld('electronAPI', {
  ...createBridge(nativeIpc),
  getUiMode: () => ipcRenderer.invoke('get-ui-mode'),
  switchUiMode: (mode) => ipcRenderer.invoke('switch-ui-mode', mode),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('toggle-always-on-top'),
  getAlwaysOnTop: () => ipcRenderer.invoke('get-always-on-top'),
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowClose: () => ipcRenderer.send('window-close'),
  windowToggleMaximize: () => ipcRenderer.invoke('window-toggle-maximize'),
  windowIsMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  onWindowMaximized: (callback) => ipcRenderer.on('window-maximized', (event, value) => callback(value)),
  getScaleFactor: () => ipcRenderer.invoke('get-scale-factor'),
  setGlobalScale: () => ipcRenderer.send('set-global-scale'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getPlatform: () => ipcRenderer.invoke('get-platform'),

  // 答案获取相关API
  startAnswerProxy: () => ipcRenderer.send('start-answer-proxy'),
  stopAnswerProxy: () => ipcRenderer.send('stop-answer-proxy'),
  setProxyPort: (port) => ipcRenderer.invoke('set-proxy-port', port),
  getProxyPort: () => ipcRenderer.invoke('get-proxy-port'),
  setBucketPort: (port) => ipcRenderer.invoke('set-bucket-port', port),
  getBucketPort: () => ipcRenderer.invoke('get-bucket-port'),
  setAnswerCaptureEnabled: (enabled) => ipcRenderer.invoke('set-answer-capture-enabled', enabled),
  getAnswerCaptureEnabled: () => ipcRenderer.invoke('get-answer-capture-enabled'),
  setAiApiKey: (key) => ipcRenderer.invoke('set-ai-api-key', key),
  getAiApiKey: () => ipcRenderer.invoke('get-ai-api-key'),
  setAiConfig: (cfg) => ipcRenderer.invoke('set-ai-config', cfg),
  getAiConfig: () => ipcRenderer.invoke('get-ai-config'),
  testAiConnection: () => ipcRenderer.invoke('test-ai-connection'),
  setGlmApiKey: (key) => ipcRenderer.invoke('set-glm-api-key', key),
  getGlmApiKey: () => ipcRenderer.invoke('get-glm-api-key'),
  getGlmVoices: () => ipcRenderer.invoke('get-glm-voices'),

  // 监听事件
  onProxyStatus: (callback) => ipcRenderer.on('proxy-status', callback),
  onProxyError: (callback) => ipcRenderer.on('proxy-error', callback),
  onTrafficLog: (callback) => ipcRenderer.on('traffic-log', callback),
  onResponseCaptured: (callback) => ipcRenderer.on('response-captured', callback),
  onResponseError: (callback) => ipcRenderer.on('response-error', callback),
  onImportantRequest: (callback) => ipcRenderer.on('important-request', callback),
  onDownloadFound: (callback) => ipcRenderer.on('download-found', callback),
  onProcessStatus: (callback) => ipcRenderer.on('process-status', callback),
  onProcessError: (callback) => ipcRenderer.on('process-error', callback),
  onAnswersExtracted: (callback) => ipcRenderer.on('answers-extracted', callback),
  onCaptureStatus: (callback) => ipcRenderer.on('capture-status', callback),
  onFileStructure: (callback) => ipcRenderer.on('file-structure', callback),
  onFilesProcessed: (callback) => ipcRenderer.on('files-processed', callback),
  onCertificateStatus: (callback) => ipcRenderer.on('certificate-status', callback),
  onRuleLog: (callback) => ipcRenderer.on('rule-log', callback),
  onProgressUpdate: (callback) => ipcRenderer.on('progress-update', (event, data) => callback(data)),
  onProcessMonitorEvent: (callback) => ipcRenderer.on('process-monitor-event', callback),

  // 文件操作
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  exportAnswersPdf: (htmlContent) => ipcRenderer.invoke('export-answers-pdf', htmlContent),
  resetCertificate: () => ipcRenderer.invoke('reset-certificate'),
  restartApp: () => ipcRenderer.invoke('restart-app'),
  openUp366: () => ipcRenderer.invoke('open-up366'),
  killUp366: () => ipcRenderer.invoke('kill-up366'),
  enterPip: () => ipcRenderer.invoke('enter-pip'),
  exitPip: () => ipcRenderer.invoke('exit-pip'),
  isPipSupported: () => ipcRenderer.invoke('pip-supported'),
  replaceAudio: () => ipcRenderer.invoke('replace-audio'),
  downloadFile: (uuid) => ipcRenderer.invoke('download-file', uuid),
  shareAnswerFile: (filePath) => ipcRenderer.invoke('share-answer-file', filePath),
  saveInjectionPackage: (data) => ipcRenderer.invoke('save-injection-package', data),

  // 目录选择
  openDirectoryChoosing: chooseDirectory,
  openFileChoosing: () => ipcRenderer.send('open-file-choosing'),
  openImplantZipChoosing: () => ipcRenderer.send('open-implant-zip-choosing'),
  chooseDirectory,
  chooseFile: (callback) => ipcRenderer.on('choose-file', (event, filePath) => callback(filePath)),
  chooseImplantZip: (callback) => ipcRenderer.on('choose-implant-zip', (event, filePath) => callback(filePath)),

  // 缓存路径管理
  setCachePath: (newPath) => ipcRenderer.invoke('set-cache-path', newPath),
  autoFindCacheDir: () => ipcRenderer.invoke('auto-find-cache-dir'),
  
  // 规则管理API
  getRules: () => ipcRenderer.invoke('get-rules'),
  getResponseRules: () => ipcRenderer.invoke('get-response-rules'),
  saveRule: (rule) => ipcRenderer.invoke('save-response-rule', rule),
  saveRules: (rules) => ipcRenderer.invoke('save-response-rules', rules),
  deleteRule: (ruleId, rulesetId = null) => ipcRenderer.invoke('delete-response-rule', ruleId, rulesetId),
  toggleRule: (ruleId, enabled, compatibilityProtectionEnabled = true, rulesetId = null) => ipcRenderer.invoke('toggle-response-rule', ruleId, enabled, compatibilityProtectionEnabled, rulesetId),
  resetRuleTriggers: (ruleId, rulesetId = null) => ipcRenderer.invoke('reset-rule-triggers', ruleId, rulesetId),
  saveResponseRules: (rules) => ipcRenderer.invoke('save-response-rules', rules),
  getEffectiveCompat: (groupId) => ipcRenderer.invoke('get-effective-compat', groupId),
  exportResponseRules: () => ipcRenderer.invoke('export-response-rules'),
  importResponseRules: () => ipcRenderer.invoke('import-response-rules'),
  importResponseRulesFromData: (rulesData) => ipcRenderer.invoke('import-response-rules-from-data', rulesData),
  getActionTypes: (ruleType) => ipcRenderer.invoke('get-action-types', ruleType),

  // 注入包相关
  importImplantZip: (sourcePath) => ipcRenderer.invoke('import-implant-zip', sourcePath),
  downloadAndImportInjectionPackage: (arrayBuffer, rulesetName) => ipcRenderer.invoke('download-and-import-injection-package', arrayBuffer, rulesetName),
  downloadAndSaveInjectionPackage: (arrayBuffer, originalFileName, rulesetName) => ipcRenderer.invoke('download-and-save-injection-package', arrayBuffer, originalFileName, rulesetName),
  downloadAndSaveInjectionPackageWithMD5: (arrayBuffer, fileName, rulesetName, newFileMD5) => ipcRenderer.invoke('download-and-save-injection-package-with-md5', arrayBuffer, fileName, rulesetName, newFileMD5),

  // 更新相关API
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  updateConfirm: () => ipcRenderer.send('update-confirm'),
  updateInstall: () => ipcRenderer.send('update-install'),
  onUpdateAvailable: (callback) => ipcRenderer.on('update-available', (event, data) => callback(data)),
  onUpdateDownloadProgress: (callback) => ipcRenderer.on('update-download-progress', (event, data) => callback(data)),
  onUpdateDownloaded: (callback) => ipcRenderer.on('update-downloaded', callback),
  onUpdateNotAvailable: (callback) => ipcRenderer.on('update-not-available', (event, data) => callback(data)),

  // 进程监控API
  startProcessMonitor: () => ipcRenderer.invoke('start-process-monitor'),
  stopProcessMonitor: () => ipcRenderer.invoke('stop-process-monitor'),
  getProcessMonitorStatus: () => ipcRenderer.invoke('get-process-monitor-status'),

  // TUN 强制软包模式API
  startTun: () => ipcRenderer.invoke('start-tun'),
  stopTun: () => ipcRenderer.invoke('stop-tun'),
  getTunStatus: () => ipcRenderer.invoke('get-tun-status'),
  setTunProcesses: (processes) => ipcRenderer.invoke('set-tun-processes', processes),
  getTunProcesses: () => ipcRenderer.invoke('get-tun-processes'),
  onTunStatus: (callback) => ipcRenderer.on('tun-status', callback),

  // 进程加速API
  setSpeed: (factor) => ipcRenderer.invoke('set-speed', factor),
  resetSpeed: () => ipcRenderer.invoke('reset-speed'),
  getSpeedStatus: () => ipcRenderer.invoke('get-speed-status'),
  onSpeedStatus: (callback) => ipcRenderer.on('speed-status', (event, data) => callback(data)),

  // TTS 语音生成API
  getTtsConfig: () => ipcRenderer.invoke('get-tts-config'),
  saveTtsConfig: (config) => ipcRenderer.invoke('save-tts-config', config),
  generateTtsForAnswers: (answers) => ipcRenderer.invoke('generate-tts-for-answers', answers),
  getTtsStatus: () => ipcRenderer.invoke('get-tts-status'),
  getTtsModels: () => ipcRenderer.invoke('get-tts-models'),
  setTtsModel: (modelName) => ipcRenderer.invoke('set-tts-model', modelName),

  // TTS 预清洗审批API
  getPendingTtsApproval: () => ipcRenderer.invoke('get-pending-tts-approval'),
  approveTtsQueue: (items, basePath) => ipcRenderer.invoke('approve-tts-queue', items, basePath),
  skipTtsQueue: () => ipcRenderer.invoke('skip-tts-queue'),
  onTtsApprovalPending: (callback) => ipcRenderer.on('tts-approval-pending', (event, data) => callback(data)),

  // 已登记资源的通用下载 API
  getA366Resources: () => ipcRenderer.invoke('get-a366-resources'),
  downloadA366Resource: (group, opts) => ipcRenderer.invoke('download-a366-resource', group, opts),
  getA366DownloadStatus: (group) => ipcRenderer.invoke('get-a366-download-status', group),
  abortA366Download: (group) => ipcRenderer.invoke('abort-a366-download', group),
  onA366DownloadProgress: (callback) => ipcRenderer.on('a366-download-progress', (event, data) => callback(data)),

  // 扩展规则集下载
  downloadRuleFile: (url) => ipcRenderer.invoke('download-rule-file', url),
  openUrl: (url) => ipcRenderer.invoke('open-url', url),

  // 数据分析API
  getAnalyticsEnabled: () => ipcRenderer.invoke('get-analytics-enabled'),
  setAnalyticsEnabled: (enabled) => ipcRenderer.invoke('set-analytics-enabled', enabled),
  captureEvent: (eventName, properties) => ipcRenderer.invoke('capture-event', eventName, properties),

  // 协议相关API
  getAgreementContent: () => ipcRenderer.invoke('get-agreement-content'),
  acceptAgreement: (version) => ipcRenderer.invoke('accept-agreement', version),
  rejectAgreement: () => ipcRenderer.invoke('reject-agreement'),
})
`;

const DESKTOP_PRELOAD_BRIDGE_SOURCE = `function createBridge(ipc) {
  return {
    call(moduleName, method, ...args) {
      return ipc.invoke('auto366:call', moduleName, method, args);
    },
    on(channel, callback) {
      // Only application notifications; never expose Electron event objects.
      if (typeof channel !== 'string' || !/^[a-z][a-z0-9:-]{0,95}$/.test(channel) || typeof callback !== 'function') throw new Error('无效事件订阅');
      const listener = (_event, data) => callback(data);
      ipc.on(channel, listener);
      return () => ipc.removeListener(channel, listener);
    }
  };
}
function legacyBridge(ipc) {
  return {
    invoke: (...args) => ipc.invoke(...args),
    send: (...args) => ipc.send(...args),
    on(channel, callback) {
      const listener = (_event, ...args) => callback(null, ...args);
      ipc.on(channel, listener);
      return () => ipc.removeListener(channel, listener);
    }
  };
}
module.exports = { createBridge, legacyBridge };
`;

/** The `electron` module that the desktop preload requires. */
const ELECTRON_STUB = `(function () {
  var transport = window.__E2RN__;
  if (!transport) {
    console.error('[e2rn] the page bridge is missing - the preload cannot work.');
  }
  var ipcRenderer = {
    invoke: function (channel) {
      var args = Array.prototype.slice.call(arguments, 1);
      return transport.invoke(channel, args);
    },
    send: function (channel) {
      var args = Array.prototype.slice.call(arguments, 1);
      transport.send(channel, args);
    },
    sendSync: function (channel) {
      console.warn('[e2rn] ipcRenderer.sendSync("' + channel + '") has no synchronous equivalent on React Native.');
      return undefined;
    },
    on: function (channel, listener) {
      transport.on(channel, listener);
      return this;
    },
    once: function (channel, listener) {
      transport.once(channel, listener);
      return this;
    },
    removeListener: function (channel, listener) {
      transport.removeListener(channel, listener);
      return this;
    },
    removeAllListeners: function (channel) {
      transport.removeAllListeners(channel);
      return this;
    },
    postMessage: function () {}
  };
  var electronStub = {
    contextBridge: {
      exposeInMainWorld: function (key, value) { window[key] = value; },
      exposeInIsolatedWorld: function (worldId, key, value) { window[key] = value; }
    },
    ipcRenderer: ipcRenderer,
    ipcMain: undefined,
    app: undefined,
    BrowserWindow: undefined,
    dialog: undefined,
    shell: undefined
  };
  window.__E2RN_ELECTRON__ = electronStub;
})();`;

/** The tiny CommonJS loader that runs the (unmodified) desktop preload. */
const LOADER_HEAD = `  var __e2rnDefs = {};
  var __e2rnCache = {};
  function __e2rnRequire(name) {
    if (name === 'electron') { return window.__E2RN_ELECTRON__; }
    var key = String(name).replace(/^\\.\\//, '').replace(/\\.js$/, '');
    if (Object.prototype.hasOwnProperty.call(__e2rnCache, key)) { return __e2rnCache[key].exports; }
    var factory = __e2rnDefs[key];
    if (!factory) { throw new Error('[e2rn] Unsupported require() in preload: ' + name); }
    var mod = {exports: {}};
    __e2rnCache[key] = mod;
    factory(mod, mod.exports, __e2rnRequire);
    return mod.exports;
  }
  __e2rnDefs['bridge'] = function (module, exports, require) {`;

const LOADER_TAIL = `  };
  __e2rnDefs['index'] = function (module, exports, require) {`;

const LOADER_END = `  };
  __e2rnRequire('./index');
})();`;

export interface PreloadScriptOptions {
  /** Id of the window the script is injected into. */
  windowId?: string;
}

const scriptCache = new Map<string, string>();

/**
 * Returns the complete preload script.
 *
 * The result is a single IIFE that can be handed to
 * `injectedJavaScriptBeforeContentLoaded` / `injectJavaScript` as is.
 */
export function buildPreloadScript(options?: PreloadScriptOptions): string {
  const windowId = options && options.windowId !== undefined ? String(options.windowId) : '';
  const cached = scriptCache.get(windowId);
  if (cached) {
    return cached;
  }
  const script = [
    '(function () {',
    '  if (window.__E2RN_PRELOAD__) { return; }',
    '  window.__E2RN_PRELOAD__ = true;',
    windowId ? `  window.__E2RN_WINDOW_ID__ = ${JSON.stringify(windowId)};` : '',
    SKIP_TUTORIAL_SOURCE,
    PRELOAD_BRIDGE_SOURCE,
    ELECTRON_STUB,
    LOADER_HEAD,
    DESKTOP_PRELOAD_BRIDGE_SOURCE,
    LOADER_TAIL,
    DESKTOP_PRELOAD_INDEX_SOURCE,
    LOADER_END,
  ]
    .filter(line => line !== '')
    .join('\n');
  scriptCache.set(windowId, script);
  return script;
}

/** The desktop preload sources (inlined, byte identical). */
export const PRELOAD_SOURCES = {
  index: DESKTOP_PRELOAD_INDEX_SOURCE,
  bridge: DESKTOP_PRELOAD_BRIDGE_SOURCE,
};

export default buildPreloadScript;
