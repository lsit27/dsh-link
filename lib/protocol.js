'use strict';

/**
 * 通信协议：统一信封（envelope）。
 *
 * 所有节点间消息都是 JSON：
 *   { v, type, from, to, group, ts, nonce, sig, body }
 * - v: 协议版本
 * - type: hello | heartbeat | chat | task | session | collab | ack
 * - to: 目标 nodeId 或 '*'（组播）
 * - sig: HMAC 签名（对 body 的规范化 JSON 计算）
 *
 * 传输层（HTTP / 中继）只负责送达，业务逻辑只处理已验签的信封。
 */

const { sign, verify, nonce } = require('./crypto.js');

const VERSION = 1;

function makeEnvelope(secret, from, group, type, body, to = '*') {
  const canonical = JSON.stringify(body);
  return {
    v: VERSION,
    type,
    from,
    to,
    group,
    ts: Date.now(),
    nonce: nonce(),
    sig: sign(secret, canonical),
    body,
  };
}

function verifyEnvelope(secret, env, localGroup) {
  if (!env || typeof env !== 'object') return { ok: false, reason: 'bad-envelope' };
  if (env.v !== VERSION) return { ok: false, reason: 'bad-version' };
  if (env.group !== localGroup) return { ok: false, reason: 'group-mismatch' };
  if (typeof env.type !== 'string' || typeof env.from !== 'string') {
    return { ok: false, reason: 'missing-fields' };
  }
  const canonical = JSON.stringify(env.body);
  if (!verify(secret, canonical, env.sig)) return { ok: false, reason: 'bad-signature' };
  return { ok: true, value: env };
}

module.exports = { VERSION, makeEnvelope, verifyEnvelope };
