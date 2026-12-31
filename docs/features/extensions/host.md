# Plugin、Skill 与 Tool

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：编译期插件与运行时Skill/CLI桥接已实现，原生动态库安装未实现**。真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 注册表、编译期插件装配、热配置、作用域与调用限制。

QQ 官方渠道的单视频回归覆盖跳过撤回与转发、合并说明和按回执清理。附件发送失败同时记录发送结果与 `RuntimeFailure` 诊断事件。附件回归分别核对两类事件的内容，详见[运行自检](../core/diagnostics.md)。

## 渠道与业务插件的边界

[ChannelPlugin](../../../crates/core/src/platform.rs) 提供渠道声明、发送函数、状态探针与协议服务。程序启动时由 `Channels` 统一装配，拒绝重复标识与前缀。QQ 的通道标识、媒体限制与能力表由[两种 QQ 协议共用的契约](../../../crates/plugin-api/src/platform/qq.rs)集中维护。连接与入站事件解析仍由各适配器负责，挂载渠道属于编译期扩展。

业务 Tool 和 Skill 通过 `required_capabilities` 声明必要的渠道能力，未声明时保持通用。插件宿主在能力发现、自动匹配和实际调用时检查声明。发送前再校验会话路由和消息类型。插件可以请求可选的撤回或转发，宿主在当前渠道支持时才会执行。支持某项能力只描述已实现的功能，开关、会话权限、账号授权和平台审核仍独立生效。

协议调用必须匹配当前会话。群管理、空间等类型化服务按渠道分别注册，无所属会话的自动申请轮询只有在服务提供方唯一时才运行。测试覆盖模拟新渠道、未支持媒体、跨渠道协议调用和私聊标识，见[插件宿主测试](../../../crates/core/tests/plugin_host.rs)。

## 能力归属与调用记录

插件初次加载和重新启用时，工具与技能都继承插件声明的归属。独立注册项默认属于云团。按渠道提供的群管理与空间动态记入渠道账。生成图片的插件即使要求渠道支持发图，仍按插件本身的归属统计。发现、自动匹配、调度及执行都会核对协议要求和可见范围。

[只读账本与单元测试](../../../crates/core/src/capabilities/ledger.rs)使用同一数据库读事务汇总技能、任务工具、会话、文件和交付。新技能调用记录执行时的归属。工具只认调用时保存的定义，名称或版本不匹配时归属待定。旧记录不会因同名插件替换重新归类。清单只读当前注册表与开关，接口不返回会话范围、用户标识、原文、文件名或回执原值。

[用量与回应轮次](../../../crates/core/src/capabilities/ledger/activity.rs)与总览共用 `llm_usage`。按角色合并旧名称，保留未识别角色和令牌总数。会话耗时来自 `llm_call_metrics`，两种记录可能重叠。截断恢复只看带有明确标记的决策事件，复看失败只看对应阶段的运行事件。没有历史标记时无法推算过去的失败次数。

同一会话、类型和来信锚点按首次回复落库时间计入一轮。后续分段单独计入回复消息，跨时段不再重复计轮次。排除机器人来信、倒序时间和失效锚点。按私聊与协议提及、其他群聊分开计算首条回复时间的中位数和第 90 百分位数。无有效样本返回空值。

决策截断按判断记录统计，普通对话正文截断按重答完成事件统计，均分为已恢复和未恢复。两项都不参与渠道回执计数。管理端入口与统计口径见[能力账本](../webui/admin-ui.md#能力账本)。

## 实际行为

统一执行器在写入调用回执后使用 `Tool::call_for_task` 传入宿主核实的任务版本，默认转发至原有 `call`。普通插件无需改造。[沙箱文件和浏览器](../core/tasks.md#沙箱文件和浏览器)只接受有任务范围及版本的调用，独立管理面板走登录会话校验。

插件页的密钥和连接地址集中在「连接与凭据」抽屉，关闭保留当前草稿，点击「保存并应用」才提交。对于声明默认画面比例的插件，比例卡直接使用插件提供的可选值。[琼华生图](plugins/nai-image.md)绑定模型后隐藏旧凭据抽屉，接入[模型服务](../webui/models.md)。`GET /api/plugins/list` 给琼华附带 `image_models` 目录，只含引用、服务商、模型、协议与就绪标记，前端类型见 [plugin-ui.ts](../../../webui-frontend/src/plugin-ui.ts)。宿主仅允许可信的 `nai-image` 从已应用配置的主备槽解析当次连接，工具参数不能传入服务商、地址或密钥。插件加载与保存时在补齐默认值和保留旧密钥后执行 `normalize_config`，绑定后移除独立凭据。

### 插件分类与统一工具归属

公共接口以 `PluginCategory::{Core,Channel}` 声明分类，旧插件默认 Core。鸿雁、敬之、鹿鸣声明 Channel，搜索、生图、解析和账号服务仍为 Core。分类是组织信息，不代表授权或所有渠道可执行。宿主包装 Tool 时保存插件 ID 与分类，首次加载和热重载均透传；`ToolDefinition` 返回 `owner`、`category`，旧持久契约缺少字段时保留 Core/无归属默认值及保守执行策略。工具发现、Agent 与命令继续复用已有注册表、参数检查、会话范围与执行回执，未新增第二套执行器。

`GET /api/plugins/list` 增加 `channels`，读取与 `/api/platforms` 相同的适配器状态。插件页把接入通道纳入“渠道插件”，区分渠道接入和渠道专属工具；“核心插件”只显示通用能力，分类可与搜索、状态筛选组合。QQ 官方、OneBot 配置复用平台配置入口，Web Chat 提供聊天入口。渠道仍由应用装配启动，配置是否需要重启沿用原契约；此版本未将适配器改成可热卸载的动态库，不伪造通道的工具插件开关。

渠道前缀注册表移至公共 API `platform`，核心保留原路径重导出。适配器与 ToolCtx 共享注册表并按最长前缀解析；兼容数字 OneBot 会话及旧官方标识，其余未登记标识返回 unknown。Web Chat 和未来渠道不再回退到 OneBot。渠道描述不能创建 QQ/OpenID 绑定或授予管理权限。回归覆盖未知/自定义渠道、旧契约兼容、宿主归属与热重载、页面分类及手机布局。抖音官方CLI已通过[清扬插件](plugins/douyin.md)接入。

管理员提交插件配置时，敏感配置值同步登记到[运行日志](../runtime/console.md)的脱敏器，再交给现有配置应用流程。

- `Tool` 是结构化执行能力；`Skill` 是 Rust trait 定义的技能入口；`Plugin` 把 Tool/Skill 打包给宿主，管理归属、会话范围、超时、并发和输出限制。
- 当前插件在构建时编译进程序，面板支持列出、配置和启停已编译插件；把任意插件文件丢进目录不会自动安装。
- `Plugin::requires_onebot/requires_group` 单独声明整个插件的会话限制，默认保留旧插件行为；`uses_group_moderation/uses_qzone` 仅声明可使用的宿主服务。混合通道插件可覆盖前者，并按各 Tool/Skill 限制实际支持范围。鸿雁因此可通过官方私聊配置预检，不再因其中包含群管/空间功能而整体标记为 OneBot 群聊专用；预检仍只表示配置允许，不替代实际操作者及平台权限核验。
- `SKILL.md` 仍不是可自动执行的原生插件。通过[自知](plugins/self-manager.md)可显式安装为运行时参考包，Agent读取后通过隔离桥接执行脚本；不自动接受外部文件的权限或hooks。
- `Plugin::default_enabled` 仅在没有保存设置时提供默认值；宿主优先读取已有设置。内置自知默认启用，其他插件的原默认行为保持。

好友与入群申请通过受限 `HostServices.membership` 服务提供，仅主理人插件且已声明管理能力可用；宿主传递已应用的配置和会话范围，适配层按真实申请核验权限。共享申请动作与群规则类型在 [`membership.rs`](../../../crates/plugin-api/src/membership.rs)，业务约束见[主理人](plugins/moderator.md)。

## 边界

- 编译进程序的第三方 Rust 插件是受信任本地代码，不是进程级隔离；动态插件市场、面板上传编译属于规划。
- 开发插件时参照[插件接口 README](../../../plugins/README.md)和[插件层记录](../../changes/plugins-layer-workbench.md)。

## 面板交互

插件卡片直接显示状态文字。编辑会话范围和删除分享守护使用居中弹窗，长表单可在弹窗内滚动，保存期间仍阻止关闭会话范围编辑器。

插件卡片、渠道状态、启停、分类、状态筛选与搜索均由 NSH 控制。插件详情由 NSH 控制返回、启停和可用页签，配置表单、授权、历史与调试内容通过浏览器控件直接更新 DOM。页签通过查询参数同步，配置草稿和授权输入保留在浏览器控件中。见 [NSH 页面实现](../../../webui-frontend/src/native/OpsPages.tsx)。

## 对应实现（本页负责的主源码）

- [`crates/core/src/plugins.rs`](../../../crates/core/src/plugins.rs)
- [`crates/core/src/plugins/invocation.rs`](../../../crates/core/src/plugins/invocation.rs)
- [`crates/core/src/skills.rs`](../../../crates/core/src/skills.rs)
- [`crates/plugin-api/src/lib.rs`](../../../crates/plugin-api/src/lib.rs)
- [`crates/plugin-api/src/membership.rs`](../../../crates/plugin-api/src/membership.rs)
- [`crates/plugin-api/src/skills.rs`](../../../crates/plugin-api/src/skills.rs)
- [`crates/plugin-api/src/tools.rs`](../../../crates/plugin-api/src/tools.rs)
- [`crates/plugin-api/src/platform.rs`](../../../crates/plugin-api/src/platform.rs)
- [`crates/webui/src/plugins_api.rs`](../../../crates/webui/src/plugins_api.rs)
- [`webui-frontend/src/native/Plugins.tsx`](../../../webui-frontend/src/native/Plugins.tsx)
- [`webui-frontend/src/native/PluginSettings.tsx`](../../../webui-frontend/src/native/PluginSettings.tsx)

## 验证入口

- [`crates/core/tests/plugin_host.rs`](../../../crates/core/tests/plugin_host.rs)
- [`crates/core/tests/plugin_attachments.rs`](../../../crates/core/tests/plugin_attachments.rs)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

V12增加SQLite能力目录与技能调用记录；能力启停和类型化会话范围叠加在插件自身权限之上，不能凭元数据创建可执行代码。模型/命令调用技能前登记来源消息，同一来源不重放副作用。管理页提供技能开关及持久调用数，旧插件计数仍表示本次服务启动后的统计。工具参数检查覆盖基础type/required/enum/properties/items/minimum/maximum，复杂Schema和业务权限仍由插件校验。源码 [`capabilities.rs`](../../../crates/core/src/capabilities.rs)。

Decision和Chat能力目录也读取持久启停/范围，避免把已禁用能力继续推荐给模型。

回放/测试合成消息的非正数编号不作为真实来源幂等键；真实消息编号仍确保同一技能不重复执行。


V18在plugin-api的Tool trait追加有默认实现的available_in_chat、policy和output_schema，并增加ToolDefinition、ToolCall、ToolResult、ToolError和ToolProtocol等共享类型。旧插件无需同时改写即可编译，默认效果未知、120秒、取消后等待结果；这是源码接口，不宣称动态ABI兼容。HostedTool转发可用性、契约、附件保留和audit_details；插件停止/范围拒绝/繁忙返回类型化前置错误，超时/panic保留错误种类并脱敏，不再只剩无类型字符串。宿主仍保留插件自身限流、输出/路径限制与secret redaction。

Agent任务统一执行和回执规则以[任务功能](../core/tasks.md#v18-统一工具执行接口)为准。Skill仍保留技能匹配、权限和来源幂等入口，共享ToolOutput，不因接口统一改变其调度职责；管理面板手工MCP诊断仍为已有原始stdio请求，不冒充Agent任务回执。SQLite工具契约仅描述实际注册实现，不凭一条数据库记录生成执行器。


工具调用易用性补充：基础Schema检查移到[`schema.rs`](../../../crates/plugin-api/src/schema.rs)，错误包含JSON Pointer字段路径和期望类型/范围，不回显用户实参。支持type（含类型数组）、required、enum、properties、additionalProperties、items、min/maxItems、min/maxLength及minimum/maximum；递归检查限32层，$ref/组合Schema等完整标准仍不支持，业务校验继续由Tool负责。回归见[`tool_usability.rs`](../../../crates/core/tests/tool_usability.rs)。

插件详情页「Skills / Tools」显示 Tool 独立开关、持久调用计数和可展开的输入 Schema。同名 Skill 和 Tool 以 kind 区分，启停操作保留原会话范围。浏览器回归 [`plugins-flow.spec.js`](../../../webui-frontend/tests/plugins-flow.spec.js) 覆盖开关与参数查看，纳入 Linux 前端 CI。

插件详情页「Skills / Tools」可编辑每个能力的会话范围。选择「仅指定会话」后逐行输入带类型的会话 ID，例如 `group:123456` 或 `private:dm_123456`。明确选择「全部会话」会清空这一层的限制，实际调用仍同时检查插件范围、能力启停和业务权限。Skill 与同名 Tool 独立保存。保存失败会保留编辑内容。

面板使用已认证的 `PATCH /api/capabilities` 分别提交 `enabled` 或 `scopes`，SQLite 原子更新提供的字段，因此修改范围和开关相互独立。旧 `POST` 请求格式保留。回归见 [`plugins-flow.spec.js`](../../../webui-frontend/tests/plugins-flow.spec.js) 和 [`pages_api.rs`](../../../crates/webui/tests/pages_api.rs)。


## 独立配置页与共享执行权限

[配置控件](../../../webui-frontend/src/native/PluginConfig.tsx) 按字段维护输入、密钥清除和调用限制。插件详情由 NSH 管理标签、草稿、调用历史、授权预检和分享守护。切换标签保留未提交的草稿，撤销修改恢复已保存的字段且不发起配置写入，轮询只在能力页读取能力列表，页面隐藏时跳过后台读取。扩展文件和二维码保留在浏览器，关闭控件后释放。插件中心导航到 `/plugins/:name`，通用 [`PluginSettings.tsx`](../../../webui-frontend/src/native/PluginSettings.tsx) 承载概览、配置、Skills/Tools和运行状态；不为每个插件复制表单、启停或授权存储。保留工具参数契约、各类型独立开关、原会话范围及调用数；加载状态不等于账号连通或写入成功。页面来自同仓库独立插件页公共实现，新增插件由真实编译目录提供元数据，没有安装的服务不伪造为可用。

插件列表和详情复用通用页面样式以及同一套启用、应用中、待处理、需重启状态。配置页提供账号授权、检查连接和设置操作；保存期间展示实际加载状态，异步回读以最新请求为准。未保存的草稿保留，当前页启停与连接检查需要先处理草稿。

[`PluginCapabilities.tsx`](../../../webui-frontend/src/native/PluginCapabilities.tsx) 只读预检指定群聊或私聊的已注册能力。逐项根据实际配置查看插件范围、能力开关、能力范围及宿主声明的 OneBot 和群聊要求。使用 OneBot 的插件还读取实时连接状态。预检确认的是会话配置，角色、账号和参数仍由正常执行路径核验。

[`PluginActivity.tsx`](../../../webui-frontend/src/native/PluginActivity.tsx) 分开显示在详情页的持久历史，由单独的本次启动计数作为补充。认证后的 `GET /api/plugins/{name}/history` 按插件前缀和可选时间范围读取最多 50 条已登记 Skill 与 Agent Tool 调用，包括会话、来源消息、任务 ID、状态和耗时。参数、响应正文和密钥不出现在历史响应中。面板以浏览器所在时区按日期筛选，结果待核实的调用单独标记。历史覆盖已持久化的调用入口，连接探针等进程内操作继续计入运行状态。

`HostServices::authorize_tool_for_skill` 核验本插件已注册 Tool、可用性、SQLite 持久开关、类型化会话范围和最终参数，随后 Skill 委托共享业务连接器；不递归进入同插件 Tool Gate，以免单并发死锁。QQ空间在每个实际操作前采用此入口。它是可复用的委托接口，不是加载任意SKILL.md就能获得执行权。

`Skill::accepts_empty_command` 默认false；状态/列表类 Skill 可显式声明接受无参命令，宿主包装透传此标记。它只解除公共空参数提示，Skill/Tool权限与业务校验仍执行。SDK共享QQ空间动作见 [`qzone.rs`](../../../crates/plugin-api/src/qzone.rs)；仅qzone插件获得对应宿主服务，账号发布边界由适配器核验，详见[QQ空间](plugins/qzone.md)。

回归见 [`qzone_host.rs`](../../../crates/core/tests/qzone_host.rs)、[`plugins-flow.spec.js`](../../../webui-frontend/tests/plugins-flow.spec.js) 与会话命令测试。独立页面的只读运行统计继续沿用原接口，不声明为完整的历史审计库；QQ空间发布的持久回执由该插件复用宿主数据服务保存。


## 服务连接检查与共享 Schema

腾讯文档、夸克与QQ空间复用上述页面及授权入口，分别见[腾讯文档](plugins/tencent-docs.md)、[夸克](plugins/quark-drive.md)和[QQ空间](plugins/qzone.md)。原生Skill由源码注册；外部Skill和CLI需经[自知](plugins/self-manager.md)显式安装、验证并通过桥接调用，面板的连接配置页提供导入入口。

新增认证接口 `POST /api/plugins/connection/check {name}` 只允许腾讯文档 catalog、夸克 account 两个已注册只读探针。它通过原 ToolRegistry、HostedTool、SQLite 能力开关及参数验证后调用连接器，使用明确系统域 `private:plugin-check`；没有伪装成群成员绕开会话范围，也不把加载成功当作账号连接成功。页面有未保存更改时不能检查旧配置。验证见 [`pages_api.rs`](../../../crates/webui/tests/pages_api.rs) 及上述浏览器测试。

公共 Schema 校验器已移入 `crates/plugin-api/src/schema.rs`，通过 `validate_tool_arguments` 提供给宿主和连接器；原 `yuantuan_core::capabilities::validate` 继续重导出，保留旧调用接口。仍只支持本页列出的有界子集，完整远端 Schema 由服务端校验，不另加一个不一致的实现。


账号权限由宿主按渠道检查。新增主人时需先在[机器人管理页完成发信验证](../runtime/management.md#主人验证)，插件不接收验证指令或登录码。OneBot 使用 `security.super_admin_qq`，官方使用[独立绑定](../runtime/management.md)。`HostServices::is_account_owner` 与 [require_host_account_access](../../../crates/plugin-api/src/account.rs) 同时约束工具和技能，普通群成员/私聊用户不能借用管理员账号读写。未配置管理员则拒绝对话操作。`private:plugin-check`/webui 与 `private:scheduled`/scheduler 仅作为无 task_id 的宿主只读身份开放，绝不放行写入，且仍检查原会话范围/能力开关；模型不能从参数指定这些身份。身份配置随应用启动加载，修改后需重启应用。账号策略单元测试与两插件的非本人零调用测试分别验证此边界。


服务插件的展示名采用与采薇、采苓、敬之、琼华一致的两字雅名：子衿（腾讯文档）、卷耳（夸克网盘）、鹿鸣（QQ空间）。卡片和详情页均读取宿主 display_name，副标题说明平台及用途；内部注册 ID、配置和权限不随显示名更换。现有插件页面回归沿真实显示名检查跳转、配置与调用入口。


## 账号连接向导

[`PluginExtras.tsx`](../../../webui-frontend/src/native/PluginExtras.tsx) 和 [`connector_auth.rs`](../../../crates/webui/src/connector_auth.rs) 提供独立于聊天工具的管理员连接向导：`GET/POST /api/plugins/auth/{name}` 查询/发起，`POST .../complete` 私密回填。仅接受 `quark-drive`、`tencent-docs` 且必须已编译注册，沿用全部 API 的 Bearer 会话检查；无公共授权回调、任意命令或任意远端地址入口。

每插件仅一项有界后台操作，等待流程绑定发起会话并在10分钟后失效。状态仅返回阶段、经过限制的官方授权链接和脱敏结果；不返回凭据、CLI 原始输出或授权码。配置变更使用 PluginManager 同一更新锁内的字段补丁：不根据掩码目录重建设置，保留旧密钥、会话范围和限额，拒绝未知配置键，授权成功才启用。该入口本身不发 QQ 消息、不扩大群成员权限；现有聊天/Agent 执行仍检查超级管理员和能力范围。

卷耳的组件与 OAuth 细节见[夸克文档](plugins/quark-drive.md)，子衿的个人 Token 细节见[腾讯文档](plugins/tencent-docs.md)。自动化覆盖 Node fixture、真实 WebUI 认证/回填/防重复及前端模拟流程；没有真实账号同意时不声称实服连接成功。


卷耳增加独立工具运行层传输，仍复用现有 Tool/Skill 权限，管理页 `unsupported` 阶段区分官方运行环境拒绝与 OAuth 失败。直连和运行服务不能混用登录目录；服务存在时所有操作共用同一执行入口。真实 OAuth 链接验证、工作服务与票据边界详见[卷耳](plugins/quark-drive.md#linux-独立工具服务)。

## 版本化管理与显式重载

每个插件实例有不透明 revision，所有设置入口接受修改时更新版本。机器人自管理要求提供读取的 revision，在同一更新锁内比较，避免旧任务覆盖网页新配置。受控字段补丁继续保留凭据、会话范围和限额。显式 reload 即使配置相同也停止并重建实例，原调用排空、清理失败需重启、恢复旧实例等生命周期契约继续有效。聊天入口只开放授权的常规字段，身份分层与审计见[机器人管理](../runtime/management.md)。

## 平台无关能力注册与协议网关

为支持多平台接入并将协议传输与平台特性解耦，[`plugin-api`](../../../crates/plugin-api/src/lib.rs) 与 [`PluginManager::load_with_registry`](../../../crates/core/src/plugins.rs) 引入 `ServiceRegistry` 与 `ProtocolGateway`：

- 协议后端（如 [`onebot_gateway`](../../../crates/adapter-qq/src/client.rs)）在启动装配时注册到 `ServiceRegistry`，宿主通过 `HostServices::call_protocol`、`protocol_account`、`is_protocol_connected` 与平台无关的 `account_owner` / `is_account_owner`（支持多平台 `owner_identities`）暴露给插件，并继续执行插件 `allowed_chats` 范围校验；`Plugin::uses_qzone` 与 `uses_group_moderation` 声明插件能力边界，移除核心插件列表对 `qq` / `qzone` ID 的硬编码判断。
- 原有 `GroupModeration`、`QzoneService` 与 `load_with_services` 通过 `ServiceRegistry` 保持向后兼容过渡，后续平台专属功能与兼容优化可直接作为插件基于协议网关实现。回归见 [`plugin_host.rs`](../../../crates/core/tests/plugin_host.rs)。

## 抖音官方 CLI 接入

核心插件清扬使用同一 Tool/Skill、权限和记录链路；管理页增加私有二维码登录与本地授权探测。扫码状态查询不自动完成登录，凭据和图片均不交给模型。独立端点与完整边界见[清扬](plugins/douyin.md)。


页面复用[管理界面](../webui/admin-ui.md#共享工作空间界面)的明暗模式和响应式导航。键盘用户可以跳过导航，直接聚焦页面主标题。


原生插件可通过可选的 `HostServices::data_directory` 读取宿主数据库所在的持久数据根目录，默认未提供。该接口供可信原生连接器定位已有组件，不新增模型可调用路径或安装权限；组件自行校验路径边界。插件设置页有具体启动错误时只显示该错误，缺少具体错误但配置待应用时才显示通用提醒，避免两条警告重复解释同一失败。


腾讯文档的账号连接检查与完整目录同步分离：首次连接只验证工具接口首页首项声明，成功后保存既有secret配置；后续发现仍受独立目录边界约束。统一宿主继续核对调用权限、参数及回执，不因采用按需发现而扩权。详见[子衿](plugins/tencent-docs.md#按需发现工具freehand-参考第一阶段)。
