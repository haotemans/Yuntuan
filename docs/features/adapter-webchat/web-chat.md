# Web 聊天接入与消息采集

[Web 聊天渠道索引](README.md) · [独立记忆空间](../core/memory-spaces.md) · [QQ 接入](../adapter-qq/qq.md)

## 当前契约

`yuantuan-adapter-webchat` 是与 OneBot、QQ 官方机器人并列的第三个渠道适配器，核心层只看到 `web-chat_private_<session>` 这种带前缀的 `chat_id` 与 `web-chat_user_admin` 人物标识，不含任何 QQ 标识。渠道标识 `web_chat`、前缀 `web-chat_` 与会话 ID 工具都由本适配器持有，`WebChat::new` 向核心渠道注册表登记前缀；核心层不内置任何渠道常量。渠道不实现判断、记忆或分泡逻辑：用户发言落 `messages` 并发布 `MessageReceived`，机器人回复仍由[回复引擎](../core/replies.md)分泡后经本渠道的发送出口返回。

- 会话：`web_chat_sessions(chat_id,title,created_at,updated_at)` 登记标题与时间；会话 ID 为 16 位小写十六进制，标题为空时用首条用户消息前 40 字补齐。
- 记忆与关系：每条会话在消息事务内调用 `memory::spaces::register_source(&mut tx, "web_chat", chat_id, "private", "web-chat_user_admin")`，因此记忆、画像、关系网都落在独立的 `web_chat` 空间，与 OneBot / QQ 官方互不可见。
- 发送出口：只接受 `platform_reply.platform == "web_chat"` 且 `SendOperation::Message`；正文由回复引擎在发送成功后落库（`sender_pid='self'`），渠道本身不重复写库。图片/视频段只做计数，当前以文本占位（如「（图片）」）呈现，不承诺媒体送达。
- 状态：`PlatformStatus { id: "web_chat", state: "online", account: "panel" }`，随 `/api/platforms` 一起返回。

实现入口：[lib.rs](../../../crates/adapter-webchat/src/lib.rs)；HTTP 入口：[chat_api.rs](../../../crates/webui/src/chat_api.rs)；结构迁移：[native_channels_v27.sql](../../../crates/core/src/db/native_channels_v27.sql)。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/chat/sessions` | 会话列表：标题、创建/更新时间、消息数、最后一条预览 |
| POST | `/api/chat/sessions` | 新建会话，可选 `title`（≤60 字） |
| GET | `/api/chat/messages?chat_id=&after_id=&limit=` | 增量消息（`after_id` 之后，`limit` 1..200），含 `sender`（`user`/`bot`）、`state`、`images` |
| POST | `/api/chat/send` | 用户发言：`{chat_id,text}`，正文 1..4000 字；会话不存在返回 404 |
| GET | `/api/chat/status` | 渠道状态与 `model_ready`（Decision 与 BotChat 角色是否都已配置） |

全部接口沿用管理员会话鉴权；渠道未接入时返回 503。聊天界面通过 `/ws` 的 `MessageReceived` / `DecisionMade` / `BubbleSent` / `RuntimeFailure` 事件触发增量刷新。

## 界面

聊天是前端默认落地页：左侧导航 + 会话列表、中间对话区、右侧可折叠上下文面板，管理页面共用同一外壳与设计 token。实现见 [Chat.vue](../../../webui-frontend/src/views/Chat.vue) 与 [App.vue](../../../webui-frontend/src/App.vue)，路由默认重定向到 `/chat`，原仪表盘保留在 `/dashboard`。

## 边界与未验收项

- 当前只支持文本气泡；媒体段不会作为图片送达，属于已知限制。
- `model_ready=false`（Decision 或 BotChat 角色未配置）时消息仍会入库，但不会产生回复，界面需明确提示。
- 已实现的验证为模拟测试：渠道单测覆盖原生空间登记、事件发布、会话与增量消息、发送出口校验；HTTP 回归覆盖鉴权、参数校验、会话往返与渠道状态；浏览器测试覆盖默认落地页与收发流程。真实模型回聊、真实部署环境与长会话表现需在目标环境单独验收。

## 对应实现（本页负责的主源码）

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/src/chat_api.rs`](../../../crates/webui/src/chat_api.rs)
- [`webui-frontend/src/views/Chat.vue`](../../../webui-frontend/src/views/Chat.vue)

## 验证入口

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/tests/chat_api.rs`](../../../crates/webui/tests/chat_api.rs)
- [`webui-frontend/tests/chat-flow.spec.js`](../../../webui-frontend/tests/chat-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。
