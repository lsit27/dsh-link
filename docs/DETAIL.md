![Four DSH nodes connected in a signed mesh](preview.svg)

# DSH Link

Group DSH instances across devices to inspect peer status, exchange messages, dispatch tasks, keep session snapshots and sync collaboration progress.

## Prerequisites

- Install the plugin on every device and use the same `group`.
- Inject the shared secret through an environment variable (`DSH_LINK_SECRET` by default). The value lives only in the environment and process memory; it is never written to config files, the UI or logs.
- Direct mode (`lan`) requires peer `host:port` entries. Relay mode (`relay`) needs an external relay service whose URL comes from an environment variable (`DSH_LINK_RELAY` by default). `both` enables both paths.
- The relay service is not provided by this plugin and must be deployed separately.

## Web GUI panel

The configuration entry on the plugin detail page contains:

1. **Connection banner** — reports "not connected", "configured, waiting for peers", or "connected to N devices" based on configuration and online peer count, using semantic wording plus theme tokens. When disconnected it shows a three-step setup guide. It also displays the local node name, short ID, group, mode and last heartbeat.
2. **Local node card** — node name, short ID, creation time, group, mode, active transports, and diagnostics such as config source, data directory and warnings when present.
3. **Device list** — discovered peers with name, short ID, online/offline badge and last seen time, with a friendly empty state.
4. **Tasks** — subject, status, owner, creation time and result count; create a task with a subject plus a target node ID or `*` for broadcast, and claim/start/complete tasks.
5. **Sessions and collaboration** — session snapshot count and list, collaboration document count, and recent audit entries, with empty states.
6. **Network configuration** — basic fields (node name, group, mode, peers) and collapsible advanced fields (port, heartbeat interval, offline timeout, task timeout, allow remote requests). Secret and relay injection status, config source and data directory are shown for troubleshooting. Save, reload, refresh and diagnose buttons are provided; after saving the panel shows the configuration actually applied by the server.
7. **Auto refresh** — the overview is refetched every 5 seconds by default and can be turned off. Refresh failures show a lightweight notice without blocking other actions.

## Model tool

The `dsh_link` tool exposes:

- `status` / `peers` — local status and discovered nodes.
- `send` — send a message to a node ID or broadcast with `*`.
- `task_create` / `task_list` / `task_get` / `task_claim` / `task_start` / `task_complete` / `task_report` — task collaboration.
- `session_save` / `session_restore` / `session_list` / `session_handoff` — session snapshots and migration.
- `collab_update` / `collab_progress` / `collab_list` / `collab_conflicts` / `collab_audit` — collaboration updates, progress, conflicts and audit.

## Security and limitations

- Messages are HMAC-SHA256 signed; mismatched group or failed verification is rejected. `from + nonce` deduplication and a 1 MiB message limit apply.
- Node identity is a random UUID; no internal address is collected as an identity.
- Data files live under `dsh-link/` in the profile directory with mode 0600.
- Without a shared secret the group runs in open mode; use it only in a trusted loopback/LAN environment.
- TLS termination and certificate rotation on public networks are the deployment's responsibility; business-level conflict merging is up to the caller, while this plugin detects and records conflicts.
