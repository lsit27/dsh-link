'use strict';

/**
 * dsh-link 配置默认值与持久化。
 *
 * 敏感值（组共享密钥）只从环境变量读取，键名由 config.secretEnv 指定；
 * 代码与配置文件中不出现任何真实凭证，符合「环境变量注入」的脱敏约束。
 * 网络配置（非敏感）由 UI 保存到 dataDir/config.json，重启与升级后保留。
 */

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  // 本节点展示名；留空则自动生成。
  nodeName: '',
  // 逻辑组名；只有 group 相同的节点才会互相配对。
  group: 'default',
  // 组网模式：lan（直连 peers）| relay（经中继）| both。
  mode: 'lan',
  // 直连 peers 列表："host:port,host:port"。host 允许为主机名或占位符。
  peers: '',
  // 本节点监听端口（0 = 随机端口）。
  port: 0,
  // 心跳间隔（毫秒）。
  heartbeatMs: 15000,
  // 节点被判定离线的超时（毫秒）。
  offlineTimeoutMs: 45000,
  // 任务结果聚合等待上限（毫秒）。
  taskTimeoutMs: 120000,
  // 会话快照与任务状态持久化目录；相对于 profile 目录。
  dataDir: 'dsh-link',
  // 组共享密钥的环境变量名（值由运行环境注入，禁止写入配置）。
  secretEnv: 'DSH_LINK_SECRET',
  // 中继模式下的中继地址环境变量名。
  relayEnv: 'DSH_LINK_RELAY',
  // 是否允许来自非回环地址的直接请求（需显式开启）。
  allowRemote: false,
};

// UI 允许写入的配置字段（白名单）。
// 安全修复：secretEnv / relayEnv 属于部署期配置，不应由运行时 HTTP API 改写——
// 否则攻击者可把 secretEnv 指向不存在的环境变量，关闭 HMAC 验签（开放模式）。
// 需要修改时请在 profile 的 cordis.patch.yml 中配置并重启。
const UI_FIELDS = [
  'nodeName', 'group', 'mode', 'peers',
  'heartbeatMs', 'offlineTimeoutMs', 'taskTimeoutMs',
  'allowRemote',
];

function readConfig(raw = {}) {
  const cfg = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  // port 是历史遗留的展示字段：本节点监听端口由宿主 webServer 决定，
  // 插件自身不会监听该端口；保留字段仅为兼容旧配置，始终归一为 0。
  cfg.port = 0;
  cfg.heartbeatMs = positive(cfg.heartbeatMs, DEFAULTS.heartbeatMs);
  cfg.offlineTimeoutMs = positive(cfg.offlineTimeoutMs, DEFAULTS.offlineTimeoutMs);
  cfg.taskTimeoutMs = positive(cfg.taskTimeoutMs, DEFAULTS.taskTimeoutMs);
  if (!['lan', 'relay', 'both'].includes(cfg.mode)) cfg.mode = DEFAULTS.mode;
  cfg.allowRemote = cfg.allowRemote === true;
  return cfg;
}

function positive(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function configFile(dataDir) {
  return path.join(dataDir, 'config.json');
}

/** 读取 UI 保存的网络配置（不存在返回空对象）。 */
function loadStoredConfig(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(dataDir), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 合并：默认值 < loader/patch 配置 < UI 持久化配置。
 * 修复：UI 保存的设置必须高于 patch/raw，否则 UI 收紧的配置会在重启后被
 * patch 静默覆盖（曾出现 patch=lan/false 与磁盘 both/true 反复横跳）。
 */
function withStoredConfig(rawConfig, dataDir) {
  return readConfig({ ...DEFAULTS, ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}), ...loadStoredConfig(dataDir) });
}

/** 生成新的持久化配置：以当前有效配置为基线，合并 patch，再写入白名单字段。 */
function makeStoredConfig(rawConfig, dataDir, patch, current) {
  const base = current && typeof current === 'object' ? current : withStoredConfig(rawConfig, dataDir);
  const merged = { ...base, ...(patch && typeof patch === 'object' ? patch : {}) };
  return writeStoredConfig(dataDir, merged);
}

/** 把一份完整配置写入磁盘（仅白名单字段）。 */
function writeStoredConfig(dataDir, merged) {
  const file = configFile(dataDir);
  const out = {};
  for (const key of UI_FIELDS) {
    // 只写白名单字段；缺省时用默认值，避免 secretEnv/relayEnv 被写入。
    out[key] = sanitize(key, key in merged ? merged[key] : DEFAULTS[key]);
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  return readConfig(out);
}

/** 保存 UI 网络配置：从磁盘旧值合并 patch（保持与 makeStoredConfig 一致的语义）。 */
function saveNetworkConfig(dataDir, patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(configFile(dataDir), 'utf8')); } catch { /* 首次 */ }
  const merged = { ...cur, ...(patch && typeof patch === 'object' ? patch : {}) };
  return writeStoredConfig(dataDir, merged);
}

function sanitize(key, value) {
  switch (key) {
    case 'mode':
      return ['lan', 'relay', 'both'].includes(value) ? value : DEFAULTS.mode;
    case 'port':
      return Number.isInteger(value) && value >= 0 && value <= 65535 ? value : 0;
    case 'heartbeatMs':
    case 'offlineTimeoutMs':
    case 'taskTimeoutMs':
      return positive(value, DEFAULTS[key]);
    case 'allowRemote':
      return value === true;
    case 'group':
    case 'nodeName':
      return typeof value === 'string' ? value.trim().slice(0, 120) : DEFAULTS[key];
    default:
      return typeof value === 'string' ? value.slice(0, 2000) : String(value ?? '');
  }
}

/** 对外展示的安全配置（不含任何密钥值，只报告是否已从环境变量注入）。 */
function publicConfig(cfg, secret, relayUrl) {
  return {
    nodeName: cfg.nodeName,
    group: cfg.group,
    mode: cfg.mode,
    peers: cfg.peers,
    port: cfg.port,
    heartbeatMs: cfg.heartbeatMs,
    offlineTimeoutMs: cfg.offlineTimeoutMs,
    taskTimeoutMs: cfg.taskTimeoutMs,
    allowRemote: cfg.allowRemote,
    secretEnv: cfg.secretEnv,
    relayEnv: cfg.relayEnv,
    secretConfigured: !!secret,
    relayConfigured: !!relayUrl,
  };
}

/** 从环境变量读取密钥；缺失返回 undefined。 */
function readSecret(cfg) {
  const name = typeof cfg.secretEnv === 'string' ? cfg.secretEnv : DEFAULTS.secretEnv;
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** 从环境变量读取中继地址；缺失返回 undefined。 */
function readRelay(cfg) {
  const name = typeof cfg.relayEnv === 'string' ? cfg.relayEnv : DEFAULTS.relayEnv;
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** 解析 peers 字符串为 [{host, port}]，严格校验 host，防止 URL 注入/SSRF。 */
function parsePeers(cfg) {
  const out = [];
  if (typeof cfg.peers !== 'string') return out;
  // 合法：主机名、IPv4、IPv6（中括号）。拒绝 userinfo、路径、查询、空白等。
  const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|\[[0-9A-Fa-f:]+\])$/;
  for (const part of cfg.peers.split(',')) {
    const token = part.trim();
    if (!token) continue;
    let host;
    let port;
    if (token.startsWith('[')) { // IPv6: [::1]:3080
      const close = token.indexOf(']');
      if (close < 0 || token[close + 1] !== ':') continue;
      host = token.slice(0, close + 1);
      port = Number(token.slice(close + 2));
    } else {
      const at = token.lastIndexOf(':');
      if (at <= 0) continue;
      host = token.slice(0, at).trim();
      port = Number(token.slice(at + 1));
    }
    if (!HOST_RE.test(host) || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
    out.push({ host, port });
  }
  return out;
}

module.exports = {
  DEFAULTS, UI_FIELDS, readConfig, withStoredConfig, loadStoredConfig,
  saveNetworkConfig, makeStoredConfig, writeStoredConfig, publicConfig,
  readSecret, readRelay, parsePeers,
};
