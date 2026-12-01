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
  // 安全修复：fail-closed。未配置共享密钥时拒绝所有入站消息，
  // 避免任何人伪造 group/type/from 注入 task/session/collab 业务数据。
  // 单机自检可用导出函数显式指定 secret；生产必须注入 DSH_LINK_SECRET。
  if (!secret) return false;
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
