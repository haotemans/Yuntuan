# Web 聊天接入与消息采集

[Web 聊天渠道索引](README.md) · [独立记忆空间](../core/memory-spaces.md) · [QQ 接入](../adapter-qq/qq.md)

Web 聊天也通过核心的 `ChannelPlugin` 接入，声明图片和视频能力。登录校验与媒体存储仍由 Web 适配器负责，QQ 群管及空间技能不会出现在 Web 会话中。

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

前端显示模型选择、实际输入/输出token、请求/排队耗时和平均速度（统一简写 `t/s`）；“会话信息”抽屉在桌面和手机默认关闭，按需展开。速度为上游返回的输出token除以完整HTTP请求耗时，包含首token等待、不含排队，不声称是流式解码速度。缺失usage时显示未知，不按字符估算token。上下文占用使用该次请求的输入token和该次保存的窗口；用户改设置不重算旧请求，不把整个聊天记录长度当本轮模型上下文。宿主字符预算另列，窗口未知时不显示百分比。

媒体回复按附件真实MIME分别渲染图片或带播放控件的视频，不将视频当图片；媒体接口仍受会话鉴权保护。

输入区和会话抽屉在上下文占用达到 85% 时突出显示。顶栏的「思考强度」显示 Chat 角色的 `reasoning_effort` 档位，回复结束后仍显示当前设置。点击可以在抽屉里查看角色配置入口。默认档由上游决定，角色设置适用于使用该角色的所有会话。思考动画反映消息处理状态，当前会话模型设置只保存模型与上下文窗口。输入框内底部用紧凑状态栏展示最近一次 Chat 的 `t/s`、上下文占用和当前模型，替代可见发送快捷键说明；快捷键行为不变。指标未知显示 `—`，点击指标可打开会话信息。当前模型选择器位于输入框底部，点击向上展开会话模型/窗口设置，左上角仅保留云团标题。未应用的设置单独提示；窄屏状态栏可换行、长模型名省略，发送按钮保持可用。模型切换不重算旧请求的速度和上下文占用。

GitHub Actions 的聊天浏览器回归保存 `chat-ui-screenshots` 产物供桌面、深色和窄屏布局复核，保留7天；截图使用测试数据，不代表真实模型或生产会话验收。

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

当前会话用底色与字重区分。模型设置尚未应用时使用次要文字提示，Router 追踪直接显示动作、原因和耗时。

桌面侧栏和移动端会话抽屉只列出网页聊天。列表、搜索与实时更新只处理 `web-chat_private_` 会话，决策记录按当前会话获取。聊天页不请求外部渠道目录，不显示渠道筛选或只读会话。QQ 官方与 OneBot 的收发、历史数据和记忆库查询保持独立。

网页渠道声明本地会话记录能力。纯文字任务的本地消息与交付回执在同一笔事务提交，图片和视频仍以媒体发送凭据为准。空会话显示云朵插画，小屏优先保留编辑区。

聊天是前端默认落地页，桌面左侧保留五域图标栏，会话侧栏包含新建、搜索、历史和管理控制台入口；桌面可收起，手机以带遮罩的侧栏显示，支持 Escape、焦点回到触发按钮及 Tab 焦点约束。在线状态与发送失败均有文字提示。桌面顶栏提供命令搜索和明暗切换，手机优先显示会话操作。路由默认重定向到 `/chat`，仪表盘保留在 `/dashboard`。

点击输入区的模型名称打开当前会话的 Chat 模型与上下文窗口设置，保存成功后关闭。未应用的更改在输入框旁提示并暂缓发送。切换会话时按会话临时保存输入和模型草稿，离开聊天页后清除。Router / Chat / Agent 编排、调用统计、追踪与记忆入口统一收进“会话信息”抽屉。抽屉复用组件的遮罩、Escape 和焦点恢复行为。

消息正文与输入框共享居中的最大768px内容宽度；用户消息为浅中性色气泡，机器人回复无外框。底部圆角输入框随文字增长（最大200px），保留 Enter 发送、Shift+Enter 换行和输入法组合输入保护；空会话将欢迎语和输入框居中。生成后输入框下方显示简短 `t/s` 与已知窗口占用，点击可查看完整统计。支持浅色/深色、移动端动态视口和安全区。实现见 [Chat.tsx](../../../webui-frontend/src/native/Chat.tsx) 与 [App.tsx](../../../webui-frontend/App.tsx)。

NSH 管理会话列表、搜索、顶栏、移动抽屉和错误提示。聊天数据和媒体流模块仅在挂载聊天控件时加载，切页后到达的加载结果不会启动会话。[会话宿主](../../../webui-frontend/src/native/chat-session.js) 在当前会话收到第一条事件时立即请求增量，短时间内的后续事件合并补读。回读最近 50 条及未完成消息，按实际消息编号处理跨会话的编号空隙。正常顺序回读直接比较重叠行，保留未变化的消息对象。仅尾部追加且调用指标未变时，只创建新增的消息节点。乱序、补录、回执变化或滚动窗口淘汰时按编号合并与复用。切换会话取消旧请求，离开页面后释放订阅、定时器和本页草稿。

聊天侧栏和空会话中的小头像复用 NSH 打包时生成的应用图标，避免为 30 和 52 像素的展示位解码原图。

[消息流控件](../../../webui-frontend/src/native/chat-stream.js) 仅保留最近 300 条，按消息编号复用 DOM。回执变化时保留未改变的媒体节点，滚动跟随最新编号。[聊天输入区](../../../webui-frontend/src/native/ChatComposer.tsx) 由 NSH 管理发送按钮、模型选择、上下文窗口、统计和会话信息抽屉。[浏览器控件](../../../webui-frontend/src/native/chat-host.js) 使用原生多行文本框处理输入法组合输入、选区、自动测高和发送后聚焦。输入草稿、消息正文和媒体凭据保留在浏览器宿主内。

## 边界与未验收项

- `model_ready=false`（Decision 或 BotChat 角色未配置）时消息仍会入库，但不会产生回复，界面需明确提示。
- 媒体只支持上述格式与大小；超出或格式未知时该条回复按发送失败处理，不做静默降级。
- 自动化验证使用模拟渠道/API：渠道单测覆盖原生空间登记、事件发布、会话与增量消息、发送出口校验、媒体落盘与关联、数据目录外文件与未知格式拒绝；HTTP 回归覆盖鉴权、参数校验、会话往返、媒体接口鉴权与 404、渠道状态；浏览器覆盖 300 条窗口滚动、回执更新与媒体复用、收发、模型保存与统计、浅深色布局、空会话、侧栏焦点、手机窄屏和输入框增长。移动端还检查视口从 844 像素缩至 500 像素时发送按钮仍可见，恢复高度后按钮随输入区回到底部。模拟指标不能证明真实模型速度；真实模型回聊与长会话表现需单独验收。

## 对应实现（本页负责的主源码）

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/src/chat_api.rs`](../../../crates/webui/src/chat_api.rs)
- [`webui-frontend/src/native/Chat.tsx`](../../../webui-frontend/src/native/Chat.tsx)
- [`webui-frontend/src/native/ChatComposer.tsx`](../../../webui-frontend/src/native/ChatComposer.tsx)

## 验证入口

- [`crates/adapter-webchat/src/lib.rs`](../../../crates/adapter-webchat/src/lib.rs)
- [`crates/webui/tests/chat_api.rs`](../../../crates/webui/tests/chat_api.rs)
- [`webui-frontend/tests/chat-flow.spec.js`](../../../webui-frontend/tests/chat-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

聊天页沿用[共享工作空间规范](../webui/admin-ui.md#共享工作空间界面)的明暗模式，欢迎语是二级标题，顶栏“云团”为唯一可聚焦主标题，支持跳过导航。模型选择、t/s 和上下文统计继续放在输入区，右侧保留按需打开的详情；消息、会话与模型 API 不变。`chat-flow.spec.js` 增加系统主题切换及标题/键盘入口回归，编译和浏览器执行均在 GitHub Actions。

## 发图片给云团

网页聊天可选取、粘贴或拖入最多 3 张图片。预览按发送顺序编号，移除单张后重新编号。发送失败保留原草稿。选图使用 [NSH 权限清单](../../../webui-frontend/nsh.json) 中的 `chat.pickImage`。窄屏收起模型选择器的固定前缀，保留可读的模型名称和完整的无障碍标签。图片与文本草稿按会话分开，仅在提交时读取图片内容。已登录的 `POST /api/chat/send` 接受单张 `image_base64` 或数组 `images_base64`，两种格式互斥。支持纯图片及带问题发送，PNG、JPEG、WebP 和 GIF 合计最多 8 MiB。服务端限制解码资源，提取一帧，清除原文件元数据。压缩后可保留长边最多 2560 像素的截图，超出 2 MiB 则缩小，首次模型观察长边最多 1024 像素。只接受图片内容，不接受客户端 URL 或文件路径。

图片沿用 30 天的受管媒体存储。先验证全部图片，再在同一事务登记消息、各张媒体编号、序号和 `message_images`。写入失败会清理该次新建的文件。旧单图记录视作第 1 张。模型读取绑定到本条消息的本地像素。页面通过受保护的媒体接口查看图片。识图与文字复用详见[图片引用](../core/memory.md#临时图片与引用)。会话信息显示直接短答标记、决策耗时和按消息时间戳计算的首条响应时间。[浏览器测试](../../../webui-frontend/tests/chat-flow.spec.js)模拟上传交互，[接口测试](../../../crates/webui/tests/chat_api.rs)检查格式拒绝、入库与鉴权读取，并验证[决策追踪](../webui/admin-ui.md)的耗时和复看记录仅来自对应会话。

网页聊天的图片复看沿用[原图和提问校验](../core/memory.md#多图与局部复看)。[接口回归](../../../crates/webui/tests/chat_api.rs)检查追踪只显示匹配本会话的失败原因，已有成功记录的请求不再标注失败。同一原消息的多次判断按事件顺序关联恢复记录，分页后仍区分先后。
