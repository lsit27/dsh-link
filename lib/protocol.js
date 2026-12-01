'use strict';

/**
 * 通信协议：统一信封（envelope）。
 *
 * 所有节点间消息都是 JSON：
 *   { v, type, from, to, group, ts, nonce, sig, body }
 * - v: 协议版本
 * - type: hello | hello:ack | heartbeat | chat | task:* | session:* | collab:*
 * - to: 目标 nodeId 或 '*'（组播）
 * - sig: HMAC 签名，覆盖「整个信封除 sig 外的规范化字段」
 *
 * 安全修复（重要）：旧版只对 body 签名，攻击者可篡改 from/group/type/to
 * 而不破坏签名，从而冒充任意节点、改变消息语义。现在签名覆盖全部头部，
 * 并校验时间戳漂移（防重放窗口）。协议版本升级为 2，与旧节点互不兼容——
 * 这是有意为之：旧版协议存在严重伪造漏洞，不应静默互通。
 */

const { sign, verify, nonce } = require('./crypto.js');

const VERSION = 2;
const MAX_SKEW_MS = 5 * 60 * 1000; // 允许最大时钟漂移

const TYPES = new Set([
  'hello', 'hello:ack', 'heartbeat', 'chat',
  'task:dispatch', 'task:claimed', 'task:result',
  'session:sync', 'session:handoff',
  'collab:update', 'collab:progress',
]);

/** 构造参与签名的规范化结构（字段固定顺序，避免键顺序歧义）。 */
function canonicalOf(env) {
  return JSON.stringify({
    v: env.v,
    type: env.type,
    from: env.from,
    to: env.to,
    group: env.group,
    ts: env.ts,
    nonce: env.nonce,
    body: env.body,
  });
}

function makeEnvelope(secret, from, group, type, body, to = '*') {
  const env = {
    v: VERSION,
    type,
    from,
    to,
    group,
    ts: Date.now(),
    nonce: nonce(),
    sig: undefined,
    body,
  };
  env.sig = sign(secret, canonicalOf(env));
  return env;
}

function verifyEnvelope(secret, env, localGroup) {
  if (!env || typeof env !== 'object') return { ok: false, reason: 'bad-envelope' };
  if (env.v !== VERSION) return { ok: false, reason: 'bad-version' };
  if (env.group !== localGroup) return { ok: false, reason: 'group-mismatch' };
  if (typeof env.type !== 'string' || !TYPES.has(env.type)) return { ok: false, reason: 'bad-type' };
  if (typeof env.from !== 'string' || !env.from) return { ok: false, reason: 'missing-from' };
  if (typeof env.to !== 'string' || !env.to) return { ok: false, reason: 'missing-to' };
  if (typeof env.nonce !== 'string' || !env.nonce || env.nonce.length > 128) {
    return { ok: false, reason: 'bad-nonce' };
  }
  // 防重放：拒绝过期或未来时间戳。
  if (!Number.isFinite(env.ts) || Math.abs(Date.now() - env.ts) > MAX_SKEW_MS) {
    return { ok: false, reason: 'stale-timestamp' };
  }
  const canonical = canonicalOf(env);
  if (!verify(secret, canonical, env.sig)) return { ok: false, reason: 'bad-signature' };
  return { ok: true, value: env };
}

module.exports = { VERSION, TYPES, MAX_SKEW_MS, makeEnvelope, verifyEnvelope };
