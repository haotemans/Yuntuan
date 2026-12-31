# Web 管理后台与观测

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现（界面按后端能力受限）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 登录、概览、决策 Trace、事件、WebSocket 与页面路由。

## 实际行为

任务页的网页预览支持按当前宽度缩放和原始大小查看。原始大小只在预览框内滚动，避免移动页面整体溢出。切回已连接的浏览器时，只在同一管理会话、任务和版本内重新获取画面，清除未使用的提交授权。操作失败时可用「重新获取画面」查看当前状态，不重放点击、上传或提交。归档筛选按屏宽换行，未记录会话类型的旧任务显示为早期任务。

[人设设置](../core/personality.md)在版本编辑器外显示云团的经验。概览、暂停和恢复、手动复盘接口均使用面板管理员会话认证。浏览页面只读，复盘不提交编辑中的人设草稿。

管理页面统一使用墨色文字、浅色表面、青绿主操作和无衬线字体。数字采用等宽数字，代码单独使用等宽字体。登录、空会话和总览共用[本地云朵插画](../../../webui-frontend/src/assets/cloud-glass.svg)。窄屏优先展示输入和操作区域，系统开启减少动态效果时关闭入场和悬浮动效。[配置抽屉](../../../webui-frontend/src/native/Drawer.tsx) 将敏感字段与概览隔开，各页面分别说明草稿与保存方式。

面板使用 [Native Shell 0.11.0](https://github.com/longbridge/nsh/releases/tag/v0.11.0) 的 Web 目标。[应用入口](../../../webui-frontend/App.tsx) 根据会话和 [路由表](../../../webui-frontend/src/native/routes.ts) 选择页面，工作区控制导航、抽屉和页面生命周期。21 个页面组件均由 NSH 定义，记忆库和关系图谱的渠道入口共用一个组件。数据页、配置页和运维页使用统一的原生页头、操作、滚动与反馈区域。决策追踪的队列指标和筛选、任务筛选、插件分类和搜索等在 NSH 中处理。详见[聊天页](../adapter-webchat/web-chat.md)及下列分组入口。

21 个页面的布局、表单与页面交互均使用 NSH。工作区以渠道或插件路径区分详情页，查询参数更新保留当前页的状态。旧 Web 编辑器、JSX 运行时和通用编辑器桥接已移除。[浏览器宿主](../../../webui-frontend/src/host.js) 处理请求、会话和浏览器专用能力，包括图谱画布、二维码、上传文件和媒体。宿主与聊天数据流仍使用独立的 `@preact/signals-core`，移植到其他平台需单独适配。

服务商删除、分享守护删除、表情删除、计划删除、备份恢复和身份变更使用页面内的 NSH 对话框。确认框的遮罩覆盖整个窗口，内部面板以可见窗口为中心，窄屏保留边距，内容过高时可纵向滚动。侧边抽屉保持原有停靠位置。回归用例检查取消后不会发起写请求。

性能对比脚本在同一 Linux 运行器上交替加载主分支与候选站点。总览和聊天使用模拟事件与 WebSocket，参数表单在 960 × 640 视口中接收相同的滚轮输入，校验内容移动及回到顶部后统计 CPU 和内存。记忆库使用 24 人目录，图谱包含 159 个节点和 247 条边，插件配置包含 16 个文本字段。三个详情页测量从导航到网络空闲且目标可见后两帧的 CPU 毫秒数，单列渲染器脚本、布局与样式计算耗时。

宿主保管会话令牌，通过同源 HTTP 和 WebSocket 访问原接口。退出或凭据失效后关闭连接，历史记录与查询参数由宿主同步给 NSH。构建时预加载浏览器宿主，导航优先复用 NSH 生成的 180 像素图标，图谱绘制库在进入图谱后加载。CI 生成一次静态站点，浏览器回归和 Linux 发布构建使用相同产物。Axum 为 WebAssembly 返回 application/wasm，HTML 需重新验证，带内容哈希的面板资源、NSH 引擎、宿主和图标允许长期缓存。未带指纹的入口及清单仍须重新验证。

管理外壳桌面导航默认收为图标，名称通过统一悬浮提示展示。新布局使用独立偏好键`yt_admin_navigation`，首次升级时旧`yt_sider=expanded`不再覆盖图标默认值，之后手动展开/收起的选择仍会保存。侧栏与顶部的导航、主题、管理员图标支持鼠标悬停提示、键盘聚焦提示和Escape关闭，点击后收起提示；链接保留可访问名称与当前页标识，提示在body浮层显示以避开侧栏滚动裁切。管理员菜单改为点击打开。触屏导航抽屉始终显示文字，不依赖悬停；连接状态与页面正文保持直接可读。

[品牌图标](../../../webui-frontend/src/brand.js) 优先使用 NSH 包内的 180 像素图标，登录页、导航和聊天共用 NSH 图标控件，由浏览器从页面读取本地包内的图片地址。缺少该图标时回退到原图。

[工作台样式](../../../webui-frontend/src/styles.css)让自动填充后的输入区沿用当前主题的表面色、文字色和光标色。登录密码保留浏览器的 `current-password` 提示，首次设置使用 `new-password`。强制颜色模式由浏览器控制。能力账本的渐变、阴影和入场动画只应用于对应的面板，标题和按钮中的同名文字保留透明背景。

[导航组件](../../../webui-frontend/src/native/Navigation.tsx) 通过 NSH 实现主导航、顶栏、快捷命令筛选和菜单开关。[浏览器导航控件](../../../webui-frontend/src/native/navigation-host.js) 负责 SVG 图标、悬浮提示、锚定菜单、快捷键和命令搜索框的焦点与输入法处理。[主题与布局偏好](../../../webui-frontend/src/store/ui.js) 保存在浏览器中。主题、导航折叠和心情独立订阅，心情变化不会重复写入主题样式。`dashboard-flow.spec.js` 覆盖默认图标、键盘和悬停提示、Escape、展开持久化、主题与账号菜单、命令搜索和手机导航。

桌面导航收起时宽 64px，展开后两栏共 276px。一级入口分为对话、总览、追踪、记忆和配置，二级菜单显示所在分组。宽度不足 900px 时，抽屉列出全部入口。选中项用底色和字重标识。按 Ctrl+K 或点击命令面板可按页面、渠道或关键词检索，方向键选择，回车跳转，Escape 关闭。

决策页将五项处理计数收进同一统计区，调度策略使用次要文字；列表突出原因、动作和时间，完整会话编号保留在提示及详情中，不再在每张卡片重复长内部ID。列表使用键盘可选按钮，详情仍保留原始事件和来源，未修改判断或执行逻辑。`trace-flow.spec.js`新增1280/960/390像素、展开名称不截断、长编号无横向溢出及键盘选择回归，GitHub Actions保存浅色/深色截图 `admin-layout-screenshots`；截图使用模拟数据，不代表真实模型调用结果。

自知核心插件的连接配置页提供本地上传、GitHub/官方下载链接及服务器inbox导入，显示实际验证回执、启停与回退。`/api/extensions`复用管理员会话校验，仅该上传路由提高JSON请求体限额；具体协议及执行边界见[自知](../extensions/plugins/self-manager.md)。

Web 聊天页复用五域图标栏和工作区顶栏，桌面的二级导航替换为会话列表。侧栏底部“管理控制台”可回到总览，其他页面仍使用原管理外壳。模型选择位于输入区底部，Router / Chat / Agent、上下文及调用统计收进默认关闭的会话信息抽屉，速度统一显示 `t/s`。聊天页直接采用动态视口高度，浏览器可用空间缩小时同步限制输入区位置，不必等待 NSH 刷新宿主尺寸。接口、指标口径和界面行为见[Web聊天](../adapter-webchat/web-chat.md)，旧配置键兼容见[模型角色](models.md)。配置热重载继续安装用量统计与会话指标保存器，避免保存模型服务后统计中断。

总览对 HTTP 历史快照做全量替换，快照返回后先同步完整列表，后续逐帧合并，只传新增的事件摘要。显示窗口循环复用 8 行，新事件占用移出窗口的行，保留的摘要随原节点移动。52 周日历采用单层列优先网格，未变的热力网格和小时柱复用原节点。计数动画只在显示的整数变化时更新文本，达到目标值后停止请求动画帧。聊天输入及详情控件在进入聊天时加载。

[通用弹窗](../../../webui-frontend/src/native/Modal.tsx)在当前窗口居中淡入，四周至少留 12px，超高内容在面板内滚动。快速跳转和表情原图预览也在窗口中央显示。侧边抽屉和依附按钮的菜单保留原有位置。普通删除、取消和恢复操作使用常规按钮配色，确认提示仍说明操作后果。

[总览](../../../webui-frontend/src/native/Dashboard.tsx)将渠道状态、操作和四项指标放在同一块摘要面板中。标题、数值和趋势线按可用空间排布。按钮的玻璃边缘只绘制在可点击的外层，避免给同名文字重复描边。模型筛选用浅色底标记选中项，时间维度用滑动选块。绿色表示正常状态和数据强度，P95 峰值用独立的同色系强调色，红色用于异常和高负载。

[总览样式](../../../webui-frontend/src/views/Dashboard.css)仅在此页为标题、数据和图表加载 Figtree 可变字体的拉丁子集。中文、模型名称和动态事件正文沿用系统字体，保持动态文本的测量宽度。[打包脚本](../../../webui-frontend/scripts/embed.mjs)将字形和 OFL 许可随应用发布，浏览器无需访问外部字体服务。面板、摘要光带和[小时柱](../../../webui-frontend/src/components/HourBars.css)仅在挂载时播放入场动效，系统要求减少动态效果时关闭入场、滑动和计数动画。

[数据和图表宿主](../../../webui-frontend/src/native/dashboard-host.js)复用浏览器连接，在本地维护事件和热力图，向 NSH 传送近期事件摘要、小时桶和热力图引用。计数、折线、柱状图及热力网格保留为浏览器控件。小时图按容器尺寸调整柱宽和时间刻度密度，窄屏保留文字字号与完整的 24 组收发详情。

总览 `GET /api/dashboard` 从同一 SQLite 快照返回当天计数及完整24个小时的 `hour_series`，不依赖最近500条事件推算消息量。`utc_offset_minutes` 接受浏览器当前时区偏移（-840至840分钟，兼容未传参数时默认北京时间），消息、决策和今日模型用量使用同一日边界，累计用量不随时区改变；数据库查询失败返回错误，不用0替代。接口附带真实平台状态，页面分别展示 QQ 官方 Bot 与 OneBot 的连接情况，停用的 OneBot 不代表官方 Bot 断开。

运行指标和事件流独立并行加载，取消离开页面后的请求。请求失败保留各自上次成功数据并提供具体重试提示，首次失败显示“暂不可用”，不伪装为“今日暂无消息”。有权威小时统计时，实时事件仅合并到事件列表并触发计数刷新，不另加一遍图表数量；旧后端没有该字段时保留事件聚合兼容。回归覆盖慢指标不阻塞事件、失败/恢复、异常响应、官方在线而 OneBot 离线，以及跨日/半小时时区边界和超过500条原始消息。

新增管理员认证下的 `GET /api/memory-spaces`，用于[独立记忆空间](../core/memory-spaces.md)目录；原跨渠道身份绑定接口 `POST /api/memory-spaces/identities/bind` 已在 V27 移除，读取及迁移不自动执行模型整理。新增 Web 聊天渠道接口 `/api/chat/sessions`、`/api/chat/messages`、`/api/chat/send`、`/api/chat/status`，以及读取聊天媒体附件的 `/api/chat/media/{id}`（接受 Bearer 头或 `token` 查询参数），规则见 [Web 聊天接入](../adapter-webchat/web-chat.md)。

记忆人物列表、画像卡片及选中人物默认以昵称和“QQ 官方用户”标识官方身份，已知QQ号仍显示 `QQ <号码>`；不再把包含AppID/OpenID的内部主键排成多行。完整主键仅在选中人物的“身份标识”折叠项中供管理员查看，后台请求仍使用原ID。人物API优先返回事件已保存的真实头像，再使用注入的渠道头像解析器；未提供或加载失败时显示昵称首字。浏览器回归覆盖官方头像显示、失败回退、折叠标识及窄屏。

侧栏新增 `/logs` [运行控制台](../runtime/console.md)，运行日志与进程接口沿用管理员 Bearer 鉴权。配置提交时同步登记用于日志脱敏的新凭据。

- Rust Axum 后端提供受保护的 `/api/*`、`/ws` 和嵌入式静态前端；登录与状态接口例外处理。
- NSH Web 管理页面提供总览、决策追踪、任务、配置等入口；WebSocket 推送观测事件，用于 UI 展示。
- 总览与决策追踪按本地 `msg_id` 合并同一条 `MessageReceived` 的 HTTP 历史和实时推送，保留持久事件编号用于分页。HTTP 请求期间到达的新事件会并入返回结果；不同消息编号即使文字、作者和时间相同也分别显示，缺少编号时不按正文猜测去重。
- 总览记住最近 2000 个已见消息编号，避免重复推送叠加小时图。收发数、决策数和运行中任务数由受保护的 `/api/dashboard` 返回，相关实时事件触发约一秒合批刷新，避免已被快照计入的事件再次累加。请求失败保留最近一次数据并显示错误。
- WebUI 的 HTTP 路由可使用已绑定的 TCP 监听器启动，记忆库接口回归直接复用该入口以避免并行测试抢占临时端口。
- 工作台有独立「定时任务」页，使用受管理员会话保护的 `/api/schedules`。规则见 [定时任务](../core/scheduler.md)。
- 插件能力的会话范围与启停通过管理员会话保护的 `PATCH /api/capabilities` 更新，字段及权限规则见[扩展宿主](../extensions/host.md)。
- 插件调用历史接口 `GET /api/plugins/{name}/history` 也由管理员会话保护，返回持久化调用的来源与状态元数据。查询范围与记录覆盖见[扩展宿主](../extensions/host.md)。
- 管理员接口 `GET /api/platforms` 返回各通道的运行状态与非密钥账号标识。官方机器人配置经现有配置 API 验证，读回时掩去 AppSecret，配置变更提示重启。通道行为见 [QQ 接入](../adapter-qq/qq.md)。
- 决策 Trace 和任务数据库是不同事实来源：Trace 记录过程、任务终态以持久化任务状态为准。

图库列表额外返回采集图的识别状态、用途与待审原因；关系节点详情单独按需读取画像、观察和互动依据。接口沿用管理员认证，不返回图片来源地址或 provider 密钥。

记忆库提供统一人物、参与会话、按需出处、原始发言、人物活跃统计、画像版本历史和显式整理画像接口，均注册在现有 session 保护层内；页面详情见[上下文与记忆](../core/memory.md)，不重复维护业务规则。

## 边界

- 面板页面存在不代表对应业务闭环已经实现，尤其[知识库](knowledge.md)仅为占位。
- 管理面板不应直接裸露公网；启用管理员密码和受控访问。

## 对应实现（本页负责的主源码）

- [`crates/webui/src/auth.rs`](../../../crates/webui/src/auth.rs)
- [`crates/webui/src/dashboard.rs`](../../../crates/webui/src/dashboard.rs)
- [`crates/webui/src/events_api.rs`](../../../crates/webui/src/events_api.rs)
- [`crates/webui/src/lib.rs`](../../../crates/webui/src/lib.rs)
- [`crates/webui/src/overview.rs`](../../../crates/webui/src/overview.rs)
- [`crates/webui/src/state.rs`](../../../crates/webui/src/state.rs)
- [`crates/webui/src/static_files.rs`](../../../crates/webui/src/static_files.rs)
- [`crates/webui/src/ws.rs`](../../../crates/webui/src/ws.rs)
- [`webui-frontend/src/event-feed.js`](../../../webui-frontend/src/event-feed.js)
- [`webui-frontend/src/native/Workspace.tsx`](../../../webui-frontend/src/native/Workspace.tsx)
- [`webui-frontend/src/native/Navigation.tsx`](../../../webui-frontend/src/native/Navigation.tsx)
- [`webui-frontend/src/native/Panel.tsx`](../../../webui-frontend/src/native/Panel.tsx)
- [`webui-frontend/src/native/DataPages.tsx`](../../../webui-frontend/src/native/DataPages.tsx)
- [`webui-frontend/src/native/OpsPages.tsx`](../../../webui-frontend/src/native/OpsPages.tsx)
- [webui-frontend/src/native/ProfileFields.tsx](../../../webui-frontend/src/native/ProfileFields.tsx)
- [webui-frontend/src/native/DataControls.tsx](../../../webui-frontend/src/native/DataControls.tsx)
- [webui-frontend/src/native/OpsControls.tsx](../../../webui-frontend/src/native/OpsControls.tsx)
- [`webui-frontend/src/native/Dashboard.tsx`](../../../webui-frontend/src/native/Dashboard.tsx)
- [`webui-frontend/src/native/Login.tsx`](../../../webui-frontend/src/native/Login.tsx)
- [`webui-frontend/src/native/PlatformHub.tsx`](../../../webui-frontend/src/native/PlatformHub.tsx)
- [`webui-frontend/src/native/Trace.tsx`](../../../webui-frontend/src/native/Trace.tsx)

## 验证入口

[弹窗位置检查](../../../webui-frontend/tests/modal-geometry.js)分别测量内容面板和遮罩，覆盖模型服务、机器人管理、备份、表情包、人设、定时任务、插件会话范围、分享守护和快速跳转。浏览器测试使用模拟数据。

- [自动填充外观检查](../../../webui-frontend/tests/autofill.js)在 Chromium 中模拟自动填充状态，比较登录密码框和账本搜索框前后的渲染像素与文字颜色。测试只使用模拟输入，不读取浏览器保存的密码。
- [登录、会话与导航回归](../../../webui-frontend/tests/login-flow.spec.js) 覆盖受保护页面、首次设置、错误密码、成功登录和会话失效，以及备份、MCP 和知识库之间的页面切换与后退。

- [`crates/webui/tests/auth_status.rs`](../../../crates/webui/tests/auth_status.rs)
- [`crates/webui/tests/pages_api.rs`](../../../crates/webui/tests/pages_api.rs)
- [`webui-frontend/tests/dashboard-flow.spec.js`](../../../webui-frontend/tests/dashboard-flow.spec.js) 验证快照／推送去重、加载期间的新消息、相同文字的不同消息及统计不重复累加；CI 同步运行。

事件去重修复以浏览器模拟 HTTP／WebSocket 验证交接时序，尚未部署验收。生产排查中对应“1”的消息与事件各只有一条，未发现该消息重复摄取；修复没有修改历史消息或事件数据。

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

V12在现有session保护层注册 `/api/capabilities`、`/api/tasks/{id}/runtime` 与 `/api/tasks/{id}/control`；能力目录、会话范围与任务操作继续由后端核实。

「任务回放」提供执行记录和归档检索两个视图。管理员可新建[手动工作区](../core/tasks.md#沙箱文件和浏览器)，处理文件、接管网页并下载[任务成果](../core/tasks.md#任务成果)。窄屏将任务列表和详情纵向排列。浏览器页面只显示图片和文字控件，远端 HTML 不在管理面板执行。宿主将文件和票据保留在当前页面内存，切换登录会话时清空浏览器画面。下载由宿主携带登录凭据请求，链接不含令牌。

Linux CI 在[面板接口测试](../../../crates/webui/tests/pages_api.rs)的临时服务中运行 `workspace_http_docker_round_trip`，使用真实沙箱验证二进制上传、预览、导出复用、认证下载、导入和归档，检查浏览器会话创建与关闭。桌面和手机布局回归使用模拟接口，Chromium 网页交互另用离线测试页。

决策追踪增加真实消息处理统计与待判断、已领取、执行中、待核实筛选，读取受认证保护的 `/api/decisions/status`。返回数据来自消息持久状态，支持会话编号、状态和0–100条限额；机器人和self不进入统计。批次入口、消息数、实际作者和锚点随新Trace事件展示，旧事件缺少字段时不补造。页面每10秒在可见时刷新状态，异常显示错误而非假造空队列；待核实只有查看入口，不提供盲目重试。

「决策记录」可按浏览器所在时区选择日期，与事件类型及会话筛选同时生效。`/api/events` 使用 `from_ts`（含）和 `until_ts`（不含）按 Unix 秒检索，并返回 `has_more` 供同日分页。历史记录暂停插入实时流事件，清除日期恢复实时视图。「消息处理」继续显示当前持久状态。

浏览器回归：[`webui-frontend/tests/trace-flow.spec.js`](../../../webui-frontend/tests/trace-flow.spec.js)，覆盖桌面/窄屏布局、批次/即时归属、失败不冒充忽略、队列筛选和只读状态。`pages_api.rs`验证认证、来源姓名、过滤、统计与只读未知执行状态。

处理状态新增failed筛选和“已停止重试”统计，返回并展示decision_error；累计次数标为失败数，不再误标为每条消息都必须重试。永久Decision错误显示网关暂停原因，状态读取不触发重试。浏览器与API回归覆盖旧11次记录的停止原因、认证及只读行为。

新Decision Trace显示本轮群聊热度、近2分钟消息/参与人数、实际采用的参与间隔及“自然接话”模式，沿用现有标签与布局，不增加额外解释文案或写配置请求。旧事件没有热度字段时隐藏此区，不补造数据。trace-flow浏览器回归覆盖新字段与桌面/390像素窄屏展示；事件数据仍是判断记录，不能当作实际发送回执。

Trace的policy版本5可展示“计划表情”的类别及云团专属/其他图库/优先云团范围；它是Decision的已校验计划，实际图片发送以BubbleSent回执为准。旧事件没有计划字段时不补造，trace-flow浏览器回归同时覆盖新计划标签与既有热度/失败状态。


V20 复用管理员 Session 保护层注册夸克链接守护的五个 GET/POST/DELETE 接口；API 实际实现见 [`crates/webui/src/schedule_api.rs`](../../../crates/webui/src/schedule_api.rs) ，业务规则由[统一每日只读工具调度](../core/scheduler.md)维护。按钮不直接执行外部 Shell，使用核心 ToolRegistry 及 SQLite 状态。此源码修改尚未经过真实夸克账号联调。

插件中心使用共享 `/plugins/:name` 独立配置页，复用已认证插件与能力API；设置草稿、secret保留、应用等待、会话范围和工具参数查看保持。QQ空间使用该模板配置可见范围与额度，没有单独Cookie表单；插件已加载不等于已完成真实发布。详见[宿主](../extensions/host.md)和[QQ空间](../extensions/plugins/qzone.md)。


服务连接配置页新增“检查连接”，只检查已保存且已启用的腾讯文档或夸克插件，调用公共认证探针 API，明确呈现返回结果或错误；不保存 Token 到前端状态回显。Token 环境变量名、secret 和创建分享/文档写入开关仍由通用元数据表单提供。回归包括真实 API 注册表/认证/持久开关与浏览器配置保存后检查，QQ空间原有参数契约与启停保持。

连接结果按当前插件标识关联，切换详情页后不把旧请求成功显示成新插件已连接。账号操作者统一使用主配置 security.super_admin_qq，插件页不复制 owner 设置。

通用配置 API 会拒绝更改或漏传已有主人字段。请使用[主人验证](../runtime/management.md#主人验证)管理身份。聊天权限的变更会返回 `requires_restart`，原值未变时不重复提示。

## QQ 验证码登录

首次设置仍使用管理员密码。管理员验证官方私聊并明确开启登录后，登录页显示「密码登录」和「QQ 验证码」。[NSH 宿主能力清单](../../../webui-frontend/nsh.json)单独放行 `auth.qq.send` 和 `auth.qq.login`。QQ 登录与密码登录均签发有效期 24 小时的内存会话。退出后可再次使用密码，官方 Bot 断线或主动消息受限时也可使用密码。请仅通过受控网络访问控制台。

- 公开的 `GET /api/auth/status` 只返回 `need_setup` 和 `qq_login`。页面不会自动发码。`POST /api/auth/qq/send` 只接受空 JSON 对象，服务端核对应用、连接、已保存私聊主人以及独立的登录绑定，不接受客户端指定收件人。QQ 确认发送后返回本页临时票据，不代表客户端已读。
- `POST /api/auth/qq/login` 以 JSON 提交 `ticket` 和 8 位字符串 `code`。仅最新的一次请求有效，验证码自申请起 5 分钟内限用一次。错误 5 次、收码人变更、关闭绑定、超时、发送未确认或重启都会让它失效。每次发送至少间隔 60 秒，单个进程每小时最多发起 5 次。验证码、票据和限频计数仅驻留内存。
- [登录服务](../../../crates/webui/src/qq_login.rs)把收码标识和管理员密码的盐保存在 `state_kv` 的 `admin_qq_login` 键。重设密码后须重新验证绑定。关闭登录或更换收码账号会撤销已签发的 QQ 会话，WebSocket 在推送事件前再次校验会话。密码会话保留。真实投递需由实际接收人确认，CI 使用模拟收件人和模拟官方接口。

## 账号连接向导

账号连接向导在 AppState 保存有界、会话绑定的临时进度，所有授权接口位于现有 API 会话中间件之后；重启清除待授权流程，插件设置和官方 CLI 已保存的登录沿用持久目录。前端向导与配置补丁行为见[扩展宿主](../extensions/host.md#账号连接向导)，不新增公开回调路由。

## 云团任务与沙箱设置

定时任务页默认显示「云团任务」，原入口移到「固定工具」标签，规则见[调度功能](../core/scheduler.md)。界面复用面板卡片、主题变量与移动端单列布局。每日时间和日志日期输入框跟随面板明暗主题。任务页展示模型/Bash状态、自然语言要求、工具选择、每日时刻、预算、失败与带日期的执行记录。进入队列与完成分开显示，详情链接选择对应任务。

运行参数新增 Bash 配置卡片，保存保留现有其他节和密钥掩码还原机制。环境检查使用进程当前加载的配置，不使用草稿；配置修改需重启。预检不执行任意命令、不部署依赖。[浏览器回归](../../../webui-frontend/tests/agent-schedules.spec.js)覆盖 Agent 计划与沙箱表单，旧工具计划继续由 tasks-flow 验证。

## 机器人管理页

机器人管理页显示连接状态、主人、运维授权、插件维护、带日期审计和进程守护重启。只有经本人发信验证并额外开通登录的官方私聊才能接收登录验证码。页面区分已保存与当前生效的主人，授权失败保留草稿，刷新不覆盖未保存授权。完整行为和接口归属见[机器人管理](../runtime/management.md)。

`Extras` 新增可选 `avatar_resolver` 槽位，由平台适配器注入头像 URL 解析器供记忆库接口使用，避免 WebUI 状态与具体平台硬绑定。

受管理员认证保护的 `GET /api/memories/platforms` 返回各接入平台（`onebot`、`qq_official`、`web_chat`）的人物、记忆、摘要与图谱节点/关系计数；`/memories` 与 `/relations` 入口路由通过共享 `PlatformHub.tsx` 先展示按平台隔离的概览卡片。宿主在进入概览时并行读取渠道连接和记忆统计，首屏复用同一次读取。返回时可以先显示当前会话最近 15 秒内的完整快照，同时重新读取最新值。快照仅存在内存中，退出时清除。刷新时重新请求，退出会话或离开页面会取消在途请求。单个接口失败时保留另一侧信息并提供重试。旧人物链接在路由解析时直接改写，跳过概览请求。卡片按钮进入对应的 `:platform` 详情页。[`state.rs`](../../../crates/webui/src/state.rs) 以通用 `config_hooks` 替代原 `napcat_token_slot`，新增可选 `web_chat` 渠道槽位与注入式 `config_validators`（渠道配置校验与重启提示由装配层提供，WebUI 不依赖任何渠道类型）；[`events_api.rs`](../../../crates/webui/src/events_api.rs) 同步按 `memory_aliases` 排除 `self` 别名消息（V27 起该视图为渠道原生、无跨渠道别名），[`ws.rs`](../../../crates/webui/src/ws.rs) 在完成 WebSocket 升级握手前订阅 `EventBus`，消除握手刚结束时丢失紧随配置/状态事件的竞态。

前端外壳统一了聊天与管理页面：默认路由 `/` 进入聊天界面 `/chat`，原仪表盘保留在 `/dashboard`；左侧主导航按「对话 / 数据 / 接入与扩展 / 模型与配置 / 系统」分组，聊天视图额外包含会话列表与可折叠上下文面板，管理视图复用同一套设计 token 与组件。

清扬的连接配置增加抖音官方CLI私有扫码卡片，二维码通过当前管理员Bearer请求转Blob展示，过期和离开流程回收；确认扫码后显式提交一次检查。API与界面验证边界见[抖音插件](../extensions/plugins/douyin.md)。

## 共享工作空间界面

[颜色定义](../../../webui-frontend/src/native/palette.ts) 同时供 NSH、画布与[网页样式](../../../webui-frontend/src/styles.css)使用。顶栏仅切换明暗模式，旧版的自选配色会在启动时清除。导航与明暗偏好各自保留。当前页通过 `aria-current` 标记。

每页使用一个真实的 `h1`，管理顶栏显示当前位置，SPA 路由更新文档标题。页面首个键盘入口“跳到主要内容”直接聚焦标题；窄屏仍用NSH 抽屉。首次访问跟随系统明暗偏好，显式切换后保留本地设置；切回系统当前主题时恢复跟随系统。面板宿主声明 `color-scheme` 并应用本地偏好，运行时同步系统变化、跨标签页设置与 UA 控件主题。共享规则提供清晰焦点、强制颜色模式当前页标记、触屏导航最小 44px 点击范围和减少动画支持。

[用量热力图](../../../webui-frontend/src/native/Dashboard.tsx) 调用受保护的 `GET /api/dashboard/token-heatmap`。服务端按查询中的固定 UTC 偏移（分钟，默认 480，允许 ±840）统计含当天的自然日，`days` 默认 364，限 7 到 366。可按 `model` 筛选，留空或传 `all` 查询全部模型。SQLite 同一读事务返回模型列表、每日用量和周一开始的 7×24 分时累计。Rust 对非零样本分别计算日度与分时 P95，达到阈值的格子标注峰值。估价按每百万 Token 的未缓存输入 0.50 美元、缓存命中 0.10 美元、输出 2 美元计算，仅作参考。

总览按月份标记最近 52 周，也可切换到 7×24 时段。选择格子或用方向键查看详情。窄屏横向滚动时固定星期列，初次加载、切换维度和调整窗口大小时让所选格子保持可见。图表宽度不足 552 像素时，分时视图一次展示 12 个完整小时，打开时对齐所选时段所在的半天。模型切换取消旧请求，加载失败可重试，空数据独立提示。刷新总览也会更新热力图。

总览指标根据内容容器宽度采用 4 列、2 列或 1 列，使指标均匀分布。主内容列在容器宽度不足 820px 时堆叠，适应展开导航后可用空间变化，视口断点作为兼容回退。滚动容器使用标准 `scrollbar-width/color`，旧 WebKit 样式仅位于不支持标准属性的 fallback 中。项目仍以 ES2022 为目标，保留兼容的复制后排序/反转写法，不为静态扫描改成 ES2023 API。

[代码展示控件](../../../webui-frontend/src/native/data-api.js) 的高亮保持原始 JSON 文本，不重复渲染键的冒号；复制只在剪贴板 Promise 成功时显示“已复制”，权限拒绝或接口不可用时显示失败并允许重试。

在 PR 描述中加入 `<!-- compare-channels -->` 可在 GitHub Actions 中运行[渠道页性能对照](../../../webui-frontend/scripts/compare-channels.mjs)。基线需要 base SHA 上成功 CI 的未过期静态站点。两版同机交替运行，预热后各取 15 个独立浏览器上下文。每个请求固定延迟 35 毫秒，比较冷启动、从知识库返回后首次显示数据和返回后显示新计数的下一帧，统计 P50、P90 和首访静态资源体积。使用模拟 API，不能推断真实网络或数据库耗时。

在 PR 描述中加入 `<!-- compare-live -->` 可运行[总览与聊天性能对照](../../../webui-frontend/scripts/compare-live.mjs)，基线条件同上。同一 Linux runner 交替启动独立 Chromium，舍弃一对预热，再测 6 对。每页从 80 条记录开始，模拟 HTTP 固定等待 15 ms，实际通过回环 WebSocket 发事件。每次加载预热 3 条后测 24 条，两版采用相同的 150 至 166 ms 目标间隔序列，避免固定 150 ms 与 60 Hz 屏幕刷新同步，前一条显示后才发送下一条。总览用 MessageReceived，聊天用 BubbleSent 触发增量读取。

每版每页汇总 144 次从浏览器接收事件到正文进入视口后下一动画帧的 P50 和 P95。另取 6 轮资源指标的中位数，包括负载期间 Chromium 进程组 CPU（单核满载为 100%）、静置并回收后进程组 PSS（不可用时整组改用 RSS）、页面 V8 堆与 DOM 节点数。这组结果仅代表模拟负载下的浏览器开销，不能衡量服务端、QQ 网络、模型生成或实体屏幕延迟。

浏览器回归在 GitHub Actions 执行：`dashboard-flow.spec.js` 覆盖 1440/960/390 宽度、跳转焦点、路由标题、导航语义、系统主题与显式偏好、强制颜色和减少动画；`trace-flow.spec.js` 覆盖渠道卡片的亮暗主题与标题透明度、长标识、JSON 内容及模拟剪贴板失败/成功；`chat-flow.spec.js` 覆盖共享主题、单一主标题与键盘入口，并保留模型选择、t/s、上下文和抽屉流程。`modern-workspace-screenshots`、`admin-layout-screenshots`、`chat-ui-screenshots` 是模拟 API 的界面证据，不代表真实模型或 QQ 发送验收。

## 能力账本

在总览点「能力账本」，或通过命令面板打开 [`/capabilities`](../../../webui-frontend/src/native/CapabilityLedger.tsx)。[页面数据](../../../webui-frontend/src/native/data-api.js)通过管理员接口 `GET /api/capabilities/ledger?days=7` 读取，支持最近 24 小时、7 天或 30 天。切换时忽略迟到的旧请求。刷新失败时仅保留同一时段的上次数据。

- 桌面左右并排，窄屏上下排列，每本账按自身内容确定高度。切换渠道后，较长的协议清单可以换行。
- 云团自己的账汇总全部渠道。模型用量明细显示按角色统计的调用记录、令牌总量和独立的耗时记录数。决策截断和正文截断分行显示恢复与未恢复次数。正文按实际重试结果统计，有效短答与渠道送达分开核对。启用和待确认记忆始终显示当前可见总数。识图、复看和文件成果分开计数，识图或复看失败时提供追踪入口。模型和沙箱的配置状态不证明服务连通。
- 渠道账分别显示来信、回应轮次和回复消息。分段回复只在首条计时，私聊与 @、其他群聊分开显示样本数、中位数和 P90，缺少样本时不显示零秒。时长按消息时间戳近似计算，包含群聊等待。协议声明、连接状态、渠道调用和任务回执另列。切换渠道只改变渠道账和清单的协议对照。
- 清单按[能力归属](../extensions/host.md#能力归属与调用记录)筛选当前注册的工具和技能。管理开关、协议支持和实际授权各自独立。下方列出所有渠道最近 12 条成果或发送更新，链接跳转到任务回放。文件数表示该版本的成果，不能据此推断对方收到附件。

[`webui-frontend/tests/ledger-flow.spec.js`](../../../webui-frontend/tests/ledger-flow.spec.js) 使用模拟数据检查渠道切换、搜索、分页、回执、窄屏键盘操作和时段竞态。窗口在 320、360、390 和 1376 像素之间切换时也会检查两本账末行的边距。接口认证和字段范围由 `crates/webui/tests/pages_api.rs` 覆盖。

## 云团记忆与图片输入

记忆导航和全部渠道页提供独立的 [云团记忆](../core/memory.md#云团自己的记忆库)入口 `/memories/self`。列表按使用中、待确认和已暂停筛选，启用与删除均显示内容供复核。渠道页面仍独立展示人物资料。决策追踪将 `retort` 标为回怼。网页聊天可选图或粘贴图片，支持预览、移除和带问题发送，详见[网页聊天](../adapter-webchat/web-chat.md#发图片给云团)。

「云团记忆」分记忆库、成长日记与试试召回，管理员可设置重要性和联想词、翻阅按天汇总的经历及查看最近一次纠正后的反馈进展。具体范围见[成长日记](../core/memory.md#成长日记与联想)。

决策追踪显示决策耗时、直接短答、初选记忆条数和近期火气。补查后单独显示命中条数，零条与没有补查可区分。历史事件接口按本页锚点批量关联本会话的真实发送记录，按消息时间戳显示从发言到决策完成、首条回复的近似秒数。同一会话锚点的模型记录显示判断累计、对话与识图累计、后两者的单次最长请求和最长排队用时。并行调用的累计值可能超过首条回复的等待时间，缺记录时留空。追踪页标明闲聊、读图和复看方式。只有能关联本轮已保存且来源仍有效的复看记录才显示“已重新读图”。它仅证明重新读取过图片，不保证文字识别正确。申请过复看、已有回执但缺少记录时显示“未取得复看记录”。实时事件缺少回执时不推算耗时，刷新历史后再查看。统计不修改原事件。[接口测试](../../../crates/webui/tests/chat_api.rs)核对首条、跨会话过滤和无回执情况。引用接话有独立标记。复看成功须有本轮匹配的读图记录，失败时按同一会话和请求关联受限原因码。没有失败记录时仅提示尚无复看凭据。

[事件名称与摘要](../../../webui-frontend/src/fmt.js)提供“复看完成”和“正文截断重试”两种筛选项。历史决策依据事件顺序关联同一会话与原消息的后续记录，分别标出决策和正文的恢复结果。复看成功且有完成记录时显示本机识字或视觉模型尝试次数及复看耗时。旧数据没有路径凭据时只显示已核实的信息。

成长日记视图只在取得数据后挂载。切换视图或翻页只读取所选范围，延迟返回的旧请求不会覆盖新的筛选结果。
