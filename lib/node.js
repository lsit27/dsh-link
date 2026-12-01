'use strict';

/**
 * 节点注册表与消息分发器。
 *
 * - 维护组内已知节点（peer）及其心跳状态；
 * - 收到信封后按 type 分发给已注册处理器；
 * - 去重（按 from+nonce）实现幂等，防止重放。
 */

function createNodeRegistry(localNode, cfg) {
  const peers = new Map(); // nodeId -> { nodeId, nodeName, group, lastSeen, status }
  const handlers = new Map(); // type -> (envelope, ctx) => void
  const seen = new Map(); // from+nonce -> ts（有界）
  const SEEN_TTL = 10 * 60 * 1000;
  // 支持 getter：热更新配置后离线超时立即生效，无需重建注册表。
  const getCfg = typeof cfg === 'function' ? cfg : () => cfg || {};

  function touchPeer(envelope) {
    if (!envelope || !envelope.from || envelope.from === localNode.nodeId) return;
    const now = Date.now();
    const prev = peers.get(envelope.from) || {};
    peers.set(envelope.from, {
      nodeId: envelope.from,
      nodeName: (envelope.body && envelope.body.nodeName) || prev.nodeName || envelope.from,
      group: envelope.group,
      lastSeen: now,
      status: 'online',
    });
  }

  function isDuplicate(envelope) {
    const key = `${envelope.from}:${envelope.nonce}`;
    const now = Date.now();
    for (const [k, ts] of seen) {
      if (now - ts > SEEN_TTL) seen.delete(k);
    }
    if (seen.has(key)) return true;
    seen.set(key, now);
    return false;
  }

  function on(type, handler) {
    handlers.set(type, handler);
    return () => handlers.delete(type);
  }

  function dispatch(envelope, meta = {}) {
    touchPeer(envelope);
    if (isDuplicate(envelope)) return { handled: false, reason: 'duplicate' };
    const handler = handlers.get(envelope.type);
    if (!handler) return { handled: false, reason: 'no-handler' };
    try {
      handler(envelope, meta);
      return { handled: true };
    } catch (err) {
      return { handled: false, reason: 'handler-error', error: String(err && err.message || err) };
    }
  }

  function sweep() {
    const now = Date.now();
    const offlineTimeout = getCfg().offlineTimeoutMs || 45000;
    for (const [id, peer] of peers) {
      if (now - peer.lastSeen > offlineTimeout) {
        peer.status = 'offline';
      }
    }
    // 顺带清理过期的去重记录，避免长期无消息时内存增长。
    for (const [k, ts] of seen) {
      if (now - ts > SEEN_TTL) seen.delete(k);
    }
  }

  function listPeers() {
    sweep();
    return Array.from(peers.values()).map((p) => ({ ...p }));
  }

  return {
    on,
    dispatch,
    listPeers,
    sweep,
    clearPeers: () => peers.clear(), // 配置变更（group 改变）后清理旧节点
    peers,
    localNode,
  };
}

module.exports = { createNodeRegistry };
