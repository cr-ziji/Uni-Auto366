/**
 * 局域网代理开关与内网地址。
 *
 * 「开放代理到局域网」打开后，代理监听 `0.0.0.0`（而不是默认的
 * `127.0.0.1`），让同一局域网内的其它设备（例如电脑开代理、手机连过来）
 * 也能连上。桌面端用 Node 的 `os.networkInterfaces()` 枚举内网 IPv4；
 * 移动端的 `os` 是 polyfill，需先异步刷新原生网卡信息再读取。
 *
 * 除代理本身外，答案/配置 bucket 服务器（modules/local-server）也被远端
 * 客户端访问：远程连过来后，注入到页面里的脚本如果还写死 `127.0.0.1`，
 * 会指向客户端自己而读不到答案。因此这里统一提供 bucket 地址（host /
 * 候选列表），供注入层与响应替换层按「局域网是否开启」动态选择。
 */
const os = require('os');
const { isMobile } = require('./platform');
const config = require('../config');

/** 虚拟/隧道网卡名特征：这些网段手机通常连不上，选 bucket 地址时排到最后。 */
const VIRTUAL_IFACE = /virtual|vmware|vbox|virtualbox|veth|docker|wsl|hyper-v|vethernet|loopback|tun|tap|tailscale|zerotier|hamachi|bluetooth|pan|ppp|nat/i;

/** 是否开启了「开放代理到局域网」。 */
function isLanEnabled() {
  return config.get('proxy-lan') === 'true';
}

/** 代理实际监听地址：LAN 开启用 0.0.0.0，否则只监听本机回环。 */
function listenHost() {
  return isLanEnabled() ? '0.0.0.0' : '127.0.0.1';
}

/** 收集所有非回环 IPv4（含网卡名与是否虚拟网卡），保持网卡枚举顺序。 */
function getLanInterfaces() {
  const result = [];
  const interfaces = os.networkInterfaces?.() || {};
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        result.push({ name, address: info.address, virtual: VIRTUAL_IFACE.test(name) });
      }
    }
  }
  return result;
}

/** 网卡排序权重：真实物理网卡优先，`.1` 结尾（常是 NAT 网关/虚拟网段）靠后。 */
function rankLan(info) {
  let score = 0;
  if (info.virtual) score += 1000;
  if (/\.1$/.test(info.address)) score += 100;
  return score;
}

/** 排序后的网卡列表（真实网卡优先）。 */
function sortedLanInterfaces() {
  return getLanInterfaces().sort((a, b) => rankLan(a) - rankLan(b));
}

/** 收集所有非回环的 IPv4 地址（去重，真实物理网卡优先、网关/虚拟网段靠后）。 */
function getLanAddresses() {
  const result = [];
  const seen = new Set();
  for (const info of sortedLanInterfaces()) {
    if (!seen.has(info.address)) {
      seen.add(info.address);
      result.push(info.address);
    }
  }
  return result;
}

/**
 * 拿到当前可用于局域网访问的内网地址。
 *
 * 桌面端直接同步枚举；移动端先异步刷新原生网卡信息（`os` polyfill 里由
 * 原生 `Auto366Net.getLocalIp` 回填），再读取缓存。
 */
async function refreshLanAddresses() {
  if (isMobile && typeof os.refreshNetworkInterfaces === 'function') {
    try {
      await os.refreshNetworkInterfaces();
    } catch (error) {
      // 原生层不可用时忽略，回退到空列表（下面会提示未检测到内网地址）。
    }
  }
  return getLanAddresses();
}

/**
 * 客户端访问 bucket 服务器该用的 host。
 *
 * LAN 开启时返回首选内网 IPv4（远程客户端与"本机访问自己的内网 IP"都可达），
 * 未开启时返回回环地址。
 */
function bucketHost() {
  if (!isLanEnabled()) return '127.0.0.1';
  return getLanAddresses()[0] || '127.0.0.1';
}

/**
 * bucket 服务器候选 host 列表（按可达性排序，末尾始终带 127.0.0.1 兜底）。
 * 多网卡时可供脚本做故障转移；未开启 LAN 时只有回环地址。
 */
function bucketHosts() {
  const hosts = isLanEnabled() ? getLanAddresses() : [];
  if (!hosts.includes('127.0.0.1')) hosts.push('127.0.0.1');
  return hosts;
}

module.exports = {
  isLanEnabled,
  listenHost,
  getLanAddresses,
  getLanInterfaces,
  refreshLanAddresses,
  bucketHost,
  bucketHosts,
};
