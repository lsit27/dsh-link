'use strict';

/**
 * 节点身份：每个节点一个稳定的 nodeId。
 *
 * nodeId 由本地随机生成并持久化，不读取内网地址（RFC1918）作为身份，
 * 避免把敏感地址写进日志或对外消息。持久化位置由调用方传入。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadOrCreate(dataDir, configuredName, group) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'identity.json');
  let id;
  let createdAt;
  let existing = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof parsed.nodeId === 'string' && parsed.nodeId.length > 0) {
      id = parsed.nodeId;
      existing = parsed;
      // 修复：复用已有身份时保留原始创建时间，不再每次加载重写。
      createdAt = Number.isFinite(parsed.createdAt) ? parsed.createdAt : Date.now();
    }
  } catch {
    /* 首次运行或文件损坏：重新生成 */
  }
  if (!id) {
    id = crypto.randomUUID();
    createdAt = Date.now();
  }
  const node = {
    nodeId: id,
    nodeName: typeof configuredName === 'string' && configuredName.trim()
      ? configuredName.trim()
      : (existing && existing.nodeName) || `dsh-${id.slice(0, 8)}`,
    group: typeof group === 'string' && group.trim() ? group.trim() : 'default',
    createdAt,
  };
  try {
    fs.writeFileSync(file, JSON.stringify(node, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* 持久化失败不影响本次运行 */
  }
  return node;
}

module.exports = { loadOrCreate };
