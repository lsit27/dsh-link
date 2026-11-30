'use strict';

/**
 * 轻量持久化存储：会话快照、任务记录、消息日志。
 *
 * 每个域一个 JSON 文件，写操作原子替换。所有内容由本插件自己生成，
 * 不写入密钥（密钥只在内存与环境变量中）。
 */

const fs = require('node:fs');
const path = require('node:path');

function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });

  function fileOf(domain) {
    return path.join(dataDir, `${domain}.json`);
  }

  function read(domain, fallback) {
    try {
      const parsed = JSON.parse(fs.readFileSync(fileOf(domain), 'utf8'));
      return parsed;
    } catch {
      return fallback;
    }
  }

  function write(domain, value) {
    const file = fileOf(domain);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return { read, write, fileOf };
}

module.exports = { createStore };
