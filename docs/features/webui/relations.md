# 关系图谱

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已有数据与页面（质量依赖归纳）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 关系边和事件查询、图谱展示以及归纳增量更新。

## 实际行为

图谱、关系依据及人物详情按[核心独立空间](../core/memory-spaces.md)读取，前端选择和详情请求均携带当前空间。当前取消跨渠道关系复用：节点仅含本渠道真实人物与 `self`，关系边及互动依据仅含来源和两端均属于本渠道的记录。V25留下的跨渠道关系快照保留供审计，不参与图谱或Bot关系查询；记忆资料仍保留。已明确确认的人物在同一空间内合为一节点，不猜测未绑定QQ号/OpenID。

官方人物的副标题显示“QQ 官方用户”，不展开内部AppID/OpenID主键；节点头像优先读取官方事件保存的地址，缺失或失败沿用本地占位。QQ数字身份继续使用原QQ头像解析器。

人物详情的画像按记忆库中已确认的跨通道人物关联展示，同字段采用较新的有效原话。图谱节点、互动关系和图像观察仍保留原身份归属。参见[记忆库](../core/memory.md)。

- `relations` API 查询数据库中人物关系与事件，前端绘制关系图谱。
- 关系数据来源于每日归纳及消息互动统计；可视化展示的是记录和推断，不能当作人的实际关系或意图已证实。

节点详情按需读取本人原话画像、图片观察和互动依据，首屏仍只加载轻量图谱；快速切换节点会取消旧请求。视觉猜测与原话出处区分展示，截图昵称不能直接确认为实际人物关系。

支持 `/relations?person=<person_id>` 在图谱加载后定位人物，供记忆库统一人物入口跳转；同一路由切换查询参数时同步选择，未知人物ID保持未选择状态。

## 边界

- 上游写入逻辑在[记忆与归纳](../core/memory.md)中维护，避免同一归纳算法在两个文档复制描述。
- 图谱交互变更见[关系图谱工作记录](../../changes/relations-rendering.md)。

## 对应实现（本页负责的主源码）

- [`crates/webui/src/relations.rs`](../../../crates/webui/src/relations.rs)
- [`webui-frontend/src/views/Relations.vue`](../../../webui-frontend/src/views/Relations.vue)

## 验证入口

- [`webui-frontend/tests/relations-flow.spec.js`](../../../webui-frontend/tests/relations-flow.spec.js)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

人物按需详情附加带依据、状态和来源会话的综合画像，供记忆页复用；读取需管理员认证。统一人物身份不改变Bot回复时的私聊来源隔离规则。

人物详情与别名查询使用核心层的平台无关 `memory_directory` 与 `memory_aliases` 视图；V27 起这两个视图为渠道原生（一个人物一张卡、无跨渠道别名）。`/api/relations` 通过 `AvatarResolver` 注入头像地址，并支持按 `platform`（`onebot` / `qq_official` / `web_chat`）筛选节点与关系边。

`/relations` 入口页先以按平台隔离的卡片展示各接入平台的状态及节点/关系计数，点击卡片后进入 `/relations/:platform` 原生关系图谱页；直接携带 `?person=<id>` 访问 `/relations` 时自动跳转到对应平台图谱并高亮目标人物。
