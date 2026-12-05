# Web 聊天接入与消息采集

[Web 聊天渠道索引](README.md) · [独立记忆空间](../core/memory-spaces.md) · [QQ 接入](../adapter-qq/qq.md)

## 当前契约

`yuantuan-adapter-webchat` 是与 OneBot、QQ 官方机器人并列的第三个渠道适配器，核心层只看到 `web-chat_private_<session>` 这种带前缀的 `chat_id` 与 `web-chat_user_admin` 人物标识，不含任何 QQ 标识。渠道标识 `web_chat`、前缀 `web-chat_` 与会话 ID 工具都由本适配器持有，`WebChat::new` 向核心渠道注册表登记前缀；核心层不内置任何渠道常量。渠道不实现判断、记忆或分泡逻辑：用户发言落 `messages` 并发布 `MessageReceived`，机器人回复仍由[回复引擎](../core/replies.md)分泡后经本渠道的发送出口返回。

- 会话：`web_chat_sessions(chat_id,title,created_at,updated_at)` 登记标题与时间；会话 ID 为 16 位小写十六进制，标题为空时用首条用户消息前 40 字补齐。
- 记忆与关系：每条会话在消息事务内调用 `memory::spaces::register_source(&mut tx, "web_chat", chat_id, "private", "web-chat_user_admin")`，因此记忆、画像、关系网都落在独立的 `web_chat` 空间，与 OneBot / QQ 官方互不可见。
- 发送出口：只接受 `platform_reply.platform == "web_chat"` 且 `SendOperation::Message`；正文由回复引擎在发送成功后落库（`sender_pid='self'`），渠道本身不重复写库。
- 媒体附件：`image` / `video` 段在发送时复制到 `<data>/chat-media/`，按合成平台消息编号（`-(1e12 + 首行 id)`）写入 `web_chat_media`，并在回执中返回 `message_id` / `platform_message_id`，回复引擎据此确认送达并把编号落到 `messages.external_msg_id`。只接受数据目录内的普通文件或内联 base64，单个上限 16MiB；图片限 PNG/JPEG/GIF/WebP，视频限 MP4/WebM。附件保留 30 天，新建会话时清理过期文件。
- 状态：`PlatformStatus { id: "web_chat", state: "online", account: "panel" }`，随 `/api/platforms` 一起返回。

实现入口：[lib.rs](../../../crates/adapter-webchat/src/lib.rs)；HTTP 入口：[chat_api.rs](../../../crates/webui/src/chat_api.rs)；结构迁移：[native_channels_v27.sql](../../../crates/core/src/db/native_channels_v27.sql)。

## 接口

聊天工作台新增 `GET /api/chat/runtime?chat_id=`，返回该会话的 Chat 覆盖设置、无凭据的已配置模型目录、Router / Chat / Agent 默认绑定、最近50条成功调用指标和宿主字符预算。`PUT /api/chat/model {chat_id,selection:{provider,model,context_window}|null}` 仅修改当前已有 Web 会话的 Chat 选择；null 恢复默认，不改全局配置或其他渠道。窗口可留空，指定时范围16384至2097152；只能选择已配置且凭据可用的模型。保存和读取均受管理员鉴权，会话不存在返回404。

前端显示模型选择、实际输入/输出token、请求/排队耗时和平均 token/s；右侧面板在手机上可展开、关闭。速度为上游返回的输出token除以完整HTTP请求耗时，包含首token等待、不含排队，不声称是流式解码速度。缺失usage时显示未知，不按字符估算token。上下文占用使用该次请求的输入token和该次保存的窗口；用户改设置不重算旧请求，不把整个聊天记录长度当本轮模型上下文。宿主字符预算另列，窗口未知时不显示百分比。

媒体回复按附件真实MIME分别渲染图片或带播放控件的视频，不将视频当图片；媒体接口仍受会话鉴权保护。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/chat/sessions` | 会话列表：标题、创建/更新时间、消息数、最后一条预览 |
| POST | `/api/chat/sessions` | 新建会话，可选 `title`（≤60 字） |
| GET | `/api/chat/messages?chat_id=&after_id=&limit=` | 增量消息（`after_id` 之后，`limit` 1..200），含 `sender`（`user`/`bot`）、`state`、`images`（含 `/api/chat/media/{id}`） |
| POST | `/api/chat/send` | 用户发言：`{chat_id,text}`，正文 1..4000 字；会话不存在返回 404 |
| GET | `/api/chat/media/{id}` | 读取媒体附件；接受 Bearer 头或 `token` 查询参数（`<img src>` 只能走查询参数） |
| GET | `/api/chat/status` | 渠道状态与 `model_ready`（Decision 与 BotChat 角色是否都已配置） |

全部接口沿用管理员会话鉴权；渠道未接入时返回 503。聊天界面通过 `/ws` 的 `MessageReceived` / `DecisionMade` / `BubbleSent` / `RuntimeFailure` 事件触发增量刷新。

## 界面

聊天是前端默认落地页：左侧导航 + 会话列表、中间对话区、右侧可折叠上下文面板，管理页面共用同一外壳与设计 token。实现见 [Chat.vue](../../../webui-frontend/src/views/Chat.vue) 与 [App.vue](../../../webui-frontend/src/App.vue)，路由默认重定向到 `/chat`，原仪表盘保留在 `/dashboard`。

## 边界与未验收项

- `model_ready=false`（Decision 或 BotChat 角色未配置）时消息仍会入库，但不会产生回复，界面需明确提示。
- 媒体只支持上述格式与大小；超出或格式未知时该条回复按发送失败处理，不做静默降级。
- 已实现的验证为模拟测试：渠道单测覆盖原生空间登记、事件发布、会话与增量消息、发送出口校验、媒体落盘与关联、数据目录外文件与未知格式拒绝；HTTP 回归覆盖鉴权、参数校验、会话往返、媒体接口鉴权与 404、渠道状态；浏览器测试覆盖默认落地页与收发流程。真实模型回聊、真实部署环境与长会话表现需在目标环境单独验收。

## 对应实现（本页负责的主源码）

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/src/chat_api.rs`](../../../crates/webui/src/chat_api.rs)
- [`webui-frontend/src/views/Chat.vue`](../../../webui-frontend/src/views/Chat.vue)

## 验证入口

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/tests/chat_api.rs`](../../../crates/webui/tests/chat_api.rs)
- [`webui-frontend/tests/chat-flow.spec.js`](../../../webui-frontend/tests/chat-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。
