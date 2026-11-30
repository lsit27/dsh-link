/**
 * dsh-link · Client（Web GUI 配置界面）
 *
 * 在插件详情页提供「网络配置」区块，通过同源 /dsh-link/config 读写网络设置。
 * 密钥值永不进入 UI：只显示「是否已从环境变量注入」，环境变量名可配置。
 *
 * 采用 DSH Client 动态模块格式：window.__ModuleLoader__.load({ id, factory })。
 * React 由浏览器模块表提供；只用 --dsw-alias-* 主题令牌。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-link',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'dshLink.config';

    const DICT = {
      en: {
        title: 'Network configuration',
        subtitle: 'Connect this DSH with other devices into one signed group.',
        nodeName: 'Node name',
        group: 'Group',
        mode: 'Network mode',
        modeLan: 'LAN (direct peers)',
        modeRelay: 'Relay',
        modeBoth: 'Both',
        peers: 'Peers (host:port, comma separated)',
        relayEnv: 'Relay URL env var',
        secretEnv: 'Shared-secret env var',
        heartbeat: 'Heartbeat interval (ms)',
        offlineTimeout: 'Offline timeout (ms)',
        taskTimeout: 'Task timeout (ms)',
        allowRemote: 'Allow non-loopback requests',
        secretState: 'Shared secret',
        secretOn: 'Configured from environment',
        secretOff: 'Not set — set the env var to enable signed messaging',
        relayState: 'Relay',
        relayOn: 'Configured from environment',
        relayOff: 'Not set',
        load: 'Load',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved and applied.',
        loadFailed: 'Could not load configuration.',
        saveFailed: 'Could not save configuration.',
        hintSecret: 'Set the secret with an environment variable on every device; it is never shown or stored here.',
        fieldNote: 'Leave node name empty to auto-generate. Changes apply immediately.',
      },
      zh: {
        title: '网络配置',
        subtitle: '把这台 DSH 与其它设备连成一个验签互联组。',
        nodeName: '节点名称',
        group: '组名',
        mode: '组网模式',
        modeLan: '局域网（直连 peers）',
        modeRelay: '中继',
        modeBoth: '两者都用',
        peers: '节点列表（host:port，逗号分隔）',
        relayEnv: '中继地址环境变量名',
        secretEnv: '共享密钥环境变量名',
        heartbeat: '心跳间隔（毫秒）',
        offlineTimeout: '离线判定超时（毫秒）',
        taskTimeout: '任务超时（毫秒）',
        allowRemote: '允许非回环地址请求',
        secretState: '共享密钥',
        secretOn: '已从环境变量注入',
        secretOff: '未设置——请设置环境变量以启用验签通信',
        relayState: '中继',
        relayOn: '已从环境变量注入',
        relayOff: '未设置',
        load: '读取',
        save: '保存',
        saving: '保存中…',
        saved: '已保存并即时生效。',
        loadFailed: '读取配置失败。',
        saveFailed: '保存配置失败。',
        hintSecret: '请在每台设备用环境变量设置密钥；此处不显示、不保存密钥值。',
        fieldNote: '节点名称留空则自动生成。修改后立即生效。',
      },
    };

    const API = '/dsh-link/config';

    async function apiFetch(init) {
      const response = await fetch(API, {
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        ...(init || {}),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.ok === false) {
        const err = new Error(String((body && body.error) || ('HTTP ' + response.status)));
        err.status = response.status;
        throw err;
      }
      return body;
    }

    const EMPTY = {
      nodeName: '', group: 'default', mode: 'lan', peers: '',
      port: 0, heartbeatMs: 15000, offlineTimeoutMs: 45000, taskTimeoutMs: 120000,
      allowRemote: false, secretEnv: 'DSH_LINK_SECRET', relayEnv: 'DSH_LINK_RELAY',
      secretConfigured: false, relayConfigured: false,
    };

    function Field({ label, value, onChange, type, placeholder }) {
      return h('label', {
        style: { display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '10px' },
      },
        h('span', { style: { fontSize: '12px', opacity: 0.8 } }, label),
        h('input', {
          type: type || 'text',
          value: value ?? '',
          placeholder: placeholder || '',
          onChange: (e) => onChange(e.target.value),
          style: {
            height: '30px', padding: '0 8px', borderRadius: '8px',
            border: '1px solid var(--dsw-alias-stroke-secondary, rgba(127,127,127,0.35))',
            background: 'var(--dsw-alias-bg-secondary, transparent)',
            color: 'var(--dsw-alias-fg-primary, inherit)', font: 'inherit',
          },
        }),
      );
    }

    function ConfigView(props) {
      const t = props.t;
      const [form, setForm] = React.useState(EMPTY);
      const [status, setStatus] = React.useState('');
      const [busy, setBusy] = React.useState(false);

      const load = React.useCallback(async () => {
        setBusy(true);
        setStatus('');
        try {
          const body = await apiFetch({ method: 'GET' });
          setForm({ ...EMPTY, ...(body.config || {}) });
        } catch {
          setStatus(t('loadFailed'));
        } finally {
          setBusy(false);
        }
      }, [t]);

      React.useEffect(() => { load(); }, [load]);

      function set(key, value) {
        setForm((prev) => ({ ...prev, [key]: value }));
      }
      function num(key, value) {
        const n = Number(value);
        set(key, Number.isFinite(n) && n >= 0 ? n : 0);
      }

      async function save() {
        setBusy(true);
        setStatus('');
        try {
          const payload = {
            nodeName: form.nodeName, group: form.group, mode: form.mode, peers: form.peers,
            port: Number(form.port) || 0,
            heartbeatMs: Number(form.heartbeatMs) || 15000,
            offlineTimeoutMs: Number(form.offlineTimeoutMs) || 45000,
            taskTimeoutMs: Number(form.taskTimeoutMs) || 120000,
            allowRemote: !!form.allowRemote,
            secretEnv: form.secretEnv, relayEnv: form.relayEnv,
          };
          const body = await apiFetch({ method: 'POST', body: JSON.stringify(payload) });
          setForm({ ...EMPTY, ...(body.config || {}), nodeName: form.nodeName, group: form.group, mode: form.mode, peers: form.peers });
          setStatus(t('saved'));
        } catch {
          setStatus(t('saveFailed'));
        } finally {
          setBusy(false);
        }
      }

      const sel = (key) => (e) => set(key, e.target.value);
      const input = (key) => (v) => set(key, v);

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: '6px',
          padding: '12px', maxWidth: '560px', font: 'inherit',
          color: 'var(--dsw-alias-fg-primary, inherit)',
        },
      },
        h('h3', { style: { margin: '0 0 2px', fontSize: '15px' } }, t('title')),
        h('p', { style: { margin: '0 0 8px', fontSize: '12px', opacity: 0.75 } }, t('subtitle')),
        h(Field, { label: t('nodeName'), value: form.nodeName, onChange: input('nodeName') }),
        h(Field, { label: t('group'), value: form.group, onChange: input('group') }),
        h('label', { style: { display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '10px' } },
          h('span', { style: { fontSize: '12px', opacity: 0.8 } }, t('mode')),
          h('select', {
            value: form.mode, onChange: sel('mode'),
            style: {
              height: '30px', padding: '0 8px', borderRadius: '8px',
              border: '1px solid var(--dsw-alias-stroke-secondary, rgba(127,127,127,0.35))',
              background: 'var(--dsw-alias-bg-secondary, transparent)',
              color: 'var(--dsw-alias-fg-primary, inherit)', font: 'inherit',
            },
          },
            h('option', { value: 'lan' }, t('modeLan')),
            h('option', { value: 'relay' }, t('modeRelay')),
            h('option', { value: 'both' }, t('modeBoth')),
          ),
        ),
        h(Field, { label: t('peers'), value: form.peers, onChange: input('peers'), placeholder: 'host1:port,host2:port' }),
        h(Field, { label: t('relayEnv'), value: form.relayEnv, onChange: input('relayEnv') }),
        h(Field, { label: t('secretEnv'), value: form.secretEnv, onChange: input('secretEnv') }),
        h(Field, { label: t('heartbeat'), value: form.heartbeatMs, onChange: (v) => num('heartbeatMs', v), type: 'number' }),
        h(Field, { label: t('offlineTimeout'), value: form.offlineTimeoutMs, onChange: (v) => num('offlineTimeoutMs', v), type: 'number' }),
        h(Field, { label: t('taskTimeout'), value: form.taskTimeoutMs, onChange: (v) => num('taskTimeoutMs', v), type: 'number' }),
        h('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', fontSize: '13px' },
        },
          h('input', {
            type: 'checkbox', checked: !!form.allowRemote,
            onChange: (e) => set('allowRemote', e.target.checked),
          }),
          h('span', null, t('allowRemote')),
        ),
        h('div', { style: { fontSize: '12px', opacity: 0.8, marginBottom: '4px' } },
          `${t('secretState')}: ${form.secretConfigured ? t('secretOn') : t('secretOff')}`,
        ),
        h('div', { style: { fontSize: '12px', opacity: 0.8, marginBottom: '4px' } },
          `${t('relayState')}: ${form.relayConfigured ? t('relayOn') : t('relayOff')}`,
        ),
        h('p', { style: { fontSize: '11px', opacity: 0.65, margin: '2px 0 8px' } }, t('hintSecret')),
        h('p', { style: { fontSize: '11px', opacity: 0.65, margin: '0 0 8px' } }, t('fieldNote')),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('button', {
            type: 'button', disabled: busy, onClick: save,
            style: {
              height: '30px', padding: '0 14px', borderRadius: '8px', cursor: 'pointer',
              border: '1px solid var(--dsw-alias-stroke-secondary, rgba(127,127,127,0.35))',
              background: 'var(--dsw-alias-bg-accent, rgba(37,123,191,0.18))',
              color: 'var(--dsw-alias-fg-accent, inherit)', font: 'inherit',
            },
          }, busy ? t('saving') : t('save')),
          h('button', {
            type: 'button', disabled: busy, onClick: load,
            style: {
              height: '30px', padding: '0 14px', borderRadius: '8px', cursor: 'pointer',
              border: '1px solid var(--dsw-alias-stroke-secondary, rgba(127,127,127,0.35))',
              background: 'transparent', color: 'var(--dsw-alias-fg-primary, inherit)', font: 'inherit',
            },
          }, t('load')),
          status ? h('span', { style: { fontSize: '12px', opacity: 0.85 } }, status) : null,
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
