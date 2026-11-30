'use strict';

/**
 * 会话保持：跨节点的会话快照持久化、版本、恢复与受控迁移。
 *
 * - save：把当前会话上下文快照存到本地（带 version）；
 * - handoff：把会话所有权迁移到目标节点（广播 session:handoff）；
 * - pull：从快照恢复上下文；
 * - 冲突：按 version + updatedAt 比较，较大者胜出（LWW），并记录审计。
 */

const { makeEnvelope } = require('./protocol.js');

function createSessionManager({ store, secret, localNode, group, broadcast }) {
  let sessions = store.read('sessions', {});

  function persist() {
    store.write('sessions', sessions);
  }

  function get(id) {
    return sessions[id] ? { ...sessions[id] } : undefined;
  }

  function list() {
    return Object.values(sessions).map((s) => ({ ...s }));
  }

  /** 保存/更新快照；版本号递增，LWW 冲突解决。 */
  function save(id, { context = '', owner = localNode.nodeId, meta = {}, version } = {}) {
    const prev = sessions[id];
    const incomingVersion = Number.isInteger(version) ? version : (prev ? prev.version + 1 : 1);
    if (prev && incomingVersion < prev.version) {
      return { ...prev, conflict: 'stale-rejected' };
    }
    const snapshot = {
      id,
      context,
      owner,
      meta,
      version: incomingVersion,
      updatedAt: Date.now(),
      updatedBy: localNode.nodeId,
      history: [...(prev && Array.isArray(prev.history) ? prev.history : []), {
        by: localNode.nodeId, version: incomingVersion, at: Date.now(),
      }].slice(-50),
    };
    sessions[id] = snapshot;
    persist();
    return { ...snapshot };
  }

  /** 恢复快照（供本节点或远端拉取）。 */
  function restore(id) {
    const s = sessions[id];
    if (!s) return undefined;
    return { ...s };
  }

  /** 迁移会话所有权到目标节点。 */
  function handoff(id, to) {
    const s = sessions[id];
    if (!s) throw new Error(`session ${id} not found`);
    const updated = save(id, { context: s.context, owner: to, meta: s.meta });
    const env = makeEnvelope(secret, localNode.nodeId, group, 'session:handoff', {
      session: updated, to,
    });
    broadcast(env, to);
    return updated;
  }

  /** 处理远端快照同步（LWW）。 */
  function onSync(envelope) {
    const incoming = envelope.body && envelope.body.session;
    if (!incoming || !incoming.id) return;
    const prev = sessions[incoming.id];
    if (prev && prev.version > (incoming.version || 1)) return; // 本地更新，忽略
    sessions[incoming.id] = {
      ...incoming,
      updatedBy: envelope.from,
      history: [...(incoming.history || []), {
        by: envelope.from, version: incoming.version || 1, at: Date.now(),
      }].slice(-50),
    };
    persist();
  }

  function onHandoff(envelope) {
    const incoming = envelope.body && envelope.body.session;
    if (!incoming || !incoming.id) return;
    onSync(envelope);
  }

  return { save, restore, list, get, handoff, onSync, onHandoff };
}

module.exports = { createSessionManager };
