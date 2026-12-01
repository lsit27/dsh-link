'use strict';

/**
 * dsh-link —— 跨设备 DSH 互联协作插件（Host 端）
 *
 * 让不同设备上的 DSH 组成逻辑组（DSH Group），实现：
 *   1. 相互通信：全信封 HMAC 签名的点对点 / 组播消息
 *   2. 分配任务：任务广播、认领、结果聚合、超时收敛
 *   3. 保持会话：会话快照持久化、版本 LWW、恢复与受控迁移
 *   4. 协同工作：工作项版本同步、冲突检测与审计
 *
 * 安全设计：
 *   - HMAC 覆盖完整信封（含 from/group/type/to/ts/nonce），VERSION=2
 *   - 无共享密钥默认 fail-closed；仅显式 allowInsecure 时进入开放模式
 *   - inbox 认证靠 HMAC（不套来源白名单，否则 lan 模式无法跨设备）
 *   - 管理端点（status/config/overview/action）套宿主鉴权 + 来源校验
 *   - 数据目录限定在 profile 目录内，不再落 System32
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULTS, readConfig, withStoredConfig, saveNetworkConfig, publicConfig,
  readSecret, readRelay, parsePeers,
} = require('./lib/config.js');
// DSH 安全凭证 seam：通过 GUI 保存的密钥存进 harness 私有凭证文件，
// 不落入 dsh-link 的明文 config.json。品牌类型在运行时就是普通字符串。
const CRED_SECRET = 'DSH_LINK_SECRET';
const CRED_RELAY = 'DSH_LINK_RELAY';
const { loadOrCreate } = require('./lib/identity.js');
const { createStore } = require('./lib/store.js');
const { makeEnvelope, verifyEnvelope, VERSION } = require('./lib/protocol.js');
const { createHttpTransport, createRelayTransport } = require('./lib/transport.js');
const { createNodeRegistry } = require('./lib/node.js');
const { createTaskManager } = require('./lib/tasks.js');
const { createSessionManager } = require('./lib/session.js');
const { createCollabManager } = require('./lib/collab.js');

const PATH_INBOX = '/dsh-link/inbox';
const PATH_STATUS = '/dsh-link/status';
const PATH_CONFIG = '/dsh-link/config';
const PATH_OVERVIEW = '/dsh-link/overview';
const PATH_ACTION = '/dsh-link/action';

const ALL_PATHS = [PATH_INBOX, PATH_STATUS, PATH_CONFIG, PATH_OVERVIEW, PATH_ACTION];

// 开放模式（allowInsecure）下的固定公开密钥：仅用于让 HMAC 保留消息完整性与
// 重放防护；不提供真实身份认证。生产必须注入 DSH_LINK_SECRET。
const OPEN_SECRET = 'dsh-link-open-mode-public-key';

/** 安全解析 profile 目录：优先宿主权威 profileContext，绝不回退到 process.cwd()。 */
function resolveProfileDir(ctx) {
  let pc;
  try { pc = ctx.get?.('profileContext', true); } catch { pc = undefined; }
  if (pc && typeof pc.dir === 'string' && pc.dir) return { dir: pc.dir, source: 'profileContext' };
  const envDir = process.env.DSH_PROFILE_DIR;
  if (envDir && fs.existsSync(envDir)) return { dir: envDir, source: 'env' };
  // 猜测常见位置（仅当确实存在），避免落进 System32。
  const name = (pc && pc.name) || process.env.DSH_PROFILE || 'web';
  const guess = path.join(os.homedir(), '.dsh', 'profiles', name);
  if (fs.existsSync(guess)) return { dir: guess, source: 'homedir-guess' };
  // 最后兜底：用户主目录下，明确标记，由 diagnostics 告警。
  return { dir: path.join(os.homedir(), '.dsh', 'profiles', 'web'), source: 'fallback-unverified' };
}

/** 迁移旧数据（如误写入 System32 的 dsh-link 目录）到新目录：复制→校验→备份。 */
function migrateLegacyData(legacyDir, targetDir, log) {
  if (!legacyDir) return 0;
  let legacy = legacyDir;
  try { legacy = path.resolve(legacyDir); } catch { return 0; }
  if (legacy === path.resolve(targetDir)) return 0;
  if (!fs.existsSync(legacy)) return 0;
  const files = ['identity.json', 'config.json', 'tasks.json', 'sessions.json', 'collab.json', 'collab-audit.json'];
  let copied = 0;
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    for (const f of files) {
      const src = path.join(legacy, f);
      const dst = path.join(targetDir, f);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
        copied += 1;
      }
    }
    if (copied > 0) {
      log('info', `dsh-link migrated ${copied} file(s): ${legacy} -> ${targetDir}`);
      // 备份旧目录（重命名而非删除），失败不影响启动。
      try { fs.renameSync(legacy, `${legacy}.migrated-${Date.now()}`); } catch { /* 忽略 */ }
    }
  } catch (err) {
    log('warn', `dsh-link migration failed: ${err && err.message || err}`);
  }
  return copied;
}

function isLoopback(addr) {
  if (typeof addr !== 'string') return false;
  const a = addr.replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1' || a === 'localhost';
}

function apply(ctx, rawConfig = {}) {
  // 局部 disposer：每个实例独立，避免一个实例的卸载误清理另一个实例的注册。
  const disposers = [];
  const disposeAll = () => {
    const list = disposers.splice(0);
    for (const dispose of list) {
      try { dispose(); } catch { /* 容错 */ }
    }
  };
  // 尽量早注册清理钩子，apply 中途抛错时也能回收已注册资源。
  ctx.effect(() => () => disposeAll(), 'dsh-link: cleanup');

  const log = (level, msg) => {
    try {
      const logger = ctx.logger;
      if (logger && typeof logger[level] === 'function') logger[level](msg);
    } catch { /* 日志失败不影响运行 */ }
  };

  // ---- profile 目录与数据目录（最高优先级修复）----
  const profile = resolveProfileDir(ctx);
  const bootstrap = readConfig(rawConfig);
  const relDataDir = typeof bootstrap.dataDir === 'string' && bootstrap.dataDir.trim()
    ? bootstrap.dataDir.trim() : DEFAULTS.dataDir;
  if (path.isAbsolute(relDataDir) || relDataDir.split(/[\\/]/).includes('..')) {
    throw new Error('dsh-link: dataDir 必须是 profile 目录内的相对路径');
  }
  const dataDir = path.resolve(profile.dir, relDataDir);
  // 逃逸防护：dataDir 必须位于 profile 目录内。
  const rel = path.relative(profile.dir, dataDir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('dsh-link: dataDir 逃逸 profile 目录');
  }
  // 迁移旧位置（process.cwd() 在宿主中是 System32，仅作为"读取来源"）。
  migrateLegacyData(path.join(process.cwd(), 'dsh-link'), dataDir, log);

  // 配置：UI 持久化 > patch/raw > 默认值（详见 config.js）。
  let cfg = withStoredConfig(rawConfig, dataDir);

  // 凭证读取：优先 DSH 安全凭证存储（GUI 录入），再回退环境变量。
  // 动态获取：凭证服务可能在 apply 之后才挂载，每次操作都重新取一次。
  const getCreds = () => ctx.get?.('credentials', true);
  let creds = getCreds();
  async function resolveCredential(name) {
    const service = getCreds();
    if (service && typeof service.resolve === 'function') {
      try {
        const hit = await service.resolve(name);
        if (hit && typeof hit.value === 'string' && hit.value) return hit.value;
      } catch { /* 凭证服务未就绪时忽略 */ }
    }
    return process.env[name] || undefined;
  }
  // 启动时同步读取一次用于传输构建；GUI 保存后由 handleAction 热更新。
  let secret = readSecret(cfg) || undefined;
  let relayUrl = readRelay(cfg) || undefined;
  const localNode = loadOrCreate(dataDir, cfg.nodeName, cfg.group);
  const store = createStore(dataDir);

  /** 有效密钥：无密钥且 allowInsecure 时用公开常量，否则 undefined（fail-closed）。 */
  function effectiveSecret() {
    if (secret) return secret;
    if (cfg.allowInsecure === true) return OPEN_SECRET;
    return undefined;
  }

  // ---- 传输层 ----
  let transports = [];
  function rebuildTransports() {
    const next = [];
    if (cfg.mode === 'lan' || cfg.mode === 'both') {
      const peers = parsePeers(cfg);
      if (peers.length) next.push(createHttpTransport({ peers }));
    }
    if ((cfg.mode === 'relay' || cfg.mode === 'both') && relayUrl) {
      next.push(createRelayTransport({ relayUrl }));
    }
    transports = next;
  }
  rebuildTransports();

  function broadcast(envelope, to) {
    const env = { ...envelope, to: to || envelope.to || '*' };
    for (const t of transports) {
      Promise.resolve(t.send(env)).then((result) => {
        if (result && result.details) {
          for (const d of result.details) {
            if (!d.ok) log('warn', `dsh-link send failed (${t.kind} -> ${d.target}): status=${d.status} ${d.error || d.body || ''}`);
          }
        }
      }).catch((err) => log('warn', `dsh-link send failed (${t.kind}): ${err && err.message || err}`));
    }
  }

  // ---- 节点注册与业务管理器（传 getter，热更新即时生效）----
  const registry = createNodeRegistry(localNode, () => cfg);
  const secretGetter = () => effectiveSecret();
  const groupGetter = () => cfg.group;
  const tasks = createTaskManager({ store, secret: secretGetter, localNode, group: groupGetter, broadcast, cfg: () => cfg });
  const sessions = createSessionManager({ store, secret: secretGetter, localNode, group: groupGetter, broadcast });
  const collab = createCollabManager({ store, secret: secretGetter, localNode, group: groupGetter, broadcast });

  // ---- 消息收件：验签 -> 分发 ----
  function receive(envelope) {
    const activeSecret = effectiveSecret();
    if (!activeSecret) {
      log('warn', 'dsh-link rejected envelope: no shared secret (set DSH_LINK_SECRET or allowInsecure)');
      return { ok: false, reason: 'no-shared-secret' };
    }
    const verified = verifyEnvelope(activeSecret, envelope, cfg.group);
    if (!verified.ok) {
      log('warn', `dsh-link rejected envelope: ${verified.reason}`);
      return { ok: false, reason: verified.reason };
    }
    const env = verified.value;
    if (env.to !== '*' && env.to !== localNode.nodeId) {
      return { ok: true, forwarded: false };
    }
    const result = registry.dispatch(env, { localNode });
    return { ok: true, ...result };
  }

  registry.on('hello', (env) => {
    broadcast(makeEnvelope(effectiveSecret(), localNode.nodeId, cfg.group, 'hello:ack', {
      nodeName: localNode.nodeName,
    }), env.from);
  });
  registry.on('hello:ack', () => {});
  registry.on('heartbeat', () => {});
  registry.on('chat', (env) => {
    log('info', `dsh-link chat from ${env.from}: ${String(env.body && env.body.text || '').slice(0, 120)}`);
  });
  registry.on('task:dispatch', (env) => tasks.onDispatch(env));
  registry.on('task:claimed', (env) => tasks.onClaimed(env));
  registry.on('task:result', (env) => {
    const { taskId, result, ok } = env.body || {};
    if (taskId) tasks.report(taskId, { result, ok, from: env.from });
  });
  registry.on('session:sync', (env) => sessions.onSync(env));
  registry.on('session:handoff', (env) => sessions.onHandoff(env));
  registry.on('collab:update', (env) => collab.onRemoteUpdate(env));
  registry.on('collab:progress', (env) => collab.onRemoteProgress(env));

  // ---- HTTP 工具 ----
  function readBody(req, limit = 1 << 20) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let done = false;
      let tooLarge = false;
      req.on('data', (c) => {
        if (done) return;
        size += c.length;
        if (size > limit) {
          tooLarge = true;
          chunks.length = 0;
          return; // 继续接收但丢弃，保证 end 事件触发，能返回 413
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (done) return;
        done = true;
        if (tooLarge) {
          const err = new Error('body too large');
          err.code = 413;
          reject(err);
          return;
        }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (err) { reject(err); }
      });
      req.on('error', (err) => { if (!done) { done = true; reject(err); } });
    });
  }

  function json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }

  /** 宿主鉴权：复用 connection.requestRejection。 */
  function hostRejection(req) {
    try { return ctx.get?.('connection', true)?.requestRejection?.(req); }
    catch { return undefined; }
  }

  /** 管理端点守卫：宿主鉴权 + 非回环来源检查（受 allowRemote 控制）。 */
  function guardManagement(req) {
    const rejection = hostRejection(req);
    if (rejection !== undefined) return rejection;
    const addr = req.socket && req.socket.remoteAddress;
    if (!isLoopback(addr) && cfg.allowRemote !== true) return 403;
    return undefined;
  }

  // 防御性清理：先移除任何残留的旧路由（含 PATH_CONFIG / OVERVIEW / ACTION）。
  if (ctx.webServer) {
    for (const table of ['exact', 'prefixes']) {
      const map = ctx.webServer[table];
      if (map instanceof Map) {
        for (const p of ALL_PATHS) map.delete(p);
      }
    }
  }

  if (ctx.webServer) {
    // inbox：豁免来源校验（靠 HMAC 全信封签名），否则 lan 模式无法跨设备。
    disposers.push(ctx.webServer.register({
      kind: 'exact', path: PATH_INBOX,
      async handler(req, res) {
        try {
          const envelope = await readBody(req);
          const result = receive(envelope);
          json(res, result.ok ? 200 : 401, result);
        } catch (err) {
          log('warn', `dsh-link inbox bad request: ${err && err.message || err}`);
          json(res, err && err.code === 413 ? 413 : 400, { ok: false, reason: 'bad-request' });
        }
      },
    }));

    disposers.push(ctx.webServer.register({
      kind: 'exact', path: PATH_STATUS,
      handler(req, res) {
        const rejection = guardManagement(req);
        if (rejection !== undefined) return json(res, rejection, { ok: false, error: rejection === 401 ? '需要登录凭证' : '拒绝非本机请求' });
        json(res, 200, status());
      },
    }));

    disposers.push(ctx.webServer.register({
      kind: 'exact', path: PATH_CONFIG,
      async handler(req, res) {
        const rejection = guardManagement(req);
        if (rejection !== undefined) return json(res, rejection, { ok: false, error: rejection === 401 ? '需要登录凭证' : '拒绝非本机请求' });
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            return json(res, 200, { ok: true, config: publicConfig(cfg, secret, relayUrl) });
          }
          if (req.method === 'POST') {
            const patch = await readBody(req);
            applyNetworkConfig(saveNetworkConfig(dataDir, patch));
            log('info', `dsh-link config updated: mode=${cfg.mode} group=${cfg.group} peers=${cfg.peers || '(none)'}`);
            return json(res, 200, { ok: true, config: publicConfig(cfg, secret, relayUrl) });
          }
          res.writeHead(405, { Allow: 'GET, HEAD, POST' });
          res.end();
        } catch (err) {
          log('warn', `dsh-link config error: ${err && err.message || err}`);
          json(res, err && err.code === 413 ? 413 : 400, { ok: false, reason: 'bad-config' });
        }
      },
    }));

    disposers.push(ctx.webServer.register({
      kind: 'exact', path: PATH_OVERVIEW,
      handler(req, res) {
        const rejection = guardManagement(req);
        if (rejection !== undefined) return json(res, rejection, { ok: false, error: rejection === 401 ? '需要登录凭证' : '拒绝非本机请求' });
        json(res, 200, { ok: true, data: overview() });
      },
    }));

    disposers.push(ctx.webServer.register({
      kind: 'exact', path: PATH_ACTION,
      async handler(req, res) {
        const rejection = guardManagement(req);
        if (rejection !== undefined) return json(res, rejection, { ok: false, error: rejection === 401 ? '需要登录凭证' : '拒绝非本机请求' });
        try {
          if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
          const args = await readBody(req);
          const data = handleAction(args);
          json(res, 200, { ok: true, data });
        } catch (err) {
          // 本地管理操作：把错误信息回传给本机 UI 用于提示（不含密钥值）。
          json(res, 400, { ok: false, error: String(err && err.message || err) });
        }
      },
    }));
  }

  /** 应用新配置：重建传输、心跳，广播 hello，清理失效节点。 */
  function applyNetworkConfig(next) {
    const prevGroup = cfg.group;
    cfg = next;
    secret = readSecret(cfg);
    relayUrl = readRelay(cfg);
    localNode.nodeName = cfg.nodeName || localNode.nodeName;
    rebuildTransports();
    if (prevGroup !== cfg.group) registry.clearPeers();
    startHeartbeat();
    // 立即广播 hello，让新 peers 无需等下一个心跳周期。
    broadcast(makeEnvelope(effectiveSecret(), localNode.nodeId, cfg.group, 'hello', {
      nodeName: localNode.nodeName,
    }), '*');
  }

  let heartbeatDisposer = null;
  function startHeartbeat() {
    if (heartbeatDisposer) { heartbeatDisposer(); heartbeatDisposer = null; }
    if (ctx.timer && typeof ctx.timer.interval === 'function') {
      heartbeatDisposer = ctx.timer.interval(() => {
        const activeSecret = effectiveSecret();
        if (activeSecret) {
          broadcast(makeEnvelope(activeSecret, localNode.nodeId, cfg.group, 'heartbeat', {
            nodeName: localNode.nodeName,
          }), '*');
        }
        registry.sweep();
        tasks.sweepTimeouts();
      }, cfg.heartbeatMs);
      disposers.push(() => { if (heartbeatDisposer) { heartbeatDisposer(); heartbeatDisposer = null; } });
    }
  }
  startHeartbeat();

  // 异步解析 GUI 保存的凭证（credentials 存储）并热更新；环境变量作为兜底。
  function refreshCredentials() {
    return Promise.all([resolveCredential(CRED_SECRET), resolveCredential(CRED_RELAY)]).then(([s, r]) => {
      const nextSecret = s || readSecret(cfg) || undefined;
      const nextRelay = r || readRelay(cfg) || undefined;
      const changed = nextSecret !== secret || nextRelay !== relayUrl;
      secret = nextSecret;
      relayUrl = nextRelay;
      if (changed) rebuildTransports();
      return { secretConfigured: !!secret, relayConfigured: !!relayUrl };
    });
  }
  refreshCredentials(); // 启动即解析一次
  // 凭证服务可能稍后挂载：短时重试几次，确保 GUI 保存的密钥能生效。
  if (!getCreds() && ctx.timer && typeof ctx.timer.timeout === 'function') {
    for (const delay of [300, 1000, 3000]) {
      disposers.push(ctx.timer.timeout(() => { refreshCredentials(); }, delay));
    }
  }

  // 启动即广播 hello（仅在有有效密钥时）。
  if (effectiveSecret()) {
    broadcast(makeEnvelope(effectiveSecret(), localNode.nodeId, cfg.group, 'hello', {
      nodeName: localNode.nodeName,
    }), '*');
  } else {
    log('warn', 'dsh-link: no shared secret; inbound messages will be rejected. Set DSH_LINK_SECRET on every device.');
  }

  function diagnostics() {
    const warnings = [];
    if (!secret) warnings.push('未配置共享密钥：请在插件配置页「集群密钥」中输入，入站消息当前会被拒绝。');
    if (cfg.allowInsecure === true) warnings.push('已开启 allowInsecure 开放模式：消息可被伪造，仅限可信隔离网络。');
    if (cfg.group === 'default' || !cfg.group) warnings.push('集群名为 default：建议改成不易撞名的唯一集群 ID，避免与其它集群互串。');
    if (cfg.mode === 'lan' && !parsePeers(cfg).length) warnings.push('lan 模式但未配置 peers：没有直连目标。');
    if ((cfg.mode === 'relay' || cfg.mode === 'both') && !relayUrl) warnings.push('relay/both 模式但未配置中继地址：请在插件配置页输入。');
    const insecureRelay = transports.find((t) => t.kind === 'relay' && t.insecure);
    if (insecureRelay) warnings.push('中继使用公网 http：建议改用 https 或内网中继。');
    if (profile.source === 'fallback-unverified') warnings.push('未能从宿主获取权威 profile 目录，已使用主目录兜底。');
    return {
      profileDir: profile.dir,
      profileSource: profile.source,
      dataDir,
      configSource: 'ui-persisted (同时作为重启基线；部署期字段 secretEnv/relayEnv 仅可由 patch 修改)',
      configFile: path.join(dataDir, 'config.json'),
      protocolVersion: VERSION,
      warnings,
    };
  }

  function status() {
    return {
      plugin: 'dsh-link',
      node: localNode,
      group: cfg.group,
      mode: cfg.mode,
      secretConfigured: !!secret,
      relayConfigured: !!relayUrl,
      allowInsecure: cfg.allowInsecure === true,
      peers: registry.listPeers(),
      tasks: tasks.list().length,
      sessions: sessions.list().length,
      transports: transports.map((t) => ({ kind: t.kind, targets: t.targets.length, insecure: !!t.insecure })),
      config: publicConfig(cfg, secret, relayUrl),
      endpoints: {
        inbox: PATH_INBOX, status: PATH_STATUS, config: PATH_CONFIG,
        overview: PATH_OVERVIEW, action: PATH_ACTION,
      },
      diagnostics: diagnostics(),
      timestamp: Date.now(),
    };
  }

  function overview() {
    const s = status();
    return {
      status: s,
      tasks: tasks.list(),
      sessions: sessions.list(),
      docs: collab.list(),
      audit: collab.auditLog().slice(-30),
      diagnostics: s.diagnostics,
    };
  }

  function required(args, key) {
    const v = args && args[key];
    if (typeof v !== 'string' || !v.trim()) throw new Error(`${key} 必填`);
    return v.trim();
  }

  /** 统一的动作分发：供 dsh_link 工具与 /dsh-link/action 端点复用。 */
  function handleAction(args) {
    switch (args && args.action) {
      case 'status': return status();
      case 'peers': return { peers: registry.listPeers() };
      case 'config_get': return publicConfig(cfg, secret, relayUrl);
      // 凭证通过 GUI 管理，值存入 DSH 安全凭证存储，不落入明文 config。
      case 'secret_set': {
        const value = typeof args.value === 'string' ? args.value.trim() : '';
        if (!value) throw new Error('密钥不能为空');
        const service = getCreds();
        if (!service || typeof service.set !== 'function') throw new Error('当前环境不支持凭证存储');
        return Promise.resolve(service.set(CRED_SECRET, value)).then(() => refreshCredentials()).then((r) => ({
          ok: true, secretConfigured: r.secretConfigured, source: 'credentials-store',
        }));
      }
      case 'secret_clear': {
        const service = getCreds();
        if (!service || typeof service.unset !== 'function') throw new Error('当前环境不支持凭证存储');
        return Promise.resolve(service.unset(CRED_SECRET)).then(() => refreshCredentials()).then((r) => ({
          ok: true, secretConfigured: r.secretConfigured,
        }));
      }
      case 'relay_set': {
        const value = typeof args.value === 'string' ? args.value.trim() : '';
        const service = getCreds();
        if (!service || typeof service.set !== 'function') throw new Error('当前环境不支持凭证存储');
        const p = value ? service.set(CRED_RELAY, value) : service.unset(CRED_RELAY);
        return Promise.resolve(p).then(() => refreshCredentials()).then((r) => ({
          ok: true, relayConfigured: r.relayConfigured,
        }));
      }
      case 'credentials_get': {
        // 只返回状态，绝不返回值。
        const service = getCreds();
        return Promise.all([
          service && typeof service.describe === 'function' ? service.describe(CRED_SECRET) : Promise.resolve(undefined),
          service && typeof service.describe === 'function' ? service.describe(CRED_RELAY) : Promise.resolve(undefined),
        ]).then(([sd, rd]) => {
          // 返回纯 JSON（不含 undefined），否则工具通道会拒绝序列化。
          const secretView = { configured: !!secret, source: (sd && sd.source) || (secret ? 'env' : 'none') };
          if (sd && typeof sd.masked === 'string') secretView.masked = sd.masked;
          const relayView = { configured: !!relayUrl, source: (rd && rd.source) || (relayUrl ? 'env' : 'none') };
          if (rd && typeof rd.masked === 'string') relayView.masked = rd.masked;
          return { secret: secretView, relay: relayView, storeAvailable: !!(service && typeof service.set === 'function') };
        });
      }
      case 'config_set': {
        if (!args.config || typeof args.config !== 'object') throw new Error('config_set 需要 config 对象');
        applyNetworkConfig(saveNetworkConfig(dataDir, args.config));
        return publicConfig(cfg, secret, relayUrl);
      }
      case 'overview': return overview();
      case 'send': {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text) throw new Error('send 需要 text');
        broadcast(makeEnvelope(effectiveSecret(), localNode.nodeId, cfg.group, 'chat', { text }), args.to || '*');
        return { sent: true, to: args.to || '*' };
      }
      case 'task_create': return tasks.create(args);
      case 'task_list': return { tasks: tasks.list(args) };
      case 'task_get': return tasks.get(required(args, 'taskId'));
      case 'task_claim': return tasks.claim(required(args, 'taskId'));
      case 'task_start': return tasks.start(required(args, 'taskId'));
      case 'task_complete': return tasks.complete(required(args, 'taskId'), { result: args.result || '', ok: args.ok !== false });
      case 'task_report': return tasks.report(required(args, 'taskId'), { result: args.result || '', ok: args.ok !== false });
      case 'session_list': return { sessions: sessions.list() };
      case 'session_save': return sessions.save(required(args, 'sessionId'), {
        context: args.context || '', owner: args.owner || localNode.nodeId, version: args.version,
      });
      case 'session_restore': {
        const s = sessions.restore(required(args, 'sessionId'));
        if (!s) throw new Error('session not found');
        return s;
      }
      case 'session_handoff': return sessions.handoff(required(args, 'sessionId'), required(args, 'to'));
      case 'collab_list': return { docs: collab.list() };
      case 'collab_update': return collab.update(required(args, 'workId'), {
        content: args.content || '', field: args.field || 'content', baseVersion: args.baseVersion,
      });
      case 'collab_progress': return collab.progress(required(args, 'workId'), {
        percent: typeof args.percent === 'number' ? args.percent : 0, note: args.note || '',
      });
      case 'collab_conflicts': return { conflicts: collab.conflicts(required(args, 'workId')) };
      case 'collab_audit': return { audit: collab.auditLog() };
      default: throw new Error(`未知 action：${args && args.action}`);
    }
  }

  // ---- 工具注册 ----
  if (ctx.tools) {
    disposers.push(ctx.tools.register({
      name: 'dsh_link',
      description: '跨设备 DSH 协作：与组内其它 DSH 节点通信、分配任务、保持会话、协同工作。用于查看组内节点、发送消息、创建/认领/完成共享任务、保存/迁移会话快照、同步工作项进度与查看冲突。只有当其它设备上也安装了 dsh-link 并配置同一 group 时才有意义。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: [
              'status', 'peers', 'send', 'config_get', 'config_set', 'overview',
              'secret_set', 'secret_clear', 'relay_set', 'credentials_get',
              'task_create', 'task_list', 'task_get', 'task_claim', 'task_start', 'task_complete', 'task_report',
              'session_list', 'session_save', 'session_restore', 'session_handoff',
              'collab_list', 'collab_update', 'collab_progress', 'collab_conflicts', 'collab_audit',
            ],
            description: '要执行的操作。',
          },
          to: { type: 'string', description: '目标节点 nodeId；组播用 *。' },
          text: { type: 'string', description: 'send 的消息正文。' },
          subject: { type: 'string', description: 'task_create 的标题。' },
          description: { type: 'string', description: 'task_create 的详细说明。' },
          target: { type: 'string', description: 'task_create 的分发目标；* 表示广播全组。' },
          payload: { type: 'object', description: 'task_create 携带的结构化负载。' },
          taskId: { type: 'string', description: '任务 ID。' },
          result: { type: 'string', description: 'task_complete/task_report 的结果文本。' },
          ok: { type: 'boolean', description: '结果是否成功（默认 true）。' },
          sessionId: { type: 'string', description: '会话快照 ID。' },
          context: { type: 'string', description: 'session_save 的会话上下文内容。' },
          owner: { type: 'string', description: 'session_save 的会话所有者节点。' },
          version: { type: 'integer', description: 'session_save 的期望版本（乐观并发）。' },
          workId: { type: 'string', description: '协同工作项 ID。' },
          content: { type: 'string', description: 'collab_update 写入的内容。' },
          field: { type: 'string', description: 'collab_update 的字段名（默认 content）。' },
          baseVersion: { type: 'integer', description: 'collab_update 的基线版本（检测冲突）。' },
          percent: { type: 'integer', description: 'collab_progress 的进度百分比（0-100）。' },
          note: { type: 'string', description: 'collab_progress 的进度说明。' },
          value: { type: 'string', description: 'secret_set/relay_set 的值（密钥/中继地址）。' },
          config: { type: 'object', description: 'config_set 的网络配置对象（nodeName/group/mode/peers/heartbeatMs/offlineTimeoutMs/taskTimeoutMs/allowRemote/allowInsecure）。密钥请改用 secret_set，存于安全凭证存储。' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      async execute(args) { return handleAction(args); },
    }));
  }

  log('info', `dsh-link ready: node=${localNode.nodeId} group=${cfg.group} mode=${cfg.mode} secret=${!!secret} dataDir=${dataDir}`);
  return { status, overview, receive, tasks, sessions, collab, registry };
}

module.exports = { name: 'dsh-link', inject: ['webServer', 'tools', 'timer', 'credentials'], apply };
