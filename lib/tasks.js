'use strict';

/**
 * 任务分配：状态机 + 认领 + 结果聚合。
 *
 * 状态：created -> assigned -> claimed -> running -> done | failed | timeout
 * - 任务广播给组内节点；节点可认领（先到先得，CAS revision 防抢占冲突）。
 * - 广播型任务（target='*'）收集各节点回传结果，超时后聚合。
 * - 所有变更持久化，可审计。
 */

const { makeEnvelope } = require('./protocol.js');

const ALLOWED = {
  created: ['assigned'],
  assigned: ['claimed'],
  claimed: ['running', 'released'],
  released: ['claimed'],
  running: ['done', 'failed', 'timeout'],
  done: [],
  failed: [],
  timeout: [],
};

function createTaskManager({ store, secret, localNode, group, broadcast, cfg }) {
  let tasks = store.read('tasks', {});
  // 支持 getter：热更新 secret/group/配置后无需重建管理器，避免用旧密钥签名。
  const getSecret = typeof secret === 'function' ? secret : () => secret;
  const getGroup = typeof group === 'function' ? group : () => group;
  const getCfg = typeof cfg === 'function' ? cfg : () => cfg || {};

  function persist() {
    store.write('tasks', tasks);
  }

  function get(id) {
    return tasks[id] ? { ...tasks[id] } : undefined;
  }

  function list(filter = {}) {
    let all = Object.values(tasks).map((t) => ({ ...t }));
    if (filter.status) all = all.filter((t) => t.status === filter.status);
    if (filter.owner) all = all.filter((t) => t.owner === filter.owner);
    return all;
  }

  function transition(id, next, mutate = {}) {
    const t = tasks[id];
    if (!t) throw new Error(`task ${id} not found`);
    if (!ALLOWED[t.status] || !ALLOWED[t.status].includes(next)) {
      throw new Error(`illegal transition ${t.status} -> ${next}`);
    }
    t.status = next;
    t.revision = (t.revision || 1) + 1;
    t.updatedAt = Date.now();
    Object.assign(t, mutate);
    persist();
    return { ...t };
  }

  /** 创建任务；target 为 '*' 表示广播给全组。 */
  function create({ subject, description = '', target = '*', payload = {} }) {
    if (typeof subject !== 'string' || !subject.trim()) throw new Error('subject required');
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const task = {
      id,
      subject: subject.trim(),
      description,
      target,
      payload,
      status: 'assigned',
      owner: null,
      revision: 1,
      createdBy: localNode.nodeId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      // 广播任务设定聚合截止时间，避免永不超时。
      deadline: target === '*' ? Date.now() + (getCfg().taskTimeoutMs || 120000) : undefined,
      results: {},
    };
    tasks[id] = task;
    persist();
    const env = makeEnvelope(getSecret(), localNode.nodeId, getGroup(), 'task:dispatch', { task });
    broadcast(env, target === '*' ? '*' : target);
    return { ...task };
  }

  /** 认领任务：只有未认领或已释放的任务可认领。 */
  function claim(id, by = localNode.nodeId) {
    const t = tasks[id];
    if (!t) throw new Error(`task ${id} not found`);
    if (t.status !== 'assigned' && t.status !== 'released') {
      throw new Error(`task ${id} is ${t.status}, cannot claim`);
    }
    const claimed = transition(id, 'claimed', { owner: by, claimedAt: Date.now() });
    const env = makeEnvelope(getSecret(), localNode.nodeId, getGroup(), 'task:claimed', {
      taskId: id, owner: by, revision: claimed.revision,
    });
    broadcast(env, t.createdBy);
    return claimed;
  }

  function start(id) {
    return transition(id, 'running', { startedAt: Date.now() });
  }

  /** 回传结果：广播型任务聚合到 results。 */
  function complete(id, { result = '', ok = true } = {}) {
    const t = tasks[id];
    if (!t) throw new Error(`task ${id} not found`);
    if (t.target === '*' && t.owner === null) {
      // 广播任务：每个节点可通过 report 提交结果
      t.results[localNode.nodeId] = { result, ok, at: Date.now() };
      t.revision = (t.revision || 1) + 1;
      t.updatedAt = Date.now();
      persist();
      return { ...t };
    }
    const done = transition(id, ok ? 'done' : 'failed', { result, ok, completedAt: Date.now() });
    return done;
  }

  /** 提交结果（广播任务聚合到 results；终态任务幂等忽略重复提交）。 */
  function report(id, { result = '', ok = true, from } = {}) {
    const t = tasks[id];
    if (!t) throw new Error(`task ${id} not found`);
    // 终态任务拒绝继续提交，避免重复结果污染。
    if (['done', 'failed', 'timeout'].includes(t.status)) return { ...t, ignored: 'terminal-state' };
    const who = from || localNode.nodeId;
    t.results[who] = { result, ok, at: Date.now() };
    t.revision = (t.revision || 1) + 1;
    t.updatedAt = Date.now();
    // 单任务（非广播）提交结果后进入终态。
    if (t.target !== '*' && t.owner) {
      t.status = ok ? 'done' : 'failed';
      t.result = result;
      t.ok = ok;
      t.completedAt = Date.now();
    }
    persist();
    return { ...t };
  }

  /** 处理远端任务分发信封。 */
  function onDispatch(envelope) {
    const task = envelope.body && envelope.body.task;
    if (!task || !task.id) return;
    if (!tasks[task.id]) {
      tasks[task.id] = { ...task, status: task.status || 'assigned', results: {} };
      persist();
    }
  }

  function onClaimed(envelope) {
    const { taskId, owner, revision } = envelope.body || {};
    const t = tasks[taskId];
    if (!t || typeof owner !== 'string') return;
    if (t.status === 'assigned' || t.status === 'released') {
      t.owner = owner;
      t.status = 'claimed';
      t.revision = Math.max(t.revision || 1, revision || 1);
      t.claimedAt = Date.now();
      persist();
      return;
    }
    // 并发认领收敛：多个节点同时认领时，各节点收到的顺序可能不同。
    // 用 (owner 字典序) 作为确定性 tie-break，保证全组最终对同一 owner 达成一致，
    // 避免"A 认为自己赢、B 认为自己赢"的分裂状态。
    if (t.status === 'claimed' && typeof t.owner === 'string' && owner < t.owner) {
      t.owner = owner;
      t.revision = Math.max(t.revision || 1, revision || 1) + 1;
      t.claimedAt = Date.now();
      persist();
    }
  }

  function sweepTimeouts() {
    const now = Date.now();
    const timeout = getCfg().taskTimeoutMs || 120000;
    for (const t of Object.values(tasks)) {
      // 修复：广播任务（owner=null）此前永不超时，现加入 deadline 判定。
      const isBroadcast = t.target === '*' && t.owner === null;
      const expiredByDeadline = Number.isFinite(t.deadline) && now > t.deadline;
      const expiredByActivity = (t.status === 'running') && now - (t.startedAt || t.createdAt) > timeout;
      if (expiredByDeadline && (t.status === 'assigned' || t.status === 'claimed' || t.status === 'running')) {
        t.status = 'timeout';
        t.updatedAt = now;
        t.revision = (t.revision || 1) + 1;
        persist();
      } else if (expiredByActivity) {
        t.status = 'timeout';
        t.updatedAt = now;
        t.revision = (t.revision || 1) + 1;
        persist();
      }
    }
  }

  return {
    create, claim, start, complete, report,
    get, list, onDispatch, onClaimed, sweepTimeouts,
    ALLOWED,
  };
}

module.exports = { createTaskManager, ALLOWED };
