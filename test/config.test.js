'use strict';

/** config 读写、持久化与热更新冒烟测试。 */

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const {
  readConfig, withStoredConfig, saveNetworkConfig, publicConfig, parsePeers,
} = require('../lib/config.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-link-cfg-'));

// 默认
const d = readConfig({});
assert.equal(d.mode, 'lan');
assert.equal(d.group, 'default');

// 保存网络配置（仅白名单字段）
const saved = saveNetworkConfig(dir, {
  mode: 'both', group: 'team1', peers: 'h1:1111,h2:2222', port: 8124,
  heartbeatMs: 5000, secret: 'MUST-NOT-PERSIST', evil: 'drop-me',
});
assert.equal(saved.mode, 'both');
assert.equal(saved.group, 'team1');
assert.equal(saved.port, 0, 'port 是展示字段，归一为 0（监听端口由宿主决定）');
assert.equal(parsePeers(saved).length, 2);

// 落盘内容不含敏感/非白名单字段
const raw = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
assert.ok(!('secret' in raw), 'secret must not be persisted');
assert.ok(!('evil' in raw), 'unknown field must be dropped');

// 重新加载（UI 存储生效）
const reloaded = withStoredConfig({}, dir);
assert.equal(reloaded.group, 'team1');
assert.equal(reloaded.mode, 'both');
assert.equal(reloaded.heartbeatMs, 5000);

// UI 持久化配置优先于 patch/raw（修复重启后配置回退 bug）
const overridden = withStoredConfig({ group: 'from-patch', mode: 'lan' }, dir);
assert.equal(overridden.group, 'team1', 'UI 存储的 group 应高于 patch');
assert.equal(overridden.mode, 'both', 'UI 存储的 mode 应高于 patch');

// secretEnv/relayEnv 不可由 UI 写入（防止运行时关闭 HMAC）
const s2 = saveNetworkConfig(dir, { secretEnv: 'EVIL_ENV', relayEnv: 'EVIL_RELAY' });
const raw2 = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
assert.ok(!('secretEnv' in raw2), 'secretEnv 不应由 UI 持久化');
assert.ok(!('relayEnv' in raw2), 'relayEnv 不应由 UI 持久化');
assert.equal(readConfig({}).secretEnv, 'DSH_LINK_SECRET');

// 公开配置不含密钥值，只含是否注入
const pub = publicConfig(reloaded, 'a-secret-value', undefined);
assert.equal(pub.secretConfigured, true);
assert.ok(!('secret' in pub));
assert.equal(pub.relayConfigured, false);

console.log('dsh-link config tests: OK');
