/**
 * 把桌面端 package.json 的版本号同步到手机版（reactnative）。
 *
 * 同步内容：
 *   1. reactnative/package.json 的 version
 *   2. reactnative/src/shims/electron/app.ts 的 APP_VERSION
 *   3. reactnative 原生工程（Android versionName/versionCode、iOS
 *      MARKETING_VERSION/CURRENT_PROJECT_VERSION）：交给 rn-versioning --write
 *
 * 用法（仓库根目录）：
 *   npm run version:sync
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const mobileDir = path.join(root, 'reactnative');
const desktopPkgPath = path.join(root, 'package.json');
const mobilePkgPath = path.join(mobileDir, 'package.json');
const appTsPath = path.join(mobileDir, 'src', 'shims', 'electron', 'app.ts');

function fail(message) {
  console.error(`[版本同步] ${message}`);
  process.exit(1);
}

const desktopPkg = JSON.parse(fs.readFileSync(desktopPkgPath, 'utf8'));
const version = String(desktopPkg.version || '').trim();
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(`桌面 package.json 的 version 无效：${JSON.stringify(desktopPkg.version)}`);
}

const mobilePkg = JSON.parse(fs.readFileSync(mobilePkgPath, 'utf8'));
const previousMobileVersion = mobilePkg.version;
mobilePkg.version = version;
fs.writeFileSync(mobilePkgPath, `${JSON.stringify(mobilePkg, null, 2)}\n`, 'utf8');

const appTs = fs.readFileSync(appTsPath, 'utf8');
const appVersionPattern = /(export const APP_VERSION\s*=\s*)(['"])([^'"]*)(\2\s*;)/;
if (!appVersionPattern.test(appTs)) {
  fail('未在 reactnative/src/shims/electron/app.ts 中找到 APP_VERSION');
}
const nextAppTs = appTs.replace(appVersionPattern, (_, prefix, quote, _old, suffix) => {
  return `${prefix}${quote}${version}${suffix}`;
});
fs.writeFileSync(appTsPath, nextAppTs, 'utf8');

console.log(
  `[版本同步] 桌面 package.json: ${version}；` +
    `reactnative/package.json: ${previousMobileVersion} -> ${version}；` +
    `APP_VERSION: ${version}`,
);

// 原生工程版本交给 rn-versioning（等价于在 reactnative 下执行 version:write）。
const rnVersioningBin = path.join(
  mobileDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'rn-versioning.cmd' : 'rn-versioning',
);
if (!fs.existsSync(rnVersioningBin)) {
  fail('未找到 rn-versioning，请先在 reactnative 目录执行 npm install');
}
const result = spawnSync(rnVersioningBin, ['--write'], {
  cwd: mobileDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.error) {
  fail(`调用 rn-versioning 失败：${result.error.message}`);
}
if (result.status !== 0) {
  fail(`rn-versioning --write 失败（退出码 ${result.status}）`);
}

console.log('[版本同步] 完成。');
