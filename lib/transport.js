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

/** 直连传输：peers 为 [{host, port}]，每个 peer 视为 http://host:port。 */
function createHttpTransport({ peers, path = '/dsh-link/inbox' }) {
  const targets = peers.map((p) => `http://${p.host}:${p.port}${path}`);
  return {
    kind: 'lan',
    async send(envelope) {
      const settled = await Promise.allSettled(targets.map((url) => postJson(url, envelope)));
      const ok = settled.filter((r) => r.status === 'fulfilled' && r.value.status < 400).length;
      return { delivered: ok, total: targets.length };
    },
    targets,
  };
}

/** 中继传输：所有消息发往中继，由中继按 group 广播。 */
function createRelayTransport({ relayUrl, path = '/dsh-link/inbox' }) {
  const url = relayUrl.replace(/\/$/, '') + path;
  return {
    kind: 'relay',
    async send(envelope) {
      const res = await postJson(url, envelope);
      return { delivered: res.status < 400 ? 1 : 0, total: 1, status: res.status };
    },
    targets: [url],
  };
}

module.exports = { postJson, createHttpTransport, createRelayTransport };
