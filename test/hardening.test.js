'use strict';

/**
 * 安全加固回归测试：覆盖本次多重角色审查发现并修复的问题。
 * 1. 全信封 HMAC 签名：篡改 header 必须验签失败
 * 2. 时间戳漂移防重放
 * 3. 无密钥 fail-closed
 * 4. type 白名单
 * 5. peers URL 注入防护
 * 6. identity.createdAt 稳定性
 * 7. session LWW 按 (version, updatedAt) 元组
 * 8. collab 同版本冲突检测
 * 9. 广播任务超时收敛
 */

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const { sign, verify } = require('../lib/crypto.js');
const { VERSION, makeEnvelope, verifyEnvelope, TYPES } = require('../lib/protocol.js');
const { readConfig, parsePeers } = require('../lib/config.js');
const { loadOrCreate } = require('../lib/identity.js');
const { createStore } = require('../lib/store.js');
const { createSessionManager } = require('../lib/session.js');
const { createCollabManager } = require('../lib/collab.js');
const { createTaskManager } = require('../lib/tasks.js');
const { safeTarget, isPrivateHost } = require('../lib/transport.js');

const SECRET = 'regression-test-secret';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-link-hard-'));
const node = { nodeId: 'node-a', nodeName: 'A', group: 'g1' };
const noop = () => {};

// --- 1. 全信封签名 ---
assert.equal(VERSION, 2, '协议版本应为 2');
const env = makeEnvelope(SECRET, 'node-a', 'g1', 'chat', { text: 'hello' }, '*');
assert.equal(verifyEnvelope(SECRET, env, 'g1').ok, true, '合法信封应验签通过');
// 篡改 from（冒充节点）
const forgedFrom = { ...env, from: 'node-b' };
assert.equal(verifyEnvelope(SECRET, forgedFrom, 'g1').reason, 'bad-signature', '篡改 from 必须失败');
// 篡改 group
assert.equal(verifyEnvelope(SECRET, { ...env, group: 'g2' }, 'g2').reason, 'bad-signature', '篡改 group 必须失败');
// 篡改 to
assert.equal(verifyEnvelope(SECRET, { ...env, to: 'node-b' }, 'g1').reason, 'bad-signature', '篡改 to 必须失败');
// 篡改 type
assert.equal(verifyEnvelope(SECRET, { ...env, type: 'task:dispatch' }, 'g1').reason, 'bad-signature', '篡改 type 必须失败');
// 篡改 nonce（绕过去重）
assert.equal(verifyEnvelope(SECRET, { ...env, nonce: 'deadbeef' }, 'g1').reason, 'bad-signature', '篡改 nonce 必须失败');
// 篡改 body
assert.equal(verifyEnvelope(SECRET, { ...env, body: { text: 'evil' } }, 'g1').reason, 'bad-signature', '篡改 body 必须失败');

// --- 2. 时间戳漂移防重放 ---
const staleSig = makeEnvelope(SECRET, 'node-a', 'g1', 'chat', { text: 'old' });
const stale = { ...staleSig, ts: staleSig.ts - 10 * 60 * 1000 };
assert.equal(verifyEnvelope(SECRET, stale, 'g1').reason, 'stale-timestamp', '过期时间戳必须拒绝');
const future = { ...staleSig, ts: staleSig.ts + 10 * 60 * 1000 };
assert.equal(verifyEnvelope(SECRET, future, 'g1').reason, 'stale-timestamp', '未来时间戳必须拒绝');

// --- 3. 无密钥 fail-closed ---
assert.equal(verify(undefined, 'body', undefined), false, '无密钥时验签必须失败');
assert.equal(verify(undefined, 'body', 'anything'), false, '无密钥时任何签名都必须失败');

// --- 4. type 白名单覆盖全部实际类型 ---
for (const t of ['hello', 'hello:ack', 'heartbeat', 'chat', 'task:dispatch', 'task:claimed', 'task:result', 'session:sync', 'session:handoff', 'collab:update', 'collab:progress']) {
  assert.ok(TYPES.has(t), `白名单必须包含 ${t}`);
}
const unknownType = makeEnvelope(SECRET, 'node-a', 'g1', 'evil:type', {});
assert.equal(verifyEnvelope(SECRET, unknownType, 'g1').reason, 'bad-type', '未知 type 必须拒绝');

// --- 5. peers URL 注入防护 ---
const malicious = readConfig({ peers: 'user@evil.com:3080,good.example:1234,::1:99,host:80/path' });
assert.equal(parsePeers(malicious).length, 1, '恶意 host 必须被过滤，仅保留合法项');
assert.equal(parsePeers(readConfig({ peers: '[::1]:3080' })).length, 1, 'IPv6 必须支持');
assert.throws(() => safeTarget('evil.com@attacker.net', 80), /unsafe-hostname/, 'safeTarget 必须拒绝 userinfo 注入');
assert.ok(safeTarget('good.example', 1234).includes('good.example:1234'));
assert.equal(isPrivateHost('192.168.1.1'), true);
assert.equal(isPrivateHost('10.0.0.1'), true);
assert.equal(isPrivateHost('8.8.8.8'), false);

// --- 6. identity.createdAt 稳定 ---
const idir = tmp();
const id1 = loadOrCreate(idir, 'A', 'g1');
const t0 = id1.createdAt;
const id2 = loadOrCreate(idir, 'renamed', 'g1');
assert.equal(id2.nodeId, id1.nodeId);
assert.equal(id2.createdAt, t0, 'createdAt 不应在重新加载时改变');

// --- 7. session LWW 元组比较 ---
const sessions = createSessionManager({ store: createStore(tmp()), secret: SECRET, localNode: node, group: 'g1', broadcast: noop });
const s1 = sessions.save('s1', { context: 'v1', version: 5 });
// 远端 version 相同但 updatedAt 更新 → 应覆盖
const newerEnvelope = makeEnvelope(SECRET, 'node-b', 'g1', 'session:sync', {
  session: { id: 's1', context: 'v2-newer', version: 5, updatedAt: s1.updatedAt + 1000, updatedBy: 'node-b' },
});
sessions.onSync(newerEnvelope);
assert.equal(sessions.restore('s1').context, 'v2-newer', '同版本较新时间戳应胜出');
// 远端 version 更低 → 忽略
const olderEnvelope = makeEnvelope(SECRET, 'node-b', 'g1', 'session:sync', {
  session: { id: 's1', context: 'stale', version: 4, updatedAt: Date.now() + 99999 },
});
sessions.onSync(olderEnvelope);
assert.equal(sessions.restore('s1').context, 'v2-newer', '低版本即使时间戳更大也应忽略');

// --- 8. collab 同版本冲突检测 ---
const collab = createCollabManager({ store: createStore(tmp()), secret: SECRET, localNode: node, group: 'g1', broadcast: noop });
collab.update('w1', { content: 'base' });
const remoteUpdate = makeEnvelope(SECRET, 'node-b', 'g1', 'collab:update', {
  doc: { id: 'w1', fields: { content: 'remote' }, version: 1, updatedAt: Date.now() },
});
collab.onRemoteUpdate(remoteUpdate);
assert.ok(collab.conflicts('w1').length >= 1, '同版本不同内容应记录冲突');
assert.equal(collab.get('w1').fields.content, 'base', '冲突时不应静默覆盖本地内容');

// --- 9. 广播任务超时收敛 ---
const tasks = createTaskManager({
  store: createStore(tmp()), secret: SECRET, localNode: node, group: 'g1', broadcast: noop,
  cfg: { taskTimeoutMs: 50 },
});
const bt = tasks.create({ subject: 'broadcast', target: '*' });
assert.ok(bt.deadline, '广播任务应有 deadline');
const wait = Date.now() + 80;
while (Date.now() < wait) { /* busy wait 短时 */ }
tasks.sweepTimeouts();
assert.equal(tasks.get(bt.id).status, 'timeout', '广播任务应能超时收敛');

console.log('dsh-link hardening tests: OK');
