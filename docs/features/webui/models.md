# 模型角色与运行参数

模型角色在界面统一命名为 **Router / Chat / Agent**，分别负责路由、自然语言回复和工具执行。现有 providers.toml 的 `decision / bot_chat / agent_exec` 键继续兼容，避免重命名破坏服务端配置；角色解析和连通测试同时接受 router/chat/agent 别名。

会话网关验证入口：[session/tests.rs](../../../crates/core/src/llm/session/tests.rs)。界面速度单位简写为 `t/s`。

[`llm/session.rs`](../../../crates/core/src/llm/session.rs) 提供会话级Chat覆盖和调用指标。每次消息领取后构造独立网关视图，模型与窗口设置按会话读取，HTTP客户端、并发信号量和限流器保持共享；不会换掉QQ或其他会话的默认模型。窗口是管理员提供的容量，不推测供应商限制；请求按UTF-8字节加输出预留作保守校验，超过所选窗口时不向上游发送。

启动和配置热重载均安装指标保存器，成功请求按会话与原消息编号保存模型、实际usage、请求和排队耗时，不存提示词或密钥。缺失usage保留NULL，指标保留30天。指标范围与界面见[Web聊天](../adapter-webchat/web-chat.md)。模拟HTTP回归覆盖真实模型字段切换、会话隔离、共享并发、延迟测量、缺失usage和窗口拒绝；不替代真实供应商验收。

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现（外部 Provider 需自配）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 三角色路由、Provider 管理、调用测试、配置热更新。

通用配置写回也校验[官方主人列表](../runtime/management.md)与 AppID 的一致性，避免切换账号后继承原权限。只改模型供应商不需要设置 QQ 身份。

## 实际行为

模型路由板默认显示当前绑定，点「调整路由」编辑三个核心角色。在「配置与模型」抽屉里获取或手动添加模型，关闭后通过「保存配置」提交。服务商卡片直接显示当次成功测试的延迟毫秒数，没有测量结果时显示「未测速」。Memory、Vision、Embedding 独立路由尚未接入。运行参数的调度节奏组合只读策略和当前草稿，数值滑块与数字框编辑相同字段。

面板提交 Provider 配置时，新凭据同步登记到[运行日志](../runtime/console.md)的脱敏器后再进入校验与保存流程，日志读取继续使用管理员会话鉴权。

QQ 官方机器人配置独立于模型服务，主配置写入时由装配层注入的校验器校验 AppID 与 AppSecret 并返回重启要求（WebUI 本身不依赖任何渠道类型）；已废弃的 `[qq_official.memory_links]` 仅保留解析兼容（值被忽略，不再校验、不再参与记忆关联）。字段与运行状态见 [QQ 接入](../adapter-qq/qq.md)。

- `LlmGateway` 对 `decision`、`bot_chat`、`agent_exec` 分别绑定 Provider/Model；角色职责独立，但可使用同一实际模型。
- 模型服务页支持列出/测试可用服务，运行参数页维护配置；API 写回对 Provider、Prefilter、回复参数、上下文预算和表情开关等执行按节热应用。
- 某些配置（如监听端口、数据目录）需要重启，API 会返回 `requires_restart`；不能概括为所有设置都实时生效。

BotChat 视觉输入统一携带 PNG 像素：定向消息先在应用侧下载并解码，图库审核使用本地缩略图。外部图片请求不携带 Provider 凭据，下载最长8秒、最大8MB，解码限制4096×4096及32MB分配预算，模型输入最长边1024像素、最大2MB（超限再缩至640像素），小图保留原尺寸、不放大。失效链接或无法解码的内容直接失败，不把远程 URL 留给兼容服务猜测。视觉调用复用同一角色的成本闸、并发和用量记录；不支持多模态时记录失败。后台图库审核还受独立每日预算限制。

运行参数页在夜间记忆归纳卡片中提供北京时间、每晚画像人数上限与画像间隔；保存前校验不合法的时刻和限额，保存后取消旧调度并热应用。默认画像人数10、间隔60秒，另有独立会话批次预算默认20，完整执行规则参见[记忆功能](../core/memory.md)。

## 边界

- 未绑定角色或缺少密钥时模型路径不可用；健康检查和 QQ 连接状态不足以证明 AI 回复成功。
- `providers.toml` 中的密钥宜通过环境变量提供；管理接口掩码，不应回显真实密钥。

## 面板交互

模型服务和运行参数均使用 NSH 表单与信号。保存运行参数时按允许的字段合并最新配置。模型服务仅展示已有密钥的配置状态，输入新密钥时遮蔽显示。

## 对应实现（本页负责的主源码）

- [`crates/core/src/llm.rs`](../../../crates/core/src/llm.rs)
- [`crates/webui/src/config_api.rs`](../../../crates/webui/src/config_api.rs)
- [`crates/webui/src/llm_test.rs`](../../../crates/webui/src/llm_test.rs)
- [`webui-frontend/src/native/Models.tsx`](../../../webui-frontend/src/native/Models.tsx)
- [`webui-frontend/src/native/Params.tsx`](../../../webui-frontend/src/native/Params.tsx)

## 验证入口

- [`crates/webui/tests/config_hot.rs`](../../../crates/webui/tests/config_hot.rs)
- [`crates/webui/tests/llm_test.rs`](../../../crates/webui/tests/llm_test.rs)
- [`webui-frontend/tests/models-flow.spec.js`](../../../webui-frontend/tests/models-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

LLM用量记录可空缓存命中/未命中数；支持prompt_cache_hit_tokens、prompt_cache_miss_tokens及prompt_tokens_details.cached_tokens。缺失表示未知，不记为零或宣称命中。模型请求增加300k保守文本预算和8192输出预留；尚未接入供应商模型上下文能力目录。

运行参数从 `/api/decisions/status?limit=0`读取实际普通群聊间隔、即时入口、批次并发与消息容量，展示为只读值；即时队列容量继续使用原配置，保存时不把只读策略伪装成可热调字段。相关记忆字段改为与当前召回行为一致的名称。浏览器验证：[`webui-frontend/tests/trace-flow.spec.js`](../../../webui-frontend/tests/trace-flow.spec.js)。

运行参数只读展示累计失败3次上限与待处理10分钟时限。LlmGateway识别HTTP400/401/403/404/405/410/422为确定性请求/配置错误，暂停后续Decision上游请求；HTTP429及5xx等仍走有限重试。保存模型配置创建新网关，清除暂停状态；旧failed消息不自动重放。不会为修复错误而替换用户选择的模型。

视觉下载与PNG规范化拆为可复用入口，定向识图先查询同会话的精确像素缓存，再决定是否调用bot_chat；观察用auto细节，采集分类继续low细节，共享原成本闸、并发与用量统计。三角色配置不变，Decision消费结构化图片文字。兼容服务返回纯文字时的有界封装见[记忆功能](../core/memory.md)。

定向识图输出预算为 4096，采样温度为 0.1，用于减少文字转写的随机变化。普通 Chat 和图库分类保持 0.7，Decision 保持 0.2。视觉辅助上下文有界裁剪，角色、Provider、思考强度与共享调用闸不变。下载原字节可供宿主校验公开登记图片，命中时不再调用视觉模型；新回归核对请求预算，具体行为见[记忆功能](../core/memory.md)。


LLM网关的`LLM请求计时`日志区分成本闸/并发等待`queue_ms`和上游请求/响应读取`request_ms`，附角色、HTTP状态（或传输失败）及输入字节数，不记录密钥、提示正文、服务地址或响应正文。它用于判断回复慢在哪一步，不改变三角色配置、并发与调用预算；模型实测与真实QQ端到端时延需分别记录。


Agent模型绑定追加tool_protocol，可选json（缺省，兼容旧配置）和native（Chat Completions tool_calls）。模型页只在agent_exec卡片显示选择器，保存/回读/测试签名均核对协议；Decision与Chat不能开启native。原生请求声明当前可见工具、tool_choice=auto与parallel_tool_calls=false，不设置json_object；JSON兼容请求、Decision和Chat继续tool_choice=none。两种Agent路径共用原HTTP、成本闸、并发、思考强度和用量统计，不暗中切换模型、协议或权限。已开始任务沿用启动时获取的网关，后续任务使用热加载后的配置。

“保存并测试”仍是无工具的最短连通请求，返回实际生效协议元数据以核对配置；成功不证明Provider支持原生工具执行，页面明确提示此边界。完整执行需独立任务验证，见[统一执行接口](../core/tasks.md#v18-统一工具执行接口)。额外配置API回归见[`pages_api.rs`](../../../crates/webui/tests/pages_api.rs)，浏览器覆盖协议保存、刷新和回读不一致时拒绝测试。


模型热更新同时供夜间整理使用：[`config_api.rs`](../../../crates/webui/src/config_api.rs)重建归纳定时器时传递共享`llm_slot`，不再固定当时的网关；会话下一批/人物下一次读取当前Decision绑定，同批格式修复固定模型。该修复不增加模型角色或修改用户配置；测试入口见[记忆功能](../core/memory.md#v19近期增量历史补齐与整理诊断)。

统一配置 API 逐项核对磁盘上的主人字段，禁止用模型或平台设置直接覆盖 `security.super_admin_qq` 或 `security.qq_official_owners`。身份变化时刷新配置并使用[主人验证](../runtime/management.md#主人验证)。聊天身份在应用启动时装配，角色路由和模型配置继续热更新。回归见 `crates/webui/tests/pages_api.rs` 中的 `ordinary_config_cannot_assign_unverified_owners`。

运行参数页新增 Bash 配置卡片，保存继续合并整份现有配置并提示 sandbox 需重启，不改写 Provider 或模型角色。沙箱状态和预检使用当前进程配置，实际执行规则见[任务工具](../core/tasks.md#管理员定时入口与沙箱状态)。每日 Agent 计划读取现有 agent_exec 热更新槽，缺少模型绑定时界面明确提示、禁止创建；行为见[调度功能](../core/scheduler.md#每日云团-agent-任务v23)。表单与状态回归见[浏览器测试](../../../webui-frontend/tests/agent-schedules.spec.js)。

## 管理入口复用配置保存

机器人管理保存主人 ID 复用配置 API 的解析、校验、密钥保留和需重启响应，不替换整份模板，也不修改 Provider。已有配置重启接口在显式守护模式通过管理服务请求优雅重启；容器不具备该模式时继续拒绝。管理服务不存在时保留原非容器启动兼容路径。具体权限与状态见[机器人管理](../runtime/management.md)。

[`config_api.rs`](../../../crates/webui/src/config_api.rs) 不再硬编码具体通道槽位，而是调用 `Extras.config_hooks`（由启动装配注册），使配置 API 保持通道无关。


页面沿用[管理界面规范](../webui/admin-ui.md)的响应式外壳。角色模型路由与服务商卡片使用统一的明暗模式、细边框和投影。页面主标题使用可聚焦的 `h1`，支持从键盘跳过导航直达主要内容。此次界面调整不改变本功能的数据、接口和权限规则。

## 生图模型服务

删除服务商时，确认框在当前窗口居中并显示服务商名称。浏览器回归分别检查内容面板的中心、宽度和遮罩的覆盖范围。取消或按 Escape 不修改草稿，确认删除只更新草稿，点击「保存配置」后生效。

在服务商抽屉切换「对话模型」和「生图模型」。手填、快捷添加或从探测结果选择的 ID 分别写入 `models` 和 `image_models`，只有后者供[琼华插件](../extensions/plugins/nai-image.md)选择。每家服务商的 `image_protocol` 支持 `nai`（默认）和 `openai` 两种 JSON 生图接口。地址要求 HTTPS，本机调试可用 HTTP。密钥继续使用 `api_key_env` 的环境变量名或直接密钥规则，纯字母数字及下划线的令牌请通过环境变量提供。

`GET /api/config` 的 `nai_bindings` 只包含已选引用。模型页提示被删除的引用，服务商保存后共享网关热更新。插件页从运行中的网关获取生图目录和凭据就绪状态，状态仅表示本地有可用凭据。模型服务读写适配见 [config-api.js](../../../webui-frontend/src/native/config-api.js)。[网关单测](../../../crates/core/src/llm.rs)覆盖密钥轮换、目录隔离和地址限制，浏览器测试使用模拟接口。

## 决策输出超限

网关把 `length`、`max_tokens` 和 `max_output_tokens` 结束标记识别为截断，整条残缺输出作废。拒答、过滤和未授权工具优先单独处理。决策使用[精简判断](../core/decision.md#官方-qq-定向短答与截断)恢复，常规聊天可以按[回复时效](../core/replies.md#直接短答)重答一次。二次请求沿用原角色、用量限制与并发控制。[追踪页](admin-ui.md)分别展示决策与正文恢复结果。

### 图片输入与临时附件

定向识图优先读取匹配的临时图片字节或网页上传的受管图片，再走既有像素校验和模型调用。会话级模型选择共享同一网关的短期附件缓存，不跨独立网关复用。预取不请求模型，观察结果仍按会话隔离。参见[图片处理](../core/memory.md#临时图片与引用)。

常规首次观察用 `auto`。只需简述画面时，2 至 3 张新图可共用一次 `low` 细节的缩略图请求，失败或不清晰的图可单独用 `auto` 重读。单张新图核验完成时，已确认只需简述就先走 `low` 缩略图，不清楚时用 `auto` 原图补读。意图未确定就直接走 `auto`，之后确认简述才可用 `low` 补读。遇到可恢复错误，或从初次请求开始计满 2 秒仍未返回且有余量，可补读一次。缩略图按图号返回纯文本，每图一行，共用 3072 个输出 token 的上限。缩略图的细节等级和思考强度分别设置。Router 与 Chat 来自同一服务商，Router 选 low 且 Chat 选 medium 时，已确认只要画面简述的缩略图请求使用 low 思考。模型页的 Chat 卡片会显示这一条件。原图、读字、复看、正文和连通测试均沿用 Chat 设置。高强度和服务商默认设置保持原值。明确请求的[局部复看](../core/memory.md#多图与局部复看)调用视觉模型时用 `high`。本机文字识别通过核对时不产生模型调用，仍保存本次复看记录。两者共用 BotChat 的提供方和并发限额。大幅裁图内的单行短标记可以先用更小的原像素范围按字数抄录。纯文本读图拒绝工具调用和截断内容。首次观察遇到空结果或 JSON 格式错误时可补读，超长的纯文字直接记为识别失败。首次观察和复看遇到可恢复错误或持续等待时，至多增加一次同图读取，不重复下载。复看的后备读取始终使用完整选定区域。[模型网关](../../../crates/core/src/llm.rs)在全局并发和费用额度有余量时允许慢请求与后备请求重叠。任一路先成功就停止等待另一路。上游可能仍对已经发出的请求计费，追踪中的累计耗时只覆盖收到了完整响应并记入指标的调用。简短判断使用明确配置为 `low` 的 Decision 绑定，采用单行纯文本、禁用工具，最多预留 2048 个输出 token（含模型内部推理）。截断的内容不能直接发出。简短判断共用现有的用量统计、费用闸和全局 4 个并发许可。[模拟模型测试](../../../crates/core/src/vision/review/tests.rs)比对输入像素及调用次数。对话中显式选择模型后，[闲聊短答](../core/decision.md#闲聊短答与近期情绪)也交回 Chat。
