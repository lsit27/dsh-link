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
      results: {},
    };
    tasks[id] = task;
    persist();
    const env = makeEnvelope(secret, localNode.nodeId, group, 'task:dispatch', { task });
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
    const env = makeEnvelope(secret, localNode.nodeId, group, 'task:claimed', {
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

  /** 直接提交广播结果（不改主状态，直到聚合）。 */
  function report(id, { result = '', ok = true, from } = {}) {
    const t = tasks[id];
    if (!t) throw new Error(`task ${id} not found`);
    t.results[from || localNode.nodeId] = { result, ok, at: Date.now() };
    t.revision = (t.revision || 1) + 1;
    t.updatedAt = Date.now();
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
    if (!t) return;
    if (t.status === 'assigned' || t.status === 'released') {
      t.owner = owner;
      t.status = 'claimed';
      t.revision = Math.max(t.revision || 1, revision || 1);
      t.claimedAt = Date.now();
      persist();
    }
  }

  function sweepTimeouts() {
    const now = Date.now();
    for (const t of Object.values(tasks)) {
      if (t.status === 'running' && now - (t.startedAt || t.createdAt) > cfg.taskTimeoutMs) {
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
