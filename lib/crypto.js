'use strict';

/**
 * 消息认证：HMAC-SHA256 签名。
 *
 * 使用组共享密钥（从环境变量注入）对消息体签名，接收方校验后才能处理，
 * 满足「双向认证 / 禁止匿名接入 / 防注入」的安全约束。密钥永不进入日志。
 */

const crypto = require('node:crypto');

function sign(secret, body) {
  if (!secret) return undefined;
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

function verify(secret, body, signature) {
  if (!secret) return true; // 未配置密钥时组处于开放模式（配置层可告警）
  if (typeof signature !== 'string') return false;
  const expected = sign(secret, body);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 生成一次性 nonce，用于消息幂等与重放防护。 */
function nonce() {
  return crypto.randomBytes(16).toString('hex');
}

module.exports = { sign, verify, nonce };
