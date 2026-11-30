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
assert.equal(saved.port, 8124);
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

// patch 显式配置优先于 UI 存储
const overridden = withStoredConfig({ group: 'from-patch' }, dir);
assert.equal(overridden.group, 'from-patch');

// 公开配置不含密钥值，只含是否注入
const pub = publicConfig(reloaded, 'a-secret-value', undefined);
assert.equal(pub.secretConfigured, true);
assert.ok(!('secret' in pub));
assert.equal(pub.relayConfigured, false);

console.log('dsh-link config tests: OK');
