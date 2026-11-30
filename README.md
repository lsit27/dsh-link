# dsh-link — 跨设备 DSH 互联协作插件

让部署在不同设备上的多个 DSH 实例组成一个逻辑组（DSH Group），实现相互通信、任务分配、会话保持与协同工作。

## 能力

1. **相互通信**：节点间通过验签信封进行点对点（`to=<nodeId>`）或组播（`to=*`）消息传递。
2. **分配任务**：任务广播、先到先得的认领、状态机流转、广播结果聚合与超时处理。
3. **保持会话**：会话上下文快照持久化、版本号、LWW 冲突解决、断线恢复与受控迁移。
4. **协同工作**：工作项版本同步、基于版本号的冲突检测、审计留痕与进度同步。

## 安装与配置

在每台需要互联的设备上安装本插件，并配置**相同的 `group`**：

- `secretEnv`（默认 `DSH_LINK_SECRET`）：组共享密钥的**环境变量名**。密钥值必须由运行环境注入，禁止写入配置文件。
- `mode`：`lan`（直连 `peers`）、`relay`（经中继）或 `both`。
- `peers`：直连模式下的 `host:port` 列表；`host` 可用主机名或占位符，避免把内网地址写进仓库。
- `relayEnv`（默认 `DSH_LINK_RELAY`）：中继地址的环境变量名。
- `allowRemote`：是否允许非回环地址的直接请求（默认 false）。

密钥注入示例（在 shell 中，勿写入文件）：

```sh
export DSH_LINK_SECRET='<REDACTED>'
```

## 使用

模型通过 `dsh_link` 工具操作，主要 action：

- `status` / `peers`：查看本节点状态与组内节点。
- `send`：发送消息（`to` 指定目标或 `*` 组播）。
- `task_create` / `task_list` / `task_claim` / `task_start` / `task_complete` / `task_report`：任务协作。
- `session_save` / `session_restore` / `session_handoff` / `session_list`：会话保持与迁移。
- `collab_update` / `collab_progress` / `collab_conflicts` / `collab_audit`：协同与冲突审计。

其它节点通过 HTTP 端点收件：`POST /dsh-link/inbox`（验签后分发），`GET /dsh-link/status`（状态快照）。

## 安全与脱敏

- 所有消息用 HMAC-SHA256 签名（`DSH_LINK_SECRET`），验签失败即拒绝；组名不符即拒绝。
- 密钥仅存在于环境变量与进程内存，不落盘、不进日志、不进代码仓库。
- 节点身份为随机 UUID，不采集内网 IP/域名作为身份；示例中的地址均为占位符。
- 以 `from + nonce` 去重，防重放；消息体限制 1 MiB。
- 数据文件写入 profile 目录下的 `dsh-link/`，权限 0600。

## 已知限制（N/A / 需实机验证）

- 中继（`relay`）模式的中继服务本身不由本插件提供，需外部部署；此处为 N/A（需实机/联调环境验证）。
- 跨公网的 TLS 终止、证书轮换由部署环境负责；本插件不内置证书管理。
- 多节点并发冲突的业务层合并策略由调用方决定；本插件负责检测与留痕。
- 未配置 `DSH_LINK_SECRET` 时组处于开放模式，仅限受信任的回环/内网环境使用。
