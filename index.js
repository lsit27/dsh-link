'use strict';

/**
 * dsh-link —— 跨设备 DSH 互联协作插件（Host 端）
 *
 * 让不同设备上的 DSH 组成逻辑组（DSH Group），实现：
 *   1. 相互通信：验签的点对点 / 组播消息（chat）
 *   2. 分配任务：任务广播、认领、结果聚合（tasks）
 *   3. 保持会话：会话快照持久化、版本、恢复与受控迁移（session）
 *   4. 协同工作：工作项版本同步与冲突检测（collab）
 *
 * 安全：所有消息用环境变量注入的组共享密钥做 HMAC 签名；脱敏不落盘。
 * 传输：HTTP 直连（lan）与中继（relay）两种模式，业务层无感。
 */

const path = require('node:path');

const {
  readConfig, withStoredConfig, saveNetworkConfig, publicConfig,
  readSecret, readRelay, parsePeers,
} = require('./lib/config.js');
const { loadOrCreate } = require('./lib/identity.js');
const { createStore } = require('./lib/store.js');
const { makeEnvelope, verifyEnvelope } = require('./lib/protocol.js');
const { createHttpTransport, createRelayTransport } = require('./lib/transport.js');
const { createNodeRegistry } = require('./lib/node.js');
const { createTaskManager } = require('./lib/tasks.js');
const { createSessionManager } = require('./lib/session.js');
const { createCollabManager } = require('./lib/collab.js');

const PATH_INBOX = '/dsh-link/inbox';
const PATH_STATUS = '/dsh-link/status';
const PATH_CONFIG = '/dsh-link/config';

// 模块级 disposer 集合：HMR / 重装时旧的 apply 可能在中途抛错而未走到 ctx.effect
// 的清理回调，导致 webServer 路由残留。每次新 apply 先清一次，避免重复注册冲突。
let globalDisposers = [];
function runGlobalDisposers() {
  const list = globalDisposers;
  globalDisposers = [];
  for (const dispose of list) {
    try { dispose(); } catch { /* 容错 */ }
  }
}

function apply(ctx, rawConfig = {}) {
  runGlobalDisposers();
  const profileDir = process.env.DSH_PROFILE_DIR || process.cwd();
  // dataDir 先按默认/raw 解析（config.json 之后才会被读取）
  const bootstrap = readConfig(rawConfig);
  const dataDir = path.resolve(profileDir, bootstrap.dataDir);
  // 合并 UI 保存的网络配置 + loader/patch 显式配置
  let cfg = withStoredConfig(rawConfig, dataDir);
  let secret = readSecret(cfg);
  let relayUrl = readRelay(cfg);
  const localNode = loadOrCreate(dataDir, cfg.nodeName, cfg.group);
  const store = createStore(dataDir);

  const log = (level, msg) => {
    const logger = ctx.logger;
    try {
      if (logger && typeof logger[level] === 'function') logger[level](msg);
    } catch { /* 日志失败不影响运行 */ }
  };

  // ---- 传输层：按模式选择，业务层通过 broadcast 统一发送 ----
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
      t.send(env).catch((err) => log('warn', `dsh-link send failed (${t.kind}): ${err && err.message || err}`));
    }
  }

  // ---- 节点注册与分发 ----
  const registry = createNodeRegistry(localNode, cfg);

  // ---- 业务管理器 ----
  const tasks = createTaskManager({ store, secret, localNode, group: cfg.group, broadcast, cfg });
  const sessions = createSessionManager({ store, secret, localNode, group: cfg.group, broadcast });
  const collab = createCollabManager({ store, secret, localNode, group: cfg.group, broadcast });

  // ---- 消息收件：验签 -> 分发 ----
  function receive(envelope) {
    const verified = verifyEnvelope(secret, envelope, cfg.group);
    if (!verified.ok) {
      log('warn', `dsh-link rejected envelope: ${verified.reason}`);
      return { ok: false, reason: verified.reason };
    }
    const env = verified.value;
    if (env.to !== '*' && env.to !== localNode.nodeId) {
      return { ok: true, forwarded: false }; // 非本节点组播，忽略
    }
    const result = registry.dispatch(env, { localNode });
    return { ok: true, ...result };
  }

  registry.on('hello', (env) => {
    // 对方打招呼，回一次 hello 让彼此上线
    broadcast(makeEnvelope(secret, localNode.nodeId, cfg.group, 'hello:ack', {
      nodeName: localNode.nodeName,
    }), env.from);
  });
  registry.on('hello:ack', () => { /* touchPeer 已处理 */ });
  registry.on('heartbeat', () => { /* touchPeer 已处理 */ });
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

  // ---- HTTP 收件端点（通过 webServer 注册） ----
  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 1 << 20) { reject(new Error('body too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (err) { reject(err); }
      });
      req.on('error', reject);
    });
  }

  function json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }

  // 与全局共享同一份列表：ctx.effect 卸载与下次 apply 的清理都作用于它。
  const disposers = globalDisposers;

  if (ctx.webServer) {
    // 防御性清理：早期版本曾因 apply 在建立 ctx.effect 清理钩子之前抛错，
    // 使 register 返回的 disposer 丢失，路由残留在持久的 webServer 路由表中。
    // 新实例无法 dispose 那份旧闭包，这里按路径移除残留项后再注册。
    for (const table of ['exact', 'prefixes']) {
      const map = ctx.webServer[table];
      if (map instanceof Map) {
        map.delete(PATH_INBOX);
        map.delete(PATH_STATUS);
      }
    }
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: PATH_INBOX,
      async handler(req, res) {
        try {
          const envelope = await readBody(req);
          const result = receive(envelope);
          json(res, result.ok ? 200 : 401, result);
        } catch (err) {
          json(res, 400, { ok: false, reason: 'bad-request', error: String(err && err.message || err) });
        }
      },
    }));

    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: PATH_STATUS,
      handler(req, res) {
        json(res, 200, status());
      },
    }));

    // 网络配置：GET 读取、POST 保存（UI 配置页使用）。密钥值永不经过此路由。
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path: PATH_CONFIG,
      async handler(req, res) {
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            json(res, 200, { ok: true, config: publicConfig(cfg, secret, relayUrl) });
            return;
          }
          if (req.method === 'POST') {
            const patch = await readBody(req);
            const next = saveNetworkConfig(dataDir, patch);
            applyNetworkConfig(next);
            json(res, 200, { ok: true, config: publicConfig(cfg, secret, relayUrl) });
            return;
          }
          res.writeHead(405, { Allow: 'GET, HEAD, POST' });
          res.end();
        } catch (err) {
          json(res, 400, { ok: false, reason: 'bad-config', error: String(err && err.message || err) });
        }
      },
    }));
  }

  /** 应用新配置：重建传输与心跳，使网络设置即时生效。 */
  function applyNetworkConfig(next) {
    cfg = next;
    secret = readSecret(cfg);
    relayUrl = readRelay(cfg);
    localNode.nodeName = cfg.nodeName || localNode.nodeName;
    rebuildTransports();
    startHeartbeat();
    log('info', `dsh-link config updated: mode=${cfg.mode} group=${cfg.group} peers=${cfg.peers || '(none)'}`);
  }

  // ---- 心跳与超时扫描（heartbeatMs 可经 UI 热更新） ----
  let heartbeatDisposer = null;
  function startHeartbeat() {
    if (heartbeatDisposer) { heartbeatDisposer(); heartbeatDisposer = null; }
    if (ctx.timer && typeof ctx.timer.interval === 'function') {
      heartbeatDisposer = ctx.timer.interval(() => {
        broadcast(makeEnvelope(secret, localNode.nodeId, cfg.group, 'heartbeat', {
          nodeName: localNode.nodeName,
        }), '*');
        registry.sweep();
        tasks.sweepTimeouts();
      }, cfg.heartbeatMs);
    }
  }
  startHeartbeat();

  // 启动即广播 hello
  broadcast(makeEnvelope(secret, localNode.nodeId, cfg.group, 'hello', {
    nodeName: localNode.nodeName,
  }), '*');

  // ---- 状态快照 ----
  function status() {
    return {
      plugin: 'dsh-link',
      node: localNode,
      group: cfg.group,
      mode: cfg.mode,
      secretConfigured: !!secret,
      relayConfigured: !!relayUrl,
      peers: registry.listPeers(),
      tasks: tasks.list().length,
      sessions: sessions.list().length,
      transports: transports.map((t) => ({ kind: t.kind, targets: t.targets.length })),
      config: publicConfig(cfg, secret, relayUrl),
      endpoints: ctx.webServer
        ? { inbox: PATH_INBOX, status: PATH_STATUS, config: PATH_CONFIG }
        : [],
      timestamp: Date.now(),
    };
  }

  // ---- 工具注册：给模型用的统一入口 ----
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
              'status', 'peers', 'send', 'config_get', 'config_set',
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
          config: { type: 'object', description: 'config_set 的网络配置对象（nodeName/group/mode/peers/port/heartbeatMs/offlineTimeoutMs/taskTimeoutMs/allowRemote/secretEnv/relayEnv）。不含密钥值。' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      async execute(args) {
        switch (args.action) {
          case 'status': return status();
          case 'peers': return { peers: registry.listPeers() };
          case 'config_get': return publicConfig(cfg, secret, relayUrl);
          case 'config_set': {
            if (!args.config || typeof args.config !== 'object') throw new Error('config_set 需要 config 对象');
            const next = saveNetworkConfig(dataDir, args.config);
            applyNetworkConfig(next);
            return publicConfig(cfg, secret, relayUrl);
          }
          case 'send': {
            const text = typeof args.text === 'string' ? args.text.trim() : '';
            if (!text) throw new Error('send 需要 text');
            broadcast(makeEnvelope(secret, localNode.nodeId, cfg.group, 'chat', { text }), args.to || '*');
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
          default: throw new Error(`未知 action：${args.action}`);
        }
      },
    }));
  }

  function required(args, key) {
    const v = args[key];
    if (typeof v !== 'string' || !v.trim()) throw new Error(`${key} 必填`);
    return v.trim();
  }

  // ---- 卸载清理 ----
  ctx.effect(() => () => {
    runGlobalDisposers();
  });

  log('info', `dsh-link ready: node=${localNode.nodeId} group=${cfg.group} mode=${cfg.mode} secret=${!!secret}`);
  return { status, receive, tasks, sessions, collab, registry };
}

module.exports = { name: 'dsh-link', inject: ['webServer', 'tools', 'timer'], apply };
