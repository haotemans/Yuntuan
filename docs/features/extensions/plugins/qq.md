# 鸿雁：QQ 平台能力与兼容扩展

[返回插件索引](README.md) · [返回功能索引](../../README.md) · [返回文档总索引](../../../README.md)

**当前状态：代码入口已实现（基于 `ProtocolGateway` 单元测试通过，真实 NapCat/QQ 环境验收待完成）**。

> 将 QQ 平台专属交互与兼容逻辑收口为独立插件，通过宿主协议网关按当前通道调用。

当前渠道能力查询读取共享的渠道声明，官方通道同时报告视频大小、分片阈值与回复次数。非 QQ 会话不会列出 QQ 技能，调用也不能转投 OneBot。

## 实际行为

鸿雁声明为 Channel 类插件，管理页与 QQ 接入通道一同归入渠道插件；其工具经宿主统一返回 `owner=qq` 与渠道分类。未知渠道与 Web Chat 不会回退到 OneBot，诊断入口也在调用协议网关前拒绝非 QQ 上下文，避免跨通道借用账号。

- **纯协议网关调用**：插件通过 `HostServices::call_protocol` 同时兼容 `onebot` 与 `qq_official` 两种协议后端，不直接依赖 `adapter-qq` 或 `core`。
- **通道边界**：
  - `qq.channel_status`（`/QQ状态`、`/频道状态`）与 `qq.group_info`（`/群信息`）同时支持 OneBot QQ 与 QQ 官方机器人通道。
  - `qq.bot_info`（`/机器人信息`）、`qq.current_identity`（`/我的身份`）、`qq.capabilities`（`/QQ能力`、`/接口能力`）支持两条通道，均为只读操作。命令无需模型，仍受宿主 Tool/Skill 开关及会话授权约束。
  - `qq.member_info`（`/群成员`）可查自己，也可指定 OneBot QQ 号或在本群发过言的官方成员 OpenID。官方查询仅访问当前群，详情不可用时 `/群信息` 标明限制。QQ 号用户查询、精华、戳一戳、群公告、好友审核和 QQ 空间仍只在 OneBot 提供。
- **官方身份与能力查询**：
  - 插件整体支持 OneBot 与官方通道的群聊/私聊，面板预检不再错误要求全部操作使用 OneBot 群聊；具体能力仍按各自通道、插件配置及权限校验。
  - 机器人资料通过官方 `GET /users/@me` 或 OneBot `get_login_info` 实时读取，只返回必要资料字段；缺少有效机器人 ID 时报告失败，不把 AppID 当 Bot ID 或 QQ 号。官方接口参见[腾讯资料文档](https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/server-inter/channel/manage/user/me.md)。
  - `/我的身份` 只读取宿主传入的当前会话和发送者，官方身份返回 AppID、用户 OpenID、会话 OpenID 和原始内部标识，明确区别 QQ 号；不查询其他人、不合并人物、不授予管理权。官方上下文须匹配当前协议账号，私聊目标还须匹配发送者，拒绝跨账号、混用 QQ 号或畸形标识。
  - `/QQ能力` 根据已注册工具及其当前通道适用性生成清单，包含插件配置约束，不代表宿主最终授权、持久 Tool 开关或腾讯账号的实际接口授权；`provider_permissions=not_queried`。同时标注官方被动回复时限、次数和单图限制；连接在线不代表真实调用成功。图片/表情实际发送走[QQ 适配器](../../adapter-qq/qq.md)。
  - [官方独立命令](../../../../plugins/qq/src/official.rs) `/官方群管` 默认关闭。开启 `official_group_admin` 并[绑定本群主人](../../runtime/management.md)后，支持 `禁言 成员OpenID 分钟`、`解禁 成员OpenID`、引用两分钟内本群消息后发 `撤回`、`同意 申请ID` 或 `拒绝 申请ID`。沿用禁言上限，核对本群成员记录或最新一页申请。命令只从原文解析，禁止任务代执行和自动审核。群管及群查询受[接口权限](https://www.amiyabot.com/develop/basic/api/qqGroup.html)限制，需在目标账号另行验证。
- **能力清单**：
  - `qq.group_info` / `/群信息`：查询当前 QQ 群信息（`get_group_info`）。
  - `qq.member_info` / `/群成员 [QQ号]`：查询当前群成员信息（`get_group_member_info`）。
  - `qq.user_info`：查询指定 QQ 号公开资料（`get_stranger_info`）。
  - `qq.essence_list` / `/精华消息`：查询当前群精华消息（`get_essence_msg_list`）。
  - `qq.poke` / `/戳一戳 [QQ号]`：发送 QQ 戳一戳（`send_poke`），受配置项 `allow_poke` 控制。
  - `qq.group_notice`：发布群公告（`_send_group_notice`），默认关闭，须同时开启 `allow_owner_notice` 且通过 `HostServices::is_account_owner(ctx)` 超级管理员校验。

## 边界

- 所有调用继续受宿主 `PluginManager` 的启停、会话白名单（`allowed_chats`）、能力开关与参数 Schema 校验约束。
- 该插件默认未启用，需在管理面板中开启或配置后生效。
- 原 [`qzone`](qzone.md) 与 [`moderator`](moderator.md) 已彻底合入统一插件 `qq`（鸿雁），不再作为独立重复卡片注册；对应 Tool/Skill 统一使用 `qq.*` 前缀（如 `qq.qzone_publish`、`qq.recall`、`qq.ban`、`qq.group_requests` 等），原有斜杠命令保持不变；插件显式声明 `uses_group_moderation` 与 `uses_qzone`。

## 对应实现（本页负责的主源码）

- [`plugins/qq/src/lib.rs`](../../../../plugins/qq/src/lib.rs)
- [`plugins/qq/src/channel.rs`](../../../../plugins/qq/src/channel.rs)
- [`plugins/qq/src/tools.rs`](../../../../plugins/qq/src/tools.rs)

## 验证入口

- [`plugins/qq/src/tests.rs`](../../../../plugins/qq/src/tests.rs)

新增回归覆盖官方群/私聊身份与账号隔离、真实资料字段裁剪、无模型命令、能力清单与实际工具适用性一致，以及所有不支持操作在调用 OneBot 服务前拒绝。自动化使用模拟宿主，不作为真实腾讯资料查询或群管理权限验收证据。
