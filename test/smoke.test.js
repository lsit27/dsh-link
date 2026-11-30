'use strict';

/**
 * dsh-link 冒烟测试：验证配置解析、身份、签名、协议验签、任务状态机、
 * 会话 LWW、协同冲突检测。不依赖 DSH 运行时。
 */

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const { readConfig, parsePeers } = require('../lib/config.js');
const { loadOrCreate } = require('../lib/identity.js');
const { sign, verify, nonce } = require('../lib/crypto.js');
const { makeEnvelope, verifyEnvelope } = require('../lib/protocol.js');
const { createStore } = require('../lib/store.js');
const { createNodeRegistry } = require('../lib/node.js');
const { createTaskManager } = require('../lib/tasks.js');
const { createSessionManager } = require('../lib/session.js');
const { createCollabManager } = require('../lib/collab.js');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-link-'));
}

const SECRET = 'test-secret-do-not-use-in-prod';
const node = { nodeId: 'node-a', nodeName: 'A', group: 'g1' };

// --- config ---
const cfg = readConfig({ mode: 'lan', peers: 'host1:1111,host2:2222,bad' });
assert.equal(parsePeers(cfg).length, 2);

// --- identity ---
const dir = tmpdir();
const id1 = loadOrCreate(dir, '', 'g1');
const id2 = loadOrCreate(dir, '', 'g1');
assert.equal(id1.nodeId, id2.nodeId, 'nodeId should be stable across reload');

// --- crypto ---
const body = JSON.stringify({ text: 'hello' });
const sig = sign(SECRET, body);
assert.equal(verify(SECRET, body, sig), true);
assert.equal(verify(SECRET, body, 'deadbeef'), false);
assert.notEqual(nonce(), nonce());

// --- protocol ---
const env = makeEnvelope(SECRET, 'node-a', 'g1', 'chat', { text: 'hello' }, '*');
assert.equal(verifyEnvelope(SECRET, env, 'g1').ok, true);
assert.equal(verifyEnvelope(SECRET, env, 'g2').ok, false, 'group mismatch rejected');
assert.equal(verifyEnvelope('wrong-secret', env, 'g1').ok, false, 'bad signature rejected');

// --- node registry / dedup ---
const registry = createNodeRegistry(node, { ...cfg, offlineTimeoutMs: 1000 });
let got = 0;
registry.on('chat', () => { got += 1; });
const peerEnv = makeEnvelope(SECRET, 'node-b', 'g1', 'chat', { text: 'from peer' }, '*');
registry.dispatch(peerEnv);
registry.dispatch(peerEnv); // duplicate
assert.equal(got, 1, 'duplicate envelope should be ignored');
assert.equal(registry.listPeers().length, 1, 'peer should be registered');

// --- tasks ---
const store = createStore(tmpdir());
let broadcastCount = 0;
const broadcast = () => { broadcastCount += 1; };
const tasks = createTaskManager({ store, secret: SECRET, localNode: node, group: 'g1', broadcast, cfg: { ...cfg, taskTimeoutMs: 999999 } });
const t = tasks.create({ subject: 'do work', target: '*' });
assert.equal(t.status, 'assigned');
assert.ok(broadcastCount > 0, 'dispatch should broadcast');
const claimed = tasks.claim(t.id, 'node-b');
assert.equal(claimed.status, 'claimed');
assert.equal(claimed.owner, 'node-b');
assert.throws(() => tasks.claim(t.id), /cannot claim/, 'double claim should fail');

// --- session LWW ---
const sessions = createSessionManager({ store, secret: SECRET, localNode: node, group: 'g1', broadcast });
const s1 = sessions.save('s1', { context: 'v1' });
const s2 = sessions.save('s1', { context: 'v2', version: s1.version + 1 });
assert.equal(s2.version, s1.version + 1);
const stale = sessions.save('s1', { context: 'stale', version: s1.version - 5 });
assert.equal(stale.conflict, 'stale-rejected', 'stale version should be rejected');

// --- collab conflict ---
const collab = createCollabManager({ store, secret: SECRET, localNode: node, group: 'g1', broadcast });
const d1 = collab.update('w1', { content: 'base' });
assert.equal(d1.version, 1);
const d2 = collab.update('w1', { content: 'mine', baseVersion: 0 });
assert.ok(d2.conflict, 'version mismatch should produce conflict');
assert.equal(collab.conflicts('w1').length, 1);
assert.ok(collab.auditLog().length >= 2);

console.log('dsh-link smoke tests: OK');
