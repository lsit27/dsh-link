'use strict';

/**
 * 传输抽象层：统一「发送 / 接收」接口，隔离 HTTP 直连与中继两种实现。
 *
 * - HttpTransport：把信封 POST 到目标节点的 /dsh-link/inbox；
 *   通过 ctx.webServer.register 暴露收件端点，交给定向器处理。
 * - RelayTransport：把信封 POST 到中继（地址从环境变量注入），
 *   由中继转发给组内节点；同一端点也用于接收。
 *
 * 上层只调用 send(envelope) 与 onMessage(callback)，不关心底层网络。
 */

const http = require('node:http');
const https = require('node:https');

/** 用 URL 严格构造目标地址，拒绝 userinfo/路径/查询注入。 */
function safeTarget(hostname, port) {
  const host = String(hostname);
  // 拒绝 userinfo 分隔符与路径/查询字符，避免 `user@evil.com` 改变实际目标。
  if (/[@/?#\\\s]/.test(host)) throw new Error('unsafe-hostname');
  if (!/^\d+$/.test(String(port))) throw new Error('unsafe-port');
  const url = new URL(`http://${host}:${port}/`);
  url.pathname = '/dsh-link/inbox';
  url.search = '';
  url.hash = '';
  return url.toString();
}

function postJson(url, obj, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const data = Buffer.from(JSON.stringify(obj), 'utf8');
    const req = lib.request(
      parsed,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': data.length },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode || 0, body: text });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(data);
  });
}

/** 直连传输：peers 为 [{host, port}]，用 URL 严格构造，避免注入。 */
function createHttpTransport({ peers, path = '/dsh-link/inbox' }) {
  const targets = [];
  for (const p of peers) {
    try {
      targets.push(safeTarget(p.host, p.port));
    } catch {
      // 非法 host 已被 parsePeers 过滤；此处再兜底，跳过畸形项。
    }
  }
  return {
    kind: 'lan',
    async send(envelope) {
      const settled = await Promise.allSettled(targets.map((url) => postJson(url, envelope)));
      const details = settled.map((r, i) => {
        if (r.status === 'fulfilled') {
          return { target: targets[i], status: r.value.status, ok: r.value.status >= 200 && r.value.status < 300 };
        }
        return { target: targets[i], status: 0, ok: false, error: String(r.reason && r.reason.message || r.reason) };
      });
      const ok = details.filter((d) => d.ok).length;
      return { delivered: ok, total: targets.length, details };
    },
    targets,
  };
}

/** 中继传输：所有消息发往中继，由中继按 group 广播。 */
function createRelayTransport({ relayUrl, path = '/dsh-link/inbox' }) {
  let url;
  let insecure = false;
  try {
    const base = new URL(relayUrl);
    // 中继地址由部署期环境变量注入；允许内网 http，公网强制 https。
    insecure = base.protocol === 'http:' && !isPrivateHost(base.hostname);
    base.pathname = base.pathname.replace(/\/$/, '') + path;
    base.search = '';
    base.hash = '';
    url = base.toString();
  } catch {
    url = String(relayUrl || '').replace(/\/$/, '') + path;
    insecure = true;
  }
  return {
    kind: 'relay',
    insecure,
    async send(envelope) {
      const res = await postJson(url, envelope);
      return {
        delivered: res.status >= 200 && res.status < 300 ? 1 : 0,
        total: 1,
        status: res.status,
        details: [{ target: url, status: res.status, ok: res.status >= 200 && res.status < 300, body: String(res.body).slice(0, 200) }],
      };
    },
    targets: [url],
  };
}

/** 回环/私网主机名判定（用于中继 http 告警）。 */
function isPrivateHost(hostname) {
  const h = String(hostname).toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31;
}

module.exports = { postJson, createHttpTransport, createRelayTransport, safeTarget, isPrivateHost };
