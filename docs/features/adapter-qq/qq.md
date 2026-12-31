# QQ 接入与消息采集

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已接入（需真实 QQ 验收）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> OneBot 11 反向 WebSocket、QQ 官方机器人网关、平台配置与发送回执。

[OneBotChannel 与 OfficialChannel](../../../crates/adapter-qq/src/channels.rs) 分别提供发送、状态和协议服务。两者共享[渠道注册接口](../../../crates/core/src/platform.rs)。OneBot 的数字群号与 `dm_<QQ号>` 私聊均解析为同一通道，官方会话按其前缀路由。

[官方群接口](../../../crates/adapter-qq/src/official/group.rs)从会话确定 AppID 和群，校验成员、引用及申请来源。[鸿雁](../extensions/plugins/qq.md)负责命令和开关。群提醒从原始消息读取发送者，仅在单附件确认后另发 Markdown，依赖平台权限。模拟服务测试不能证明线上授权。

## 实际行为

平台接入页按渠道展示连接状态和运行账号。点「接入设置」在右侧分别编辑地址及凭据，关闭抽屉清除未保存的密钥并保留当前页其他草稿。保存只应用当前渠道的更改。

渠道前缀与 `PlatformStatus` 类型统一由 plugin-api 提供，核心 `platform` 重导出旧接口，适配器登记入口不变。ToolCtx 读取同一渠道注册表，未知渠道不再当作 OneBot。QQ 官方和 OneBot 状态也在插件目录 `channels` 中展示，实际配置与重启要求不变，见[扩展宿主](../extensions/host.md)。

两种 QQ 适配器在消息摄取事务内调用核心[记忆空间接口](../core/memory-spaces.md)，分别登记 `onebot`、`qq_official` 的会话及实际发送者。存储、画像、关系网与来源校验由核心模块负责；适配器不复制记忆算法。旧库分别迁入两空间后独立更新，取代下文历史跨通道实时共享方式；本轮不新增 QQ号/OpenID 绑定。

当前关系网仅使用各渠道原生人物和关系，不再复用未匹配的跨渠道关系副本。官方消息若提供 `author.avatar`，摄取事务将通过校验的 HTTPS 腾讯头像地址保存到 `person_avatars`，Web 记忆人物、记录作者和图谱共同读取；支持 `//` 地址规范化，拒绝非HTTPS、凭据、异常端口和伪造域名。缺字段不清空、迟到事件不覆盖较新值。该实现使用事件真实返回的地址，不把 OpenID 当QQ号拼接头像，也不承诺平台一定返回所有人的头像或可以批量回取旧头像。测试使用模拟事件，真实字段到达及图片可达性需在服务上单独核对。

- NapCat 作为 QQ 协议端，攸宁监听反向 WebSocket；收到消息后解析 text、at、reply、image 段，写入 SQLite 并发布事件。
- 发送者的机器人/系统判定随原消息在同一事务保存，周期补读和重启恢复继续遵守原始过滤结果。
- 图片消息保存原消息与图片来源关联，供定向视觉观察、引用复用与表情采集使用；普通聊天刷图不自动触发定向识图。
- 视觉理解由核心层按请求类型和成本限制调用 BotChat；适配层只提供消息原始关联，保留真实 @ 对象，不能把截图内的昵称当协议身份。
- WebUI 的「平台接入」页按接入通道并列显示 OneBot 11 与 QQ 官方机器人的运行状态和配置。两条通道可独立启用，状态以宿主探针为准。

好友与入群 `request` 事件校验登录账号、申请人及类型后先去重落库，再发布观察事件；不混入聊天消息、画像或普通对话提示。握手期按事件自身账号暂存，后续审核仍绑定真实登录QQ；申请处理和权限约束见[主理人](../extensions/plugins/moderator.md)。

OneBot 在登录握手后接收 NapCat 的 `notice/notify/poke`。事件账号和被戳对象都须匹配已登录的机器人账号，发起者须是其他用户。群聊使用群号和发起人，私聊使用对端 QQ，并核对可用的 `sender_id`。群聊和私聊回应规则见[会话调度](../core/conversation.md)。QQ 官方机器人公开的事件订阅列表未列出戳一戳。参见[官方事件订阅文档](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/interface-framework/event-emit.html#事件订阅intents)。

戳一戳回归使用模拟 NapCat WebSocket 和发送回执，覆盖群聊、私聊、其他目标、自身发起和重复通知。真实 QQ 客户端收发仍需验收。

## 主人验证消息

「平台接入」的「验证主人账号」跳转到[主人验证](../runtime/management.md#主人验证)。[OneBot 拦截器](../../../crates/adapter-qq/src/verification.rs)只让通过令牌认证并完成握手的当前连接提交好友私聊指令，核对登录号、发送人、消息类型和纯文本段。官方适配器从 C2C 或群 @ 事件取得 AppID 和对应的 OpenID，分别验证私聊和群身份。保留指令在聊天入库、事件广播和模型处理之前结束，不通过历史消息推断主人。

官方私聊可以接收[控制台登录验证码](../webui/admin-ui.md#qq-验证码登录)。该入口限定当前应用的私聊和固定文本，收到平台消息回执才允许兑换。适配器模拟回归覆盖目标校验、纯文本消息、引用、群身份隔离及聊天记录中无验证指令。平台受理与手机收到消息需要分别核实。

## NapCat 登录恢复与扫码提醒

OneBot 反向 WebSocket 由 NapCat 拨入。连续 20 秒没有帧时云团发送 Ping，再等 10 秒仍无响应会放弃旧连接，让客户端重新拨入。新连接握手成功后，旧连接的迟到回执仍可结算，旧连接关闭不会清除新的发送端。

快速登录优先使用 NapCat 已保存的授权。额外的登录检查默认关闭。启用步骤如下。

1. 在 NapCat WebUI 把当前已授权账号设为自动登录账号，启用 WebSocket 客户端的断线重连。确认应用容器能在私有网络访问 `http://napcat:6099`。检查任务使用支持 `CheckLoginStatus` 登录阶段及快速登录接口的版本，禁止重定向及环境代理。需要二次验证时由用户在管理页完成。
2. 从接收人的官方 Bot 私聊核对应用和发送者身份，可让本人在该私聊使用 `/我的身份`。只接受当前应用的 `qq-official_user_<AppID>_<OpenID>`。群身份、OneBot QQ 号和其他应用身份都不能作为目标。绑定只用于这项提醒，不修改主人、插件权限或记忆。
3. 在宿主机仓库外创建仅应用用户可读的 JSON 文件（权限 `0600` 或 `0400`）。三个字段均为字符串。将 `uin` 设为 NapCat 机器人 QQ 号，`notify` 设为上一步的私聊身份，`webui_hash` 设为 NapCat WebUI 按登录协议使用的 SHA-256 十六进制值（对 WebUI Token 拼接 `.napcat` 后的 UTF-8 字节计算）。该值可用于登录，按密钥保管。仅向 `yuantuan` 的 volumes 添加 `/宿主机私密目录/napcat-recovery.json:/run/secrets/napcat-recovery.json:ro`。不要挂载整个 NapCat 配置目录。

云团每 30 秒检查一次。连续三次处于明确未登录状态才考虑恢复。只对预设账号、且快速登录列表确认可用时补试一次，之后至少等 60 秒。临时离线、初始化、扫码待确认、接口不可用、账号不符或仅有 WebSocket 中断均不会触发扫码通知。只有确认持续等待扫码并再次核对状态后，才通过[官方单聊接口](https://bot.q.qq.com/wiki/develop/api-v2/autogen/api/v2_users_user_openid_messages.post.html)发送固定文字。内容不含登录二维码、凭据或账号。接收人须允许主动消息，投递还受[平台规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)约束。

恢复尝试与提醒结果写入 `state_kv`，重启沿用记录。发送前先登记，同一轮掉线只发送一次已确认的提醒。明确拒绝时沿用官方客户端的令牌刷新与限流规则，仍失败则在至少 5 分钟后复核并补试一次。结果不明不重发。连续三次在线并核对账号后解除本轮去重。模拟接口回归不代表真实扫码或 QQ 客户端送达。

## 边界

- 只声明当前 QQ 接入，桌面、多平台适配器仍属规划；群管理权限检查另见[群管理插件](../extensions/plugins/moderator.md)。
- 普通文件附件仍需 NapCat 能读取路径，库存表情使用 base64；图片结合服务器返回的消息 ID、序号、目标、发送者和媒体段核验，回执不明确时保持待确认，不盲目重复发送。
- 相关实现规则见[信息流参考](../../reference/message-flow-rules.md)和[ADR-0001](../../adr/0001-napcat-as-qq-protocol-endpoint.md)。

## QQ 官方机器人

在 [QQ 开放平台](https://q.qq.com/)创建机器人，并开通单聊及群 @ 事件。将 AppID、AppSecret 填入「平台接入 → QQ 官方机器人」，启用后保存并重启云团。开放平台要求 IP 白名单时，填入运行云团的服务器公网出口 IP。未发布的机器人需使用配置的沙箱成员和群聊。

配置存于主配置文件的 `[qq_official]`，默认关闭。管理面板只显示密钥是否已保存，留空保留原值。云团从 `api.bot.qq.com` 获取令牌和网关地址，主动连接安全 WebSocket，支持新旧官方网关域名。收到 READY 或 RESUMED 后显示已连接；断线时退避并尝试续接。协议见 [腾讯 WebSocket 文档](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html)。

接收 `C2C_MESSAGE_CREATE`、`GROUP_AT_MESSAGE_CREATE`，以及群侧授权后的 `GROUP_MESSAGE_CREATE`。全量事件由官方 `mentions.is_you` 标记判定是否 @ 当前机器人，普通消息按现有群聊策略参与决策和记忆。可识别的图片交给现有视觉链路。`GROUP_MSG_RECEIVE` / `GROUP_MSG_REJECT`（群管理员开启/关闭「接收所有消息」）与 `GROUP_ADD_ROBOT` / `GROUP_DEL_ROBOT`（机器人加入/移出群聊）只更新渠道状态说明并记录日志，不入库消息。回复通过官方 API 被动发送文字、单张图片或单个 MP4（可附文字），两种场景均在 60 分钟内，默认群聊每条最多 5 次、单聊最多 4 次，暂按标准群额度执行。回复使用原通道、原会话的锚点。明确被拒绝的发送（HTTP 401 令牌失效、HTTP 429 限流）会按 `Retry-After`（最多 3 秒）换令牌或等待后重试一次；5xx 等送达状态不明的响应只标记待确认，绝不重发。不同事件类型重复派发按账号和原始消息 ID 去重，发送序号先持久化。主动单聊只用于固定扫码提醒和已开通的控制台验证码。普通回复不开放任意主动推送。详见 [全量群消息](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html) 和 [发送规则](https://bot.q.qq.com/wiki/develop/api-v2/server-inter/message/overview.html)。

两条通道不再共享记忆库：记忆、画像与关系网按渠道隔离在各自的记忆空间，QQ 官方用户不会与 OneBot QQ 人物合并。旧配置的 `[qq_official.memory_links]`（OpenID = QQ 号）已废弃，字段仅保留解析兼容，值被忽略并在启动时告警。人物记忆的读取规则详见[记忆库](../core/memory.md)与[独立记忆空间](../core/memory-spaces.md)。

验证覆盖模拟官方网关及重复事件、SQLite 与模拟回复接口、跨通道历史记忆的范围限制，以及面板两套配置的独立提交。真实账号权限、网络和 QQ 客户端收发仍需在目标环境验收。

## 面板交互

[渠道账](../webui/admin-ui.md#能力账本)分别展示 OneBot 和 QQ 官方机器人的协议声明、连接状态及任务交付回执。群管理和空间动态只在 OneBot 协议下声明，能否执行仍取决于账号和会话授权。

平台接入使用 NSH 输入框、开关与独立的渠道草稿。页面定期刷新连接状态，保存一个渠道时保留另一个渠道的草稿。宿主读取最新配置后仅修改目标渠道，已有凭据只返回是否设置。

## 对应实现（本页负责的主源码）

- [`crates/adapter-qq/src/channels.rs`](../../../crates/adapter-qq/src/channels.rs)
- [`crates/adapter-qq/src/client.rs`](../../../crates/adapter-qq/src/client.rs)
- [`crates/adapter-qq/src/delivery.rs`](../../../crates/adapter-qq/src/delivery.rs)
- [`crates/adapter-qq/src/ingest.rs`](../../../crates/adapter-qq/src/ingest.rs)
- [`crates/adapter-qq/src/lib.rs`](../../../crates/adapter-qq/src/lib.rs)
- [`crates/adapter-qq/src/official.rs`](../../../crates/adapter-qq/src/official.rs)
- [`crates/adapter-qq/src/official/gateway.rs`](../../../crates/adapter-qq/src/official/gateway.rs)
- [`crates/adapter-qq/src/official/group.rs`](../../../crates/adapter-qq/src/official/group.rs)
- [`crates/adapter-qq/src/official/ingest.rs`](../../../crates/adapter-qq/src/official/ingest.rs)
- [`crates/adapter-qq/src/official/media.rs`](../../../crates/adapter-qq/src/official/media.rs)
- [`crates/adapter-qq/src/official/video.rs`](../../../crates/adapter-qq/src/official/video.rs)
- [`crates/adapter-qq/src/platform.rs`](../../../crates/adapter-qq/src/platform.rs)
- [`crates/adapter-qq/src/recovery.rs`](../../../crates/adapter-qq/src/recovery.rs)
- [`crates/adapter-qq/src/recovery/webui.rs`](../../../crates/adapter-qq/src/recovery/webui.rs)
- [`crates/adapter-qq/src/server.rs`](../../../crates/adapter-qq/src/server.rs)
- [`crates/core/src/platform.rs`](../../../crates/core/src/platform.rs)
- [`webui-frontend/src/native/Platform.tsx`](../../../webui-frontend/src/native/Platform.tsx)

## 验证入口

- [`crates/adapter-qq/tests/ingest.rs`](../../../crates/adapter-qq/tests/ingest.rs)
- [`crates/adapter-qq/tests/reply.rs`](../../../crates/adapter-qq/tests/reply.rs)
- [`crates/adapter-qq/tests/delayed_delivery.rs`](../../../crates/adapter-qq/tests/delayed_delivery.rs)
- [`crates/adapter-qq/src/official/tests.rs`](../../../crates/adapter-qq/src/official/tests.rs)
- [`crates/adapter-qq/src/recovery/tests.rs`](../../../crates/adapter-qq/src/recovery/tests.rs) 覆盖登录状态字段缺失、确认扫码、账号变更、快速登录、跨重启去重和官方接口拒绝或缺少回执。
- [`crates/webui/tests/config_hot.rs`](../../../crates/webui/tests/config_hot.rs)
- [`webui-frontend/tests/platforms-flow.spec.js`](../../../webui-frontend/tests/platforms-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。


QQ空间通过装配层注入受限服务并复用现有NapcatSender，不导出QQ登录凭据。`send_qzone_msg` 使用90秒回执等待，兼容图片数组为字符串的原生接口；普通非媒体动作预算不变。账号、图片和发布回执规则见[QQ空间](../extensions/plugins/qzone.md)，不将QQ连接成功当作说说已经发布。

## 渠道归属与配置归属

渠道标识（`onebot` / `qq_official`）、会话前缀 `qq-official_`、OpenID 校验与人物标识拼装、`[qq_official]` 配置类型全部由适配器持有（[`platform.rs`](../../../crates/adapter-qq/src/platform.rs)）；`OfficialQq::new` 向核心渠道注册表登记前缀，核心层不再内置任何 QQ 常量、配置或类型。戳一戳由适配器构造会话与人物标识后发布渠道中立的 `Poked` 事件，核心不生成任何渠道特有的 ID。

OneBot 传输层通过 [`onebot_gateway`](../../../crates/adapter-qq/src/client.rs) 实现 `ProtocolGateway`，QQ 官方机器人通过 [`official_gateway`](../../../crates/adapter-qq/src/official.rs) 实现 `ProtocolGateway`，共同注册到 `ServiceRegistry` 供平台插件调用；[`avatar_resolver`](../../../crates/adapter-qq/src/lib.rs) 为核心记忆库注入 QQ 头像解析接口。核心只提供按已登记前缀判定渠道的 [`platform.rs`](../../../crates/core/src/platform.rs) 注册表。跨渠道身份关联已在 V27 移除。NapCat 动态 `SharedToken` 已下沉回 [`client.rs`](../../../crates/adapter-qq/src/client.rs)，不再由核心 `core` 持有 `napcat_slot`。

## 官方图片、表情与视频回复

适配层接收文字和至多一个媒体附件，先完整预检再调用接口。库存表情的 base64、NAI 等插件本地图片、任务结果单张图片共用同一路径。单图上限8MiB，接受 PNG/JPEG/GIF/WebP 文件签名；GIF保留原始字节，不转换为静态首帧。腾讯侧格式、大小和审核限制仍以接口返回为准，上传成功不等于客户端可见或动画播放成功。单消息多附件、合并转发等在发送前拒绝。

本地 file URL 必须解析到当前数据库父目录（data）内的普通文件，拒绝符号链接逃逸；不下载工具参数中的任意远端 URL。图片和小于 5 MiB 的视频以纯 base64 file_data 调用同类型目标的 POST /v2/users/{openid}/files 或 /v2/groups/{group_openid}/files，固定 srv_send_msg=false。取得 file_info 后以 msg_type=7、media.file_info 和原消息 msg_id/msg_seq 发送，不公开本地文件 HTTP 地址。

采薇等插件的本地 MP4 必须包含 ftyp 标识，单个视频最大 100 MiB。视频使用 file_type=2。达到 5 MiB 时按[腾讯官方 SDK 的分片流程](https://github.com/tencent-connect/qqbot-nodejs/blob/main/src/protocol/api/media-chunked.ts)申请 upload_prepare，逐片 PUT 到腾讯云签名地址并提交 upload_part_finish，最后向同一目标的 /files 提交 upload_id。分片不携带机器人凭据。真实官方群的上传准备接口曾返回字符串形式的分片大小。解析器兼容正整数与十进制数字字符串，仍校验分片数量、序号和目标域名。对线上样本只核验了准备阶段，未向群里发送测试消息。模拟接口测试覆盖群聊直传、私聊分片、末片长度、原消息锚点与回执。真实平台审核和客户端播放仍需实测。

协议参见[腾讯富媒体接口](https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/server-inter/message/send-receive/rich-media.md)与[官方 SDK 示例](https://github.com/tencent-connect/botpy/blob/master/examples/demo_group_reply_file.py)。公开文档仍将 file_data 标为未支持；本轮真实账号已用本地 PNG 上传取得 file_info，这只证明该账号当前接口可用，不推广为所有账号保证。腾讯拒绝时报告上传失败并保留产物，不自动改走公网托管。

上传未返回 file_info 不发送消息。最终发送超时、HTTP 5xx、成功响应损坏或缺少消息ID均标为送达待确认，不自动重试、不清理产物；成功以官方字符串ID为准。回复来源、时限与次数仍校验，失败占用的序号不回滚，避免重复使用不确定动作编号。

## 网关续接与观测

官方消息接收分阶段记录：网关事件到达、消息必要字段是否齐备、消息入库（本地消息编号），以及未入库原因 `invalid_envelope`、`invalid_timestamp`、`bot_sender`、`empty_content`、`duplicate_message`。数据库处理异常明确记录后按原策略重连，不支持的二进制帧只记录长度。日志不写消息正文、OpenID、媒体 URL、访问令牌或 `message_scene` 鉴权数据；未知事件名只接受不超过64字节的大写字母、数字和下划线。没有入库记录不再直接解释为腾讯没有推送，应先查看网关及解析日志。

发送者优先使用已有 `author.member_openid` / `author.user_openid`；字段缺失或为 null 时，兼容新版事件的 `author.id`，仍按原 AppID 命名空间保存人物，既有专用字段不被覆盖。无效专用标识不自动换用另一个身份，不从昵称、正文或跨通道记忆关联推断权限。字段契约参见[官方全量群事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_message_create.html)。该兼容基于文档及模拟事件验证，尚不能据此断定某次真实收不到消息就是字段差异造成的。

READY/RESUMED明确记录已连接；服务端Op7正常轮换记为INFO并短延时续接，保留会话与最新序号。未建立有效连接的连续失败继续退避，续接未确认三次后重新Identify。4006/4007与内部错误等重新建立会话，4009保留Resume。权限、封禁和无效参数关闭码停止循环并显示具体码。心跳未ACK仍断开重连，不用历史READY掩盖当前状态。参考[腾讯关闭码](https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/dev-prepare/error-trace/websocket.md)。

按[官方 WebSocket 续接顺序](https://bot.q.qq.com/wiki/develop/api-v2/dev-prepare/event-emit/websocket.html)，Resume 的补发消息发生在最终 `RESUMED` 之前：携带已有会话和序号续接时立即处理补发业务事件并更新序号，持续补发会延长等待最终确认的期限，状态仍在 `RESUMED` 到达后才切为在线。首次 Identify 继续拒绝 `READY` 之前的业务事件。重复补发沿用原消息去重，不重复触发命令或创建人物；这项修复覆盖断线补发丢失，不作为当前真实免 @ 投递问题已解决的证明。网关回归通过模拟 WebSocket 的补发→入库→RESUMED→重复消息→心跳确认顺序验证。

实现：[媒体预检与上传](../../../crates/adapter-qq/src/official/media.rs)。回归覆盖模拟群/私聊上传与发送、序号与来源、上传拒绝不发送、缺回执不重试、数据目录隔离、GIF原字节，以及READY→Op7→Resume→心跳ACK。真实客户端图像和动画展示仍需单独验收。


页面复用[管理界面](../webui/admin-ui.md#共享工作空间界面)的明暗模式和响应式导航。键盘用户可以跳过导航，直接聚焦页面主标题。

## 官方消息引用

群聊和私聊入站只从 `message_scene.ext` 提取 `msg_idx`、`ref_msg_idx`，兼容 `message_reference.message_id`。出站确认保留字符串消息 ID 和可选的 `ext_info.ref_idx`。同一应用、会话和类型中，引用索引或消息 ID 唯一命中时写入本地引用关系；不把字符串转成 OneBot 数字编号。无法唯一匹配时，只取 `msg_elements` 中索引一致且唯一的短文本作未核实背景。不保存完整扩展信息，不凭昵称、正文相似度或相邻顺序猜测作者。

字段样例见 [QQ SDK 引用事件](https://github.com/tencent-connect/qqbot-nodejs/issues/7) 和 [发送回执样例](https://github.com/AstrBotDevs/AstrBot/issues/6170)。模拟事件覆盖跨群、重号、引用摘要和回执；实际推送字段以当前账号为准。
