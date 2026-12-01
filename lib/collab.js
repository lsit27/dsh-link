'use strict';

/**
 * 协同工作：围绕工作项的进度同步与冲突处理。
 *
 * - 每个工作项维护一组带版本的对象；并发更新用「版本号 + 内容哈希」检测冲突；
 * - 冲突时保留双方版本并记录审计日志，由调用方择一或合并（可判定、可审计）；
 * - 进度通过 collab:progress 消息在组内同步。
 */

const crypto = require('node:crypto');
const { makeEnvelope } = require('./protocol.js');

function hash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

const AUDIT_LIMIT = 500;

function createCollabManager({ store, secret, localNode, group, broadcast }) {
  let docs = store.read('collab', {});
  let audit = store.read('collab-audit', []);
  const getSecret = typeof secret === 'function' ? secret : () => secret;
  const getGroup = typeof group === 'function' ? group : () => group;

  function persist() {
    // 审计日志有上限，避免无限增长导致每次全量写盘变慢。
    if (audit.length > AUDIT_LIMIT) audit = audit.slice(-AUDIT_LIMIT);
    store.write('collab', docs);
    store.write('collab-audit', audit);
  }

  function get(id) {
    return docs[id] ? { ...docs[id] } : undefined;
  }

  function list() {
    return Object.values(docs).map((d) => ({ ...d }));
  }

  /** 本地更新；若 baseVersion 与当前不符则记为冲突（保留双方）。 */
  function update(id, { content, baseVersion, field = 'content' } = {}) {
    const prev = docs[id] || { id, fields: {}, version: 0, conflicts: [] };
    if (Number.isInteger(baseVersion) && baseVersion !== prev.version) {
      const conflict = {
        id,
        field,
        baseVersion,
        currentVersion: prev.version,
        local: content,
        remote: prev.fields[field],
        at: Date.now(),
        by: envelopeFrom(),
      };
      prev.conflicts.push(conflict);
      audit.push({ type: 'conflict', ...conflict });
      persist();
      return { ...prev, conflict };
    }
    prev.fields[field] = content;
    prev.version = (prev.version || 0) + 1;
    prev.updatedAt = Date.now();
    prev.updatedBy = localNode.nodeId;
    docs[id] = prev;
    audit.push({ type: 'update', id, field, version: prev.version, hash: hash(content), by: localNode.nodeId, at: Date.now() });
    persist();
    broadcast(makeEnvelope(getSecret(), localNode.nodeId, getGroup(), 'collab:update', { doc: prev }));
    return { ...prev };
  }

  function envelopeFrom() {
    return localNode.nodeId;
  }

  /** 进度同步。 */
  function progress(workId, { percent = 0, note = '' } = {}) {
    const key = `progress:${workId}`;
    const prev = docs[key] || { id: key, percent: 0, notes: [], version: 0 };
    prev.percent = Math.max(0, Math.min(100, percent));
    if (note) prev.notes.push({ note, by: localNode.nodeId, at: Date.now() });
    prev.version = (prev.version || 0) + 1;
    prev.updatedAt = Date.now();
    docs[key] = prev;
    persist();
    broadcast(makeEnvelope(getSecret(), localNode.nodeId, getGroup(), 'collab:progress', { workId, progress: prev }));
    return { ...prev };
  }

  function onRemoteUpdate(envelope) {
    const incoming = envelope.body && envelope.body.doc;
    if (!incoming || !incoming.id) return;
    const prev = docs[incoming.id];
    const iv = incoming.version || 0;
    const pv = prev ? (prev.version || 0) : 0;
    if (prev && pv > iv) return; // 本地版本更新，忽略
    if (prev && pv === iv) {
      // 版本相等：用内容哈希做确定性比较，不同内容记为冲突并保留双方，避免静默覆盖。
      const localHash = hash(prev.fields);
      const remoteHash = hash(incoming.fields);
      if (localHash !== remoteHash) {
        const conflict = {
          id: incoming.id, field: 'content', baseVersion: pv, currentVersion: pv,
          local: prev.fields, remote: incoming.fields, at: Date.now(), by: envelope.from,
          kind: 'concurrent-equal-version',
        };
        prev.conflicts = [...(Array.isArray(prev.conflicts) ? prev.conflicts : []), conflict].slice(-50);
        audit.push({ type: 'conflict', ...conflict });
        persist();
        return;
      }
      return; // 内容相同，幂等忽略
    }
    docs[incoming.id] = { ...incoming, updatedBy: envelope.from };
    audit.push({ type: 'remote-update', id: incoming.id, version: iv, from: envelope.from, at: Date.now() });
    persist();
  }

  function onRemoteProgress(envelope) {
    const { workId, progress: p } = envelope.body || {};
    if (!workId || !p) return;
    const key = `progress:${workId}`;
    const prev = docs[key];
    if (prev && (prev.version || 0) > (p.version || 0)) return;
    docs[key] = { ...p, updatedBy: envelope.from };
    persist();
  }

  function conflicts(id) {
    const d = docs[id];
    return d && Array.isArray(d.conflicts) ? [...d.conflicts] : [];
  }

  return { get, list, update, progress, conflicts, onRemoteUpdate, onRemoteProgress, auditLog: () => [...audit], AUDIT_LIMIT };
}

module.exports = { createCollabManager };
