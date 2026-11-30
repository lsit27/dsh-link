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

// UI 允许写入的配置字段（白名单）；密钥、密钥环境变量名以外的敏感项一律不落盘。
const UI_FIELDS = [
  'nodeName', 'group', 'mode', 'peers', 'port',
  'heartbeatMs', 'offlineTimeoutMs', 'taskTimeoutMs',
  'allowRemote', 'secretEnv', 'relayEnv',
];

function readConfig(raw = {}) {
  const cfg = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  cfg.port = Number.isInteger(cfg.port) && cfg.port >= 0 ? cfg.port : 0;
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

/** 合并：默认值 < UI 存储 < loader/patch 显式配置。 */
function withStoredConfig(rawConfig, dataDir) {
  return readConfig({ ...loadStoredConfig(dataDir), ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) });
}

/** 保存 UI 网络配置（仅白名单字段，密钥相关只存环境变量名，不存值）。 */
function saveNetworkConfig(dataDir, patch) {
  const file = configFile(dataDir);
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 首次 */ }
  const merged = { ...cur, ...(patch && typeof patch === 'object' ? patch : {}) };
  const out = {};
  for (const key of UI_FIELDS) {
    if (key in merged) out[key] = sanitize(key, merged[key]);
  }
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2), { encoding: 'utf8', mode: 0o600 });
  return readConfig(out);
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

/** 解析 peers 字符串为 [{host, port}]，忽略非法项。 */
function parsePeers(cfg) {
  const out = [];
  if (typeof cfg.peers !== 'string') return out;
  for (const part of cfg.peers.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const at = token.lastIndexOf(':');
    if (at <= 0) continue;
    const host = token.slice(0, at).trim();
    const port = Number(token.slice(at + 1));
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
    out.push({ host, port });
  }
  return out;
}

module.exports = {
  DEFAULTS, UI_FIELDS, readConfig, withStoredConfig, loadStoredConfig,
  saveNetworkConfig, publicConfig, readSecret, readRelay, parsePeers,
};
