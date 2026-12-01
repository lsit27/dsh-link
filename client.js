/**
 * dsh-link · Client（Web GUI 配置界面）
 *
 * 在插件详情页渲染完整面板：连接状态横幅、本机节点、设备列表、任务分配、
 * 会话与协同概览、网络配置。通过同源 /dsh-link/overview、/dsh-link/config
 * 与 /dsh-link/action 与 Host 交互。密钥值永不进入 UI。
 *
 * DSH Client 动态模块格式；React 来自 require('react')，全部用 React.createElement。
 * 只用 --dsw-alias-* 主题令牌，不硬编码颜色。组件内定时器/AbortController 在
 * useEffect cleanup 中清理。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-link',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'dshLink.config';

    // 全部界面文案集中在 DICT；locale/*.json 只保留 meta。
    const DICT = {
      en: {
        title: 'DSH Link',
        subtitle: 'Peer status, task dispatch and network settings in one place.',
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        autoRefresh: 'Auto refresh',
        refreshFailed: 'Could not refresh; retrying automatically.',
        actionFailed: 'Action failed: {error}',
        actionDone: 'Done.',
        unknownError: 'Unknown error',

        connTitle: 'Connection status',
        connNever: 'Not connected to any device yet',
        connWait: 'Configured, waiting for peers to come online',
        connOnline: 'Connected to {n} device(s)',
        connNeverHint: 'Follow these steps to connect:',
        step1: 'Enter a cluster name and shared secret below (saved to the secure store)',
        step2: 'Add peer host:port entries or configure a relay',
        step3: 'Use the SAME cluster name and secret on every device',
        waitHint: 'The secret or peers are configured, but no peer is online right now.',
        onlineHint: 'Group: {group} · Node: {node}',
        localNode: 'Local node',
        nodeId: 'Node ID',
        group: 'Group',
        mode: 'Mode',
        createdAt: 'Created',
        transports: 'Transports',
        noTransports: 'No active transport',
        transportEntry: '{kind} · {n} target(s)',
        warnings: 'Warnings',
        lastHeartbeat: 'Last heartbeat',
        unknown: 'Unknown',
        never: 'Never',

        devices: 'Devices',
        deviceName: 'Name',
        deviceId: 'ID',
        deviceStatus: 'Status',
        deviceLastSeen: 'Last seen',
        deviceCluster: 'Cluster',
        differentCluster: '⚠ different cluster — will not interop',
        online: 'Online',
        offline: 'Offline',
        noDevices: 'No devices discovered yet',

        tasks: 'Tasks',
        taskCount: '{n} task(s)',
        taskSubject: 'Task',
        taskStatus: 'Status',
        taskOwner: 'Owner',
        taskCreated: 'Created',
        taskResults: 'Results',
        actions: 'Actions',
        noTasks: 'No tasks yet. Create one to get started.',
        newTask: 'New task',
        taskSubjectPlaceholder: 'What needs to be done?',
        taskTarget: 'Target (node ID, or * for broadcast)',
        taskTargetPlaceholder: '* or a node ID',
        create: 'Create',
        claim: 'Claim',
        start: 'Start',
        complete: 'Complete',
        resultPlaceholder: 'Result note (optional)',
        statusCreated: 'Created',
        statusClaimed: 'Claimed',
        statusRunning: 'Running',
        statusDone: 'Done',
        statusFailed: 'Failed',
        statusTimedOut: 'Timed out',

        sessions: 'Sessions & collaboration',
        sessionCount: '{n} session(s)',
        sessionId: 'ID',
        sessionVersion: 'Version',
        sessionUpdated: 'Updated',
        noSessions: 'No session snapshots yet.',
        docsCount: '{n} collaboration doc(s)',
        auditRecent: 'Recent audit',
        noAudit: 'No audit events yet.',
        auditEntry: '{time} · {actor} · {action}',

        network: 'Network configuration',
        basic: 'Basic',
        advanced: 'Advanced',
        nodeName: 'Node name',
        groupName: 'Group name',
        modeLan: 'LAN (direct peers)',
        modeRelay: 'Relay',
        modeBoth: 'Both',
        peers: 'Peers (host:port, comma separated)',
        heartbeat: 'Heartbeat interval (ms)',
        offlineTimeout: 'Offline timeout (ms)',
        taskTimeout: 'Task timeout (ms)',
        port: 'Port',
        allowRemote: 'Allow non-loopback requests',
        secretState: 'Shared secret',
        secretOn: 'Configured (stored securely)',
        secretOff: 'Not set',
        relayState: 'Relay',
        relayOn: 'Configured',
        relayOff: 'Not set',

        clusterSecurity: 'Cluster identity & security',
        clusterIntro: 'Devices only talk to each other when BOTH the cluster name and the shared secret match. Different clusters never mix.',
        clusterName: 'Cluster name (unique ID)',
        clusterNameHint: 'Use an uncommon name. Devices in other clusters with a different name or secret cannot join.',
        genCluster: 'Generate unique ID',
        secretLabel: 'Cluster shared secret',
        secretPlaceholder: 'Enter a long random secret, e.g. 32+ characters',
        secretSave: 'Save secret',
        secretSaved: 'Secret saved to secure credential store.',
        secretCleared: 'Secret removed.',
        secretClear: 'Remove secret',
        secretSecureHint: 'The secret is stored in DSH’s private credential vault, never in plain config files or shown again.',
        relayLabel: 'Relay URL (optional)',
        relayPlaceholder: 'http://host:port or https://host:port',
        relaySave: 'Save relay',
        relaySaved: 'Relay saved.',
        relayClear: 'Remove relay',
        credentialsStatus: 'Credential source',
        storeAvailable: 'Secure credential store available',
        storeUnavailable: 'Secure credential store unavailable in this profile',
        configSource: 'Config source',
        dataDir: 'Data directory',
        hintSecret: 'Set the secret on every device via its environment variable; the value is never shown or stored here.',
        fieldNote: 'Leave node name empty to auto-generate. Changes apply immediately.',
        numberInvalid: 'Enter a positive whole number (1–2147483647).',
        load: 'Reload',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved and applied.',
        loadFailed: 'Could not load configuration.',
        saveFailed: 'Could not save configuration.',
        diagnose: 'Diagnose',
        diagnosing: 'Checking…',
        diagnoseHint: 'Diagnostics just refreshed the overview.',
      },
      zh: {
        title: 'DSH 互联协作',
        subtitle: '设备状态、任务分配与网络设置，一目了然。',
        refresh: '刷新',
        refreshing: '刷新中…',
        autoRefresh: '自动刷新',
        refreshFailed: '刷新失败，将自动重试。',
        actionFailed: '操作失败：{error}',
        actionDone: '操作完成。',
        unknownError: '未知错误',

        connTitle: '连接状态',
        connNever: '尚未连接任何设备',
        connWait: '已配置，等待对端上线',
        connOnline: '已连接 {n} 台设备',
        connNeverHint: '按下面三步开始连接：',
        step1: '在下方填写集群名与共享密钥（自动存入安全凭证库）',
        step2: '在 peers 填入对端 host:port，或配置中继',
        step3: '每台设备使用相同的集群名与密钥',
        waitHint: '已设置密钥或 peers，但当前没有在线对端。',
        onlineHint: '组：{group} · 节点：{node}',
        localNode: '本机节点',
        nodeId: '节点 ID',
        group: '组名',
        mode: '模式',
        createdAt: '创建时间',
        transports: '传输方式',
        noTransports: '暂无启用的传输方式',
        transportEntry: '{kind} · {n} 个目标',
        warnings: '警告',
        lastHeartbeat: '最近心跳',
        unknown: '未知',
        never: '从未',

        devices: '设备列表',
        deviceName: '名称',
        deviceId: 'ID',
        deviceStatus: '状态',
        deviceLastSeen: '最后心跳',
        deviceCluster: '所属集群',
        differentCluster: '⚠ 集群不同，无法互通',
        online: '在线',
        offline: '离线',
        noDevices: '暂无发现的设备',

        tasks: '任务分配',
        taskCount: '共 {n} 个任务',
        taskSubject: '任务',
        taskStatus: '状态',
        taskOwner: '负责人',
        taskCreated: '创建时间',
        taskResults: '结果数',
        actions: '操作',
        noTasks: '还没有任务，创建一个开始协作吧。',
        newTask: '新建任务',
        taskSubjectPlaceholder: '需要完成什么？',
        taskTarget: '目标（节点 ID，* 表示广播）',
        taskTargetPlaceholder: '* 或节点 ID',
        create: '创建',
        claim: '认领',
        start: '开始',
        complete: '完成',
        resultPlaceholder: '结果说明（可选）',
        statusCreated: '已创建',
        statusClaimed: '已认领',
        statusRunning: '进行中',
        statusDone: '已完成',
        statusFailed: '失败',
        statusTimedOut: '已超时',

        sessions: '会话与协同概览',
        sessionCount: '共 {n} 个会话',
        sessionId: 'ID',
        sessionVersion: '版本',
        sessionUpdated: '更新时间',
        noSessions: '还没有会话快照。',
        docsCount: '{n} 个协同文档',
        auditRecent: '最近审计',
        noAudit: '暂无审计记录。',
        auditEntry: '{time} · {actor} · {action}',

        network: '网络配置',
        basic: '基础设置',
        advanced: '高级设置',
        nodeName: '节点名称',
        groupName: '组名',
        modeLan: '局域网（直连 peers）',
        modeRelay: '中继',
        modeBoth: '两者都用',
        peers: '节点列表（host:port，逗号分隔）',
        heartbeat: '心跳间隔（毫秒）',
        offlineTimeout: '离线判定超时（毫秒）',
        taskTimeout: '任务超时（毫秒）',
        port: '端口',
        allowRemote: '允许非回环地址请求',
        secretState: '共享密钥',
        secretOn: '已配置（安全存储）',
        secretOff: '未设置',
        relayState: '中继',
        relayOn: '已配置',
        relayOff: '未设置',

        clusterSecurity: '集群身份与安全',
        clusterIntro: '只有当「集群名」和「共享密钥」都相同时，设备之间才会互相通信。不同集群绝不会互串。',
        clusterName: '集群名（唯一 ID）',
        clusterNameHint: '请使用不常见的名字。其它设备若集群名或密钥不同，无法加入本集群。',
        genCluster: '生成唯一 ID',
        secretLabel: '集群共享密钥',
        secretPlaceholder: '输入一个较长的随机密钥，例如 32 位以上',
        secretSave: '保存密钥',
        secretSaved: '密钥已保存到安全凭证库。',
        secretCleared: '密钥已移除。',
        secretClear: '移除密钥',
        secretSecureHint: '密钥存放在 DSH 私有凭证库中，不会写入明文配置，也不会再次显示。',
        relayLabel: '中继地址（可选）',
        relayPlaceholder: 'http://主机:端口 或 https://主机:端口',
        relaySave: '保存中继',
        relaySaved: '中继已保存。',
        relayClear: '移除中继',
        credentialsStatus: '凭证来源',
        storeAvailable: '安全凭证库可用',
        storeUnavailable: '当前 profile 未启用安全凭证库',
        configSource: '配置来源',
        dataDir: '数据目录',
        hintSecret: '请在每台设备用环境变量设置密钥；此处不显示、不保存密钥值。',
        fieldNote: '节点名称留空则自动生成。修改后立即生效。',
        numberInvalid: '请输入正整数（1–2147483647）。',
        load: '重新读取',
        save: '保存',
        saving: '保存中…',
        saved: '已保存并即时生效。',
        loadFailed: '读取配置失败。',
        saveFailed: '保存配置失败。',
        diagnose: '立即诊断',
        diagnosing: '诊断中…',
        diagnoseHint: '已重新拉取状态快照。',
      },
    };

    const API_CONFIG = '/dsh-link/config';
    const API_OVERVIEW = '/dsh-link/overview';
    const API_ACTION = '/dsh-link/action';

    const EMPTY_CONFIG = {
      nodeName: '', group: 'default', mode: 'lan', peers: '',
      port: 0, heartbeatMs: 15000, offlineTimeoutMs: 45000, taskTimeoutMs: 120000,
      allowRemote: false, secretEnv: 'DSH_LINK_SECRET', relayEnv: 'DSH_LINK_RELAY',
      secretConfigured: false, relayConfigured: false,
    };

    const C = {
      bgSecondary: 'var(--dsw-alias-bg-secondary, transparent)',
      fgPrimary: 'var(--dsw-alias-fg-primary, inherit)',
      fgSecondary: 'var(--dsw-alias-fg-secondary, inherit)',
      strokeSecondary: 'var(--dsw-alias-stroke-secondary, currentColor)',
      fgAccent: 'var(--dsw-alias-fg-accent, inherit)',
      bgAccent: 'var(--dsw-alias-bg-accent, transparent)',
    };

    async function apiFetch(url, init) {
      const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        ...(init || {}),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.ok === false) {
        const err = new Error(String((body && (body.error || body.reason)) || ('HTTP ' + response.status)));
        err.status = response.status;
        throw err;
      }
      return body;
    }

    function tOf(t) {
      return (key, vars) => {
        let s = t(key);
        if (typeof s !== 'string') return key;
        if (vars) {
          for (const k of Object.keys(vars)) {
            s = s.split('{' + k + '}').join(String(vars[k]));
          }
        }
        return s;
      };
    }

    function shortId(id) {
      const s = String(id || '');
      return s.length > 12 ? s.slice(0, 8) + '…' + s.slice(-4) : (s || '—');
    }

    function fmtTime(value) {
      if (value == null || value === '') return null;
      const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
        ? Number(value)
        : (typeof value === 'string' ? Date.parse(value) : NaN);
      if (!Number.isFinite(n) || n <= 0) return null;
      const d = new Date(n);
      return Number.isNaN(d.getTime()) ? null : d.toLocaleString();
    }

    function onlineCount(peers) {
      let n = 0;
      for (const p of peers || []) {
        if (p && (p.status === 'online' || p.online === true)) n += 1;
      }
      return n;
    }

    // ---------- 通用小组件 ----------

    function Section({ title, extra, children }) {
      return h('section', {
        style: {
          border: '1px solid ' + C.strokeSecondary,
          borderRadius: '10px', padding: '12px', background: C.bgSecondary,
          display: 'flex', flexDirection: 'column', gap: '8px',
        },
      },
        h('div', {
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
        },
          h('h4', { style: { margin: 0, fontSize: '14px' } }, title),
          extra || null,
        ),
        children,
      );
    }

    function Badge({ tone, children }) {
      const color = tone === 'accent' ? C.fgAccent : C.fgSecondary;
      return h('span', {
        style: {
          display: 'inline-block', padding: '1px 8px', borderRadius: '999px',
          border: '1px solid ' + C.strokeSecondary, fontSize: '11px',
          color: color, background: tone === 'accent' ? C.bgAccent : 'transparent',
          whiteSpace: 'nowrap',
        },
      }, children);
    }

    function Button({ label, title, onClick, disabled, primary }) {
      return h('button', {
        type: 'button', title: title || label, onClick: onClick, disabled: !!disabled,
        style: {
          height: '28px', padding: '0 10px', borderRadius: '8px', cursor: disabled ? 'default' : 'pointer',
          border: '1px solid ' + C.strokeSecondary,
          background: primary ? C.bgAccent : 'transparent',
          color: primary ? C.fgAccent : C.fgPrimary,
          font: 'inherit', fontSize: '12px', opacity: disabled ? 0.6 : 1,
        },
      }, label);
    }

    function KV({ label, value }) {
      return h('div', { style: { fontSize: '12px', lineHeight: 1.7 } },
        h('span', { style: { opacity: 0.75 } }, label + '：'),
        h('span', null, value == null || value === '' ? '—' : String(value)),
      );
    }

    function Field({ label, value, onChange, type, placeholder, ariaLabel }) {
      return h('label', {
        style: { display: 'flex', flexDirection: 'column', gap: '4px' },
      },
        h('span', { style: { fontSize: '12px', opacity: 0.8 } }, label),
        h('input', {
          type: type || 'text', 'aria-label': ariaLabel || label,
          value: value == null ? '' : value,
          placeholder: placeholder || '',
          onChange: (e) => onChange(e.target.value),
          style: {
            height: '30px', padding: '0 8px', borderRadius: '8px',
            border: '1px solid ' + C.strokeSecondary,
            background: C.bgSecondary, color: C.fgPrimary, font: 'inherit', fontSize: '12px',
          },
        }),
      );
    }

    function Table({ head, rows }) {
      return h('div', { style: { overflowX: 'auto' } },
        h('table', {
          style: {
            width: '100%', borderCollapse: 'collapse', fontSize: '12px',
            color: C.fgPrimary,
          },
        },
          h('thead', null,
            h('tr', null, head.map((x, i) =>
              h('th', {
                key: i,
                style: {
                  textAlign: 'left', padding: '4px 6px', opacity: 0.75, fontWeight: 500,
                  borderBottom: '1px solid ' + C.strokeSecondary,
                },
              }, x),
            )),
          ),
          h('tbody', null, rows.map((row, i) =>
            h('tr', { key: i }, row.map((cell, j) =>
              h('td', {
                key: j,
                style: { padding: '5px 6px', borderBottom: '1px solid ' + C.strokeSecondary },
              }, cell),
            )),
          )),
        ),
      );
    }

    // ---------- 连接状态横幅 ----------

    function Banner({ status, tt }) {
      const s = status || {};
      const peers = s.peers || [];
      const online = onlineCount(peers);
      const hasAnyPeers = Array.isArray(peers) && peers.length > 0;
      const configured = !!s.secretConfigured || !!s.relayConfigured || hasAnyPeers;
      let kind = 'never';
      if (online > 0) kind = 'online';
      else if (configured) kind = 'wait';

      const node = s.node || {};
      const title = kind === 'online'
        ? tt('connOnline', { n: online })
        : (kind === 'wait' ? tt('connWait') : tt('connNever'));
      const symbol = kind === 'online' ? '●' : (kind === 'wait' ? '▲' : '●');
      const color = kind === 'online' ? C.fgAccent : C.fgSecondary;

      const steps = kind === 'never'
        ? h('ol', { style: { margin: '4px 0 0', paddingLeft: '20px', fontSize: '12px', lineHeight: 1.7 } },
            h('li', null, tt('step1')),
            h('li', null, tt('step2')),
            h('li', null, tt('step3')),
          )
        : h('div', { style: { fontSize: '12px', opacity: 0.8, marginTop: '4px' } },
            kind === 'online'
              ? tt('onlineHint', { group: s.group || tt('unknown'), node: node.nodeName || shortId(node.nodeId) })
              : tt('waitHint'),
          );

      return h('div', {
        role: 'status', 'aria-live': 'polite',
        style: {
          border: '1px solid ' + C.strokeSecondary,
          borderRadius: '10px', padding: '12px', background: C.bgAccent,
          display: 'flex', flexDirection: 'column', gap: '4px',
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('span', { style: { color: color, fontSize: '14px' } }, symbol),
          h('strong', { style: { fontSize: '14px', color: color } }, title),
        ),
        kind === 'never'
          ? h('div', { style: { fontSize: '12px', opacity: 0.8 } }, tt('connNeverHint'))
          : null,
        steps,
        h('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: '12px',
            fontSize: '11px', opacity: 0.75, marginTop: '6px',
          },
        },
          h('span', null, tt('localNode') + '：' + (node.nodeName || tt('unknown'))),
          h('span', null, tt('nodeId') + '：' + shortId(node.nodeId)),
          h('span', null, tt('group') + '：' + (s.group || tt('unknown'))),
          h('span', null, tt('mode') + '：' + (s.mode || tt('unknown'))),
          fmtTime(s.timestamp)
            ? h('span', null, tt('lastHeartbeat') + '：' + fmtTime(s.timestamp))
            : null,
        ),
      );
    }

    // ---------- 本机节点卡片 ----------

    function NodeCard({ status, tt }) {
      const s = status || {};
      const node = s.node || {};
      const transports = Array.isArray(s.transports) ? s.transports : [];
      const warnings = Array.isArray((s.diagnostics || {}).warnings) ? s.diagnostics.warnings : [];
      const diag = s.diagnostics || {};
      return h(Section, { title: tt('localNode') },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 18px' } },
          h(KV, { label: tt('deviceName'), value: node.nodeName || tt('unknown') }),
          h(KV, { label: tt('nodeId'), value: shortId(node.nodeId) }),
          h(KV, { label: tt('createdAt'), value: fmtTime(node.createdAt) || tt('never') }),
          h(KV, { label: tt('group'), value: s.group || tt('unknown') }),
          h(KV, { label: tt('mode'), value: s.mode || tt('unknown') }),
          h(KV, { label: tt('configSource'), value: diag.configSource || tt('unknown') }),
          h(KV, { label: tt('dataDir'), value: diag.dataDir || tt('unknown') }),
        ),
        h('div', { style: { fontSize: '12px' } },
          h('span', { style: { opacity: 0.75 } }, tt('transports') + '：'),
          transports.length
            ? transports.map((x, i) =>
                h(Badge, { key: i, tone: 'accent' },
                  tt('transportEntry', { kind: x.kind || '?', n: x.targets == null ? 0 : x.targets }),
                ),
              )
            : h('span', { style: { opacity: 0.75 } }, tt('noTransports')),
        ),
        warnings.length
          ? h('div', { style: { fontSize: '12px' } },
              h('div', { style: { color: C.fgAccent } }, tt('warnings') + '：'),
              h('ul', { style: { margin: '4px 0 0', paddingLeft: '20px', lineHeight: 1.6 } },
                warnings.map((w, i) => h('li', { key: i }, String(w))),
              ),
            )
          : null,
      );
    }

    // ---------- 设备列表 ----------

    function DeviceList({ status, tt }) {
      const peers = (status && status.peers) || [];
      if (!peers.length) {
        return h(Section, { title: tt('devices') },
          h('div', { style: { fontSize: '12px', opacity: 0.75, padding: '6px 0' } }, tt('noDevices')),
        );
      }
      const localGroup = status && status.group;
      const rows = peers.map((p, i) => {
        const clusterMismatch = p.group && localGroup && p.group !== localGroup;
        return [
          p.nodeName || shortId(p.nodeId),
          h('code', { style: { fontSize: '11px' } }, shortId(p.nodeId)),
          h(Badge, { key: i, tone: p.status === 'online' || p.online === true ? 'accent' : 'muted' },
            p.status === 'online' || p.online === true ? '● ' + tt('online') : '○ ' + tt('offline'),
          ),
          h('span', { style: { fontSize: '12px', color: clusterMismatch ? C.fgAccent : C.fgPrimary } },
            p.group || tt('unknown'),
            clusterMismatch ? h('div', { style: { fontSize: '10px', opacity: 0.8 } }, tt('differentCluster')) : null,
          ),
          fmtTime(p.lastSeen) || tt('never'),
        ];
      });
      return h(Section, { title: tt('devices') },
        h(Table, {
          head: [tt('deviceName'), tt('deviceId'), tt('deviceStatus'), tt('deviceCluster'), tt('deviceLastSeen')],
          rows: rows,
        }),
      );
    }

    function statusLabel(status, tt) {
      const key = 'status' + String(status || '').charAt(0).toUpperCase() + String(status || '').slice(1);
      const translated = tt(key);
      return translated === key ? (status || tt('unknown')) : translated;
    }

    // ---------- 任务面板 ----------

    function TaskPanel({ tasks, tt, onAction }) {
      const [subject, setSubject] = React.useState('');
      const [target, setTarget] = React.useState('*');
      const [busyId, setBusyId] = React.useState('');
      const [result, setResult] = React.useState({});
      const [message, setMessage] = React.useState('');

      async function run(taskId, args) {
        setBusyId(taskId);
        setMessage('');
        try {
          const body = await apiFetch(API_ACTION, {
            method: 'POST',
            body: JSON.stringify({ action: args.action, taskId: taskId, ...(args.extra || {}) }),
          });
          setMessage(tt('actionDone'));
          await onAction(body);
        } catch (err) {
          setMessage(tt('actionFailed', { error: err && err.message ? err.message : tt('unknownError') }));
        } finally {
          setBusyId('');
        }
      }

      async function create() {
        const s = subject.trim();
        if (!s) return;
        await run('__new', {
          action: 'task_create',
          extra: { subject: s, target: target.trim() || '*' },
        });
        setSubject('');
      }

      return h(Section, {
        title: tt('tasks') + ' · ' + tt('taskCount', { n: tasks.length }),
      },
        h('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end',
            borderBottom: '1px solid ' + C.strokeSecondary, paddingBottom: '10px',
          },
        },
          h(Field, {
            label: tt('newTask'), value: subject, onChange: setSubject,
            placeholder: tt('taskSubjectPlaceholder'), ariaLabel: tt('newTask'),
          }),
          h(Field, {
            label: tt('taskTarget'), value: target, onChange: setTarget,
            placeholder: tt('taskTargetPlaceholder'), ariaLabel: tt('taskTarget'),
          }),
          h(Button, {
            label: busyId === '__new' ? tt('refreshing') : tt('create'),
            onClick: create, disabled: busyId === '__new' || !subject.trim(), primary: true,
          }),
        ),
        message ? h('div', { role: 'status', style: { fontSize: '12px', color: C.fgAccent } }, message) : null,
        tasks.length
          ? h(Table, {
              head: [tt('taskSubject'), tt('taskStatus'), tt('taskOwner'), tt('taskCreated'), tt('taskResults'), tt('actions')],
              rows: tasks.map((task) => {
                const st = String(task.status || '');
                const busy = busyId === task.id;
                const actions = [];
                if (st === 'created') {
                  actions.push(h(Button, {
                    key: 'claim', label: tt('claim'), disabled: busy,
                    onClick: () => run(task.id, { action: 'task_claim' }),
                  }));
                }
                if (st === 'claimed') {
                  actions.push(h(Button, {
                    key: 'start', label: tt('start'), disabled: busy,
                    onClick: () => run(task.id, { action: 'task_start' }),
                  }));
                }
                if (st === 'running' || st === 'claimed') {
                  const r = result[task.id] || '';
                  actions.push(
                    h('input', {
                      key: 'result-' + task.id,
                      'aria-label': tt('resultPlaceholder'),
                      placeholder: tt('resultPlaceholder'),
                      value: r,
                      onChange: (e) => setResult((prev) => ({ ...prev, [task.id]: e.target.value })),
                      style: {
                        width: '120px', height: '26px', padding: '0 6px', borderRadius: '6px',
                        border: '1px solid ' + C.strokeSecondary,
                        background: C.bgSecondary, color: C.fgPrimary, font: 'inherit', fontSize: '11px',
                      },
                    }),
                    h(Button, {
                      key: 'complete', label: tt('complete'), disabled: busy,
                      onClick: () => run(task.id, {
                        action: 'task_complete',
                        extra: { result: r, ok: true },
                      }),
                    }),
                  );
                }
                return [
                  task.subject || shortId(task.id),
                  h(Badge, {
                    key: 'st', tone: st === 'done' || st === 'running' ? 'accent' : 'muted',
                  }, statusLabel(st, tt)),
                  task.owner ? shortId(task.owner) : '—',
                  fmtTime(task.createdAt) || tt('never'),
                  Array.isArray(task.results) ? task.results.length : 0,
                  h('div', { key: 'acts', style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, actions),
                ];
              }),
            })
          : h('div', { style: { fontSize: '12px', opacity: 0.75, padding: '6px 0' } }, tt('noTasks')),
      );
    }

    // ---------- 会话与协同概览 ----------

    function SessionPanel({ overview, tt }) {
      const sessions = (overview && overview.sessions) || [];
      const docs = (overview && overview.docs) || [];
      const audit = (overview && overview.audit) || [];
      return h(Section, { title: tt('sessions') },
        h('div', { style: { fontSize: '12px', display: 'flex', gap: '14px', flexWrap: 'wrap' } },
          h(Badge, { tone: 'accent' }, tt('sessionCount', { n: sessions.length })),
          h(Badge, {}, tt('docsCount', { n: docs.length })),
        ),
        sessions.length
          ? h(Table, {
              head: [tt('sessionId'), tt('taskOwner'), tt('sessionVersion'), tt('sessionUpdated')],
              rows: sessions.map((s) => [
                h('code', { style: { fontSize: '11px' } }, shortId(s.id)),
                s.owner ? shortId(s.owner) : '—',
                s.version == null ? '—' : s.version,
                fmtTime(s.updatedAt) || tt('never'),
              ]),
            })
          : h('div', { style: { fontSize: '12px', opacity: 0.75 } }, tt('noSessions')),
        h('div', { style: { fontSize: '12px', marginTop: '4px' } },
          h('strong', { style: { fontWeight: 500 } }, tt('auditRecent')),
          audit.length
            ? h('ul', {
                style: {
                  margin: '4px 0 0', paddingLeft: '20px',
                  maxHeight: '120px', overflowY: 'auto', lineHeight: 1.6,
                },
              }, audit.slice(0, 8).map((a, i) =>
                h('li', { key: i }, tt('auditEntry', {
                  time: fmtTime(a.updatedAt || a.createdAt || a.timestamp) || tt('never'),
                  actor: a.actor || a.owner || a.nodeId || tt('unknown'),
                  action: a.action || a.kind || a.subject || a.workId || tt('unknown'),
                })),
              ))
            : h('div', { style: { opacity: 0.75 } }, tt('noAudit')),
        ),
      );
    }

    // ---------- 网络配置 ----------

    function ConfigPanel({ config, tt, diagnostics, onSaved, onReload }) {
      const [form, setForm] = React.useState(() => ({ ...EMPTY_CONFIG, ...(config || {}) }));
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState('');
      const [numError, setNumError] = React.useState('');
      const [secretInput, setSecretInput] = React.useState('');
      const [relayInput, setRelayInput] = React.useState('');
      const [credStatus, setCredStatus] = React.useState(null);

      // 服务器返回生效配置时同步整个表单；不保留任何本地覆盖字段。
      React.useEffect(() => {
        setForm({ ...EMPTY_CONFIG, ...(config || {}) });
      }, [config]);

      function set(key, value) {
        setForm((prev) => ({ ...prev, [key]: value }));
        if (numError) setNumError('');
      }

      function num(key, value) {
        setForm((prev) => ({ ...prev, [key]: value }));
        if (numError) setNumError('');
      }

      function validNumbers() {
        const keys = ['port', 'heartbeatMs', 'offlineTimeoutMs', 'taskTimeoutMs'];
        for (const k of keys) {
          const raw = form[k];
          if (k === 'port' && (raw === '' || raw == null)) continue;
          const n = Number(raw);
          if (!Number.isInteger(n) || n < (k === 'port' ? 0 : 1) || n > 2147483647) {
            setNumError(tt('numberInvalid'));
            return null;
          }
        }
        return true;
      }

      async function load() {
        setBusy(true);
        setMessage('');
        try {
          const body = await apiFetch(API_CONFIG, { method: 'GET' });
          setForm({ ...EMPTY_CONFIG, ...(body.config || {}) });
          await onReload();
        } catch (err) {
          setMessage(tt('loadFailed') + ' ' + (err && err.message ? err.message : tt('unknownError')));
        } finally {
          setBusy(false);
        }
      }

      async function save() {
        if (!validNumbers()) return;
        setBusy(true);
        setMessage('');
        try {
          const payload = {
            nodeName: form.nodeName, group: form.group, mode: form.mode, peers: form.peers,
            port: Number(form.port) || 0,
            heartbeatMs: Number(form.heartbeatMs),
            offlineTimeoutMs: Number(form.offlineTimeoutMs),
            taskTimeoutMs: Number(form.taskTimeoutMs),
            allowRemote: !!form.allowRemote,
          };
          const body = await apiFetch(API_CONFIG, {
            method: 'POST', body: JSON.stringify(payload),
          });
          // 直接采用服务器 sanitize 后的生效配置，不覆盖任何本地字段。
          setForm({ ...EMPTY_CONFIG, ...(body.config || {}) });
          setMessage(tt('saved'));
          await onSaved();
        } catch (err) {
          setMessage(tt('saveFailed') + ' ' + (err && err.message ? err.message : tt('unknownError')));
        } finally {
          setBusy(false);
        }
      }

      // 集群 ID 生成：时间戳 + 随机串，降低与别人撞名的概率。
      function generateClusterId() {
        const rand = Math.random().toString(36).slice(2, 8);
        const id = 'dsh-' + Date.now().toString(36) + '-' + rand;
        set('group', id);
      }

      async function loadCredentials() {
        try {
          const body = await apiFetch(API_ACTION, { method: 'POST', body: JSON.stringify({ action: 'credentials_get' }) });
          setCredStatus(body.data || null);
        } catch { /* 状态获取失败不阻断界面 */ }
      }
      React.useEffect(() => { loadCredentials(); }, []);

      async function doCredential(action, extra, okMessage, clearInput) {
        setBusy(true);
        setMessage('');
        try {
          const body = await apiFetch(API_ACTION, { method: 'POST', body: JSON.stringify({ action, ...(extra || {}) }) });
          setMessage(okMessage);
          if (clearInput) clearInput();
          await Promise.all([loadCredentials(), onReload()]);
        } catch (err) {
          setMessage(tt('actionFailed').replace('{error}', err && err.message ? err.message : tt('unknownError')));
        } finally {
          setBusy(false);
        }
      }

      return h(Section, { title: tt('network') },
        h('div', { style: { fontSize: '12px', opacity: 0.75 } }, tt('subtitle')),
        h('div', {
          style: {
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px',
          },
        },
          h(Field, {
            label: tt('nodeName'), value: form.nodeName, onChange: (v) => set('nodeName', v),
            ariaLabel: tt('nodeName'),
          }),
          h(Field, {
            label: tt('groupName'), value: form.group, onChange: (v) => set('group', v),
            ariaLabel: tt('groupName'),
          }),
          h('label', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('span', { style: { fontSize: '12px', opacity: 0.8 } }, tt('mode')),
            h('select', {
              'aria-label': tt('mode'),
              value: form.mode,
              onChange: (e) => set('mode', e.target.value),
              style: {
                height: '30px', padding: '0 8px', borderRadius: '8px',
                border: '1px solid ' + C.strokeSecondary,
                background: C.bgSecondary, color: C.fgPrimary, font: 'inherit', fontSize: '12px',
              },
            },
              h('option', { value: 'lan' }, tt('modeLan')),
              h('option', { value: 'relay' }, tt('modeRelay')),
              h('option', { value: 'both' }, tt('modeBoth')),
            ),
          ),
          h(Field, {
            label: tt('peers'), value: form.peers, onChange: (v) => set('peers', v),
            placeholder: 'host1:3080,host2:3080', ariaLabel: tt('peers'),
          }),
        ),
        // 集群身份与安全：GUI 录入密钥与中继，隔离不同人群的集群。
        h('div', {
          style: {
            border: '1px solid ' + C.strokeSecondary, borderRadius: '8px',
            padding: '10px', marginTop: '10px',
          },
        },
          h('strong', { style: { fontSize: '13px' } }, tt('clusterSecurity')),
          h('p', { style: { fontSize: '11px', opacity: 0.8, margin: '4px 0 8px' } }, tt('clusterIntro')),
          h('div', {
            style: { display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' },
          },
            h('div', { style: { flex: '1 1 220px' } },
              h(Field, {
                label: tt('clusterName'), value: form.group, onChange: (v) => set('group', v),
                ariaLabel: tt('clusterName'),
              }),
            ),
            h(Button, { label: tt('genCluster'), onClick: generateClusterId, disabled: busy }),
          ),
          h('div', { style: { fontSize: '11px', opacity: 0.7, margin: '2px 0 8px' } }, tt('clusterNameHint')),
          h('label', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('span', { style: { fontSize: '12px', opacity: 0.8 } }, tt('secretLabel')),
            h('input', {
              type: 'password', 'aria-label': tt('secretLabel'),
              value: secretInput, onChange: (e) => setSecretInput(e.target.value),
              placeholder: tt('secretPlaceholder'),
              style: {
                height: '30px', padding: '0 8px', borderRadius: '8px',
                border: '1px solid ' + C.strokeSecondary,
                background: C.bgSecondary, color: C.fgPrimary, font: 'inherit', fontSize: '12px',
              },
            }),
          ),
          h('div', { style: { fontSize: '11px', opacity: 0.7, margin: '4px 0 8px' } }, tt('secretSecureHint')),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
            h(Button, {
              label: tt('secretSave'), primary: true, disabled: busy || !secretInput.trim(),
              onClick: () => doCredential('secret_set', { value: secretInput }, tt('secretSaved'), () => setSecretInput('')),
            }),
            h(Button, {
              label: tt('secretClear'), disabled: busy,
              onClick: () => doCredential('secret_clear', {}, tt('secretCleared'), null),
            }),
            h('span', { style: { fontSize: '12px', opacity: 0.85 } },
              tt('secretState') + '：' + ((credStatus && credStatus.secret && credStatus.secret.configured) || form.secretConfigured ? tt('secretOn') : tt('secretOff')),
            ),
          ),
          h('label', { style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '10px' } },
            h('span', { style: { fontSize: '12px', opacity: 0.8 } }, tt('relayLabel')),
            h('input', {
              type: 'text', 'aria-label': tt('relayLabel'),
              value: relayInput, onChange: (e) => setRelayInput(e.target.value),
              placeholder: tt('relayPlaceholder'),
              style: {
                height: '30px', padding: '0 8px', borderRadius: '8px',
                border: '1px solid ' + C.strokeSecondary,
                background: C.bgSecondary, color: C.fgPrimary, font: 'inherit', fontSize: '12px',
              },
            }),
          ),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginTop: '6px' } },
            h(Button, {
              label: tt('relaySave'), disabled: busy || !relayInput.trim(),
              onClick: () => doCredential('relay_set', { value: relayInput }, tt('relaySaved'), () => setRelayInput('')),
            }),
            h(Button, {
              label: tt('relayClear'), disabled: busy,
              onClick: () => doCredential('relay_set', { value: '' }, tt('relaySaved'), () => setRelayInput('')),
            }),
            h('span', { style: { fontSize: '12px', opacity: 0.85 } },
              tt('relayState') + '：' + ((credStatus && credStatus.relay && credStatus.relay.configured) || form.relayConfigured ? tt('relayOn') : tt('relayOff')),
            ),
          ),
          credStatus ? h('div', { style: { fontSize: '11px', opacity: 0.7, marginTop: '6px' } },
            tt('credentialsStatus') + '：' + (credStatus.storeAvailable ? tt('storeAvailable') : tt('storeUnavailable')),
          ) : null,
        ),
        h('div', {
          style: { fontSize: '12px', display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '2px' },
        },
          h('span', null,
            tt('secretState') + '：' + (form.secretConfigured ? tt('secretOn') : tt('secretOff')),
          ),
          h('span', null,
            tt('relayState') + '：' + (form.relayConfigured ? tt('relayOn') : tt('relayOff')),
          ),
        ),
        h('details', {
          style: { fontSize: '12px', borderTop: '1px solid ' + C.strokeSecondary, paddingTop: '8px' },
        },
          h('summary', { style: { cursor: 'pointer', opacity: 0.85 } }, tt('advanced')),
          h('div', {
            style: {
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '10px', marginTop: '10px',
            },
          },
            h(Field, {
              label: tt('port'), value: form.port, onChange: (v) => num('port', v),
              type: 'number', ariaLabel: tt('port'),
            }),
            h(Field, {
              label: tt('heartbeat'), value: form.heartbeatMs, onChange: (v) => num('heartbeatMs', v),
              type: 'number', ariaLabel: tt('heartbeat'),
            }),
            h(Field, {
              label: tt('offlineTimeout'), value: form.offlineTimeoutMs,
              onChange: (v) => num('offlineTimeoutMs', v), type: 'number', ariaLabel: tt('offlineTimeout'),
            }),
            h(Field, {
              label: tt('taskTimeout'), value: form.taskTimeoutMs,
              onChange: (v) => num('taskTimeoutMs', v), type: 'number', ariaLabel: tt('taskTimeout'),
            }),
          ),
          h('label', {
            style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', marginTop: '8px' },
          },
            h('input', {
              type: 'checkbox', 'aria-label': tt('allowRemote'),
              checked: !!form.allowRemote,
              onChange: (e) => set('allowRemote', e.target.checked),
            }),
            h('span', null, tt('allowRemote')),
          ),
          h('div', { style: { opacity: 0.75, marginTop: '4px' } },
            h(KV, { label: tt('configSource'), value: (diagnostics || {}).configSource || tt('unknown') }),
            h(KV, { label: tt('dataDir'), value: (diagnostics || {}).dataDir || tt('unknown') }),
          ),
        ),
        numError ? h('div', { role: 'status', style: { fontSize: '12px', color: C.fgAccent } }, numError) : null,
        message ? h('div', { role: 'status', style: { fontSize: '12px', color: C.fgAccent } }, message) : null,
        h('div', { style: { fontSize: '11px', opacity: 0.7 } },
          h('div', null, tt('fieldNote')),
        ),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
          h(Button, {
            label: busy ? tt('saving') : tt('save'), onClick: save, disabled: busy, primary: true,
          }),
          h(Button, { label: tt('load'), onClick: load, disabled: busy }),
          h(Button, { label: tt('refresh'), onClick: onReload, disabled: busy }),
        ),
      );
    }

    // ---------- 主面板 ----------

    function ConfigView(props) {
      const t = (props && typeof props.t === 'function') ? props.t : ((k) => k);
      const tt = tOf(t);
      const [overview, setOverview] = React.useState(null);
      const [config, setConfig] = React.useState(null);
      const [auto, setAuto] = React.useState(true);
      const [refreshing, setRefreshing] = React.useState(false);
      const [error, setError] = React.useState('');
      const [message, setMessage] = React.useState('');
      const [diagnosing, setDiagnosing] = React.useState(false);
      const abortRef = React.useRef(null);
      const inflightRef = React.useRef(0);

      const loadOverview = React.useCallback(async () => {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (controller) abortRef.current = controller;
        inflightRef.current += 1;
        setRefreshing(true);
        try {
          const body = await apiFetch(API_OVERVIEW, controller ? { signal: controller.signal } : undefined);
          setOverview(body.data || null);
          if (body.data && body.data.status && body.data.status.config) {
            setConfig((prev) => {
              const next = { ...EMPTY_CONFIG, ...body.data.status.config };
              if (prev && JSON.stringify(prev) === JSON.stringify(next)) return prev;
              return next;
            });
          }
          setError('');
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          setError(tt('refreshFailed') + ' ' + (err && err.message ? err.message : tt('unknownError')));
        } finally {
          inflightRef.current = Math.max(0, inflightRef.current - 1);
          if (inflightRef.current === 0) {
            abortRef.current = null;
            setRefreshing(false);
          }
        }
      }, [t]);

      const loadConfig = React.useCallback(async () => {
        try {
          const body = await apiFetch(API_CONFIG, { method: 'GET' });
          setConfig({ ...EMPTY_CONFIG, ...(body.config || {}) });
        } catch (err) {
          setError(tt('loadFailed') + ' ' + (err && err.message ? err.message : tt('unknownError')));
        }
      }, [t]);

      React.useEffect(() => {
        loadOverview();
        loadConfig();
        return () => {
          if (abortRef.current) abortRef.current.abort();
          abortRef.current = null;
          inflightRef.current = 0;
        };
      }, [loadOverview, loadConfig]);

      React.useEffect(() => {
        if (!auto) return undefined;
        const id = setInterval(() => { loadOverview(); }, 5000);
        return () => clearInterval(id);
      }, [auto, loadOverview]);

      async function diagnose() {
        setDiagnosing(true);
        setMessage('');
        try {
          await loadOverview();
          await loadConfig();
          setMessage(tt('diagnoseHint'));
        } finally {
          setDiagnosing(false);
        }
      }

      const status = (overview && overview.status) || {};
      const tasks = (overview && overview.tasks) || [];

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: '10px',
          padding: '12px', maxWidth: '880px', font: 'inherit',
          color: C.fgPrimary,
        },
      },
        h('div', {
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
        },
          h('div', null,
            h('h3', { style: { margin: 0, fontSize: '15px' } }, t('title')),
            h('div', { style: { fontSize: '12px', opacity: 0.75, marginTop: '2px' } }, t('subtitle')),
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('label', {
              style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px' },
            },
              h('input', {
                type: 'checkbox', 'aria-label': tt('autoRefresh'),
                checked: auto, onChange: (e) => setAuto(e.target.checked),
              }),
              tt('autoRefresh'),
            ),
            h(Button, {
              label: refreshing ? tt('refreshing') : tt('refresh'),
              onClick: () => loadOverview(), disabled: refreshing,
            }),
          ),
        ),
        error
          ? h('div', {
              role: 'status', 'aria-live': 'polite',
              style: { fontSize: '11px', color: C.fgAccent },
            }, error)
          : null,
        h(Banner, { status: status, tt: tt }),
        h(NodeCard, { status: { ...status, diagnostics: (overview && overview.diagnostics) || (status.diagnostics || {}) }, tt: tt }),
        h(DeviceList, { status: status, tt: tt }),
        h(TaskPanel, { tasks: tasks, tt: tt, onAction: () => loadOverview() }),
        h(SessionPanel, { overview: overview, tt: tt }),
        h(ConfigPanel, {
          config: config, tt: tt,
          diagnostics: (overview && overview.diagnostics) || (status.diagnostics || {}),
          onSaved: () => loadOverview(),
          onReload: () => loadOverview(),
        }),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h(Button, {
            label: diagnosing ? tt('diagnosing') : tt('diagnose'),
            onClick: diagnose, disabled: diagnosing,
          }),
          message ? h('span', { style: { fontSize: '11px', opacity: 0.7 } }, message) : null,
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const off = ctx.locale.register(NS, DICT);
          return () => { if (typeof off === 'function') off(); };
        }, 'dsh-link: config locale');
        const t = ctx.locale.bind(NS);

        // 插件行「配置」入口：key = <包名>#<row id>
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              id: 'dsh-link-config',
              key: '@local/dsh-link#dsh-link',
              order: 10,
              label: () => t('title'),
              inject: () => ({ t }),
            },
            ConfigView,
          ),
        );
      },
    };
  },
});
