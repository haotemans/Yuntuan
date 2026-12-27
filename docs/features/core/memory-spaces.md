# 独立记忆与关系数据空间

[核心索引](README.md) · [记忆算法](memory.md) · [存储迁移](storage.md)

## 当前契约

[云团自己的经验](memory.md#云团自己的经验)按登记的空间核对互动和会话日记。跨渠道仅按做法类别统计不同空间数，达到门槛才共享内置短句。模型生成的复盘、原话、关系和个人档案不随做法共享，身份与权限映射保持独立。

`memory::spaces` 是核心存储边界，不依赖 QQ 适配器、网络框架或插件。渠道登记 `space_id`、会话和已出现的原始人物标识，模型上下文和管理员接口按空间读取记忆、画像、摘要与关系网。空间是同一 SQLite 文件内的独立数据分区，不是平台名称过滤；不另启进程、数据库服务或向量库。

实现入口：[spaces.rs](../../../crates/core/src/memory/spaces.rs)；结构迁移：[memory_spaces_v25.sql](../../../crates/core/src/db/memory_spaces_v25.sql)。

`register_space` 可建立任意合法渠道空间；`register_source` 在适配器消息事务内登记会话及人物来源，拒绝把同一原始身份或会话改归另一个空间。`chat_sql` 和 `scoped_sql` 只供可信宿主代码构造受空间限制的查询，HTTP 不接受任意 SQL。现有 `memory` 算法、夜间队列和回复上下文共用该边界；新增平台无须修改记忆模块中的 QQ 前缀判断。

## V25 迁移与后续写入

首次升级在同一迁移事务中，把旧库人物、身份、群名片、长期记忆、摘要、当前画像、画像版本、结构化记忆/事实/日记、关系边与关系事件，完整复制为 `onebot`、`qq_official` 两份初始快照。旧消息、图片证据、数据库原表、任务、凭据、配置和整理进度原样保留。历史渠道识别仅存在于这次兼容迁移；保留原始作者、会话、消息编号、时间与依据，不伪造官方 OpenID 或虚构出处。V27 随后按渠道裁掉这些跨渠道副本，详见下文「渠道原生化（V27）」。

`memory_space_records` 保存每个空间自己的完整行快照，`memory_space_people` 保存空间内人物目录，`memory_space_routes/origins` 保存真实渠道来源。`memory_space_migrations` 逐空间、逐集合记录原始数量与复制数量。重放迁移不会重新拷贝已经独立的数据；不是在每次启动时重新同步两份库。

快照和后续投影中的 SQLite REAL 字段使用扩展精度数值编码，避免默认 JSON 小数格式对关系信任分、熟悉度及增量造成舍入。回归逐位比较双精度值，生产副本按完整集合内容核对；不能只凭行数相同认定数据保留。

旧归纳和画像算法通过原写入接口工作，由数据库事务内的兼容触发器把变化投影到来源空间。后续修改、删除、新增都只影响对应空间；另一空间的初始副本保持不变。此过渡保留旧模型算法及回滚能力，不声称已删除所有旧表。聊天读取、平台记忆页面、人物画像版本、出处、关系节点详情和图谱都采用所选空间快照。无 `platform` 参数的旧管理员 API 保留原兼容行为，新界面与渠道调用显式指定空间。

夜间画像工作队列按实际原始渠道身份独立领取，已匹配身份也不把两侧后续发言合为一批；私聊仍保持原会话隔离。历史导入可以由管理员浏览，不代表同一资料已获准在任意群聊公开，Bot 召回继续校验原作者、引文、群/私聊和会话范围。

## 渠道原生化（V27）

记忆库与关系网不再强行兼容旧的 OneBot QQ 数据：任何渠道只保留自己渠道的记录，不存在跨渠道身份绑定。

- V27 迁移 [`native_channels_v27.sql`](../../../crates/core/src/db/native_channels_v27.sql) 删除 `qq_memory_links`、`memory_identity_links` 及其触发器与 `qq_memory_*` 视图；`memory_directory` / `memory_aliases` / `memory_processing_directory` / `memory_processing_aliases` 重建为渠道原生视图（一个人物一张卡，别名集合为空）。
- V25 迁移曾把每条旧记录复制进每个空间；V27 删除 `imported=1` 且 `space_id<>origin_space` 的副本，无法归属的 `legacy` 行只保留在 OneBot 空间。`memory_space_people` 同步删除跨空间人物行，并把 `directory_id` 归一为 `person_id`。
- 旧原表、消息证据与 `memory_space_migrations` 台账原样保留，便于审计与回滚；本次删除的是跨渠道副本与绑定关系，不是原始历史。
- 核心层移除 `bind_observed`、`memory::sync_platform_identity_links`；`POST /api/memory-spaces/identities/bind` 与 `[qq_official.memory_links]` 配置不再生效（配置字段仅保留解析兼容，值被忽略并告警）。

`scoped_sql` / `chat_sql` 的关系边与关系事件继续只返回 `origin_space` 等于所选空间、且两端均属于该空间的记录（`self` 除外）。QQ 号和 OpenID 只是渠道外部标识，核心使用适配器传入的稳定人物 ID；不按昵称、头像、相似原话或“两个 ID 都存在”猜测配对，也不共享权限。

## 接口与界面

- Rust：`register_space`、`register_source`、`for_chat`、`chat_sql`、`scoped_sql`、`space_profiles`、`native_subject`、`catalog`。
- 管理员目录：`GET /api/memory-spaces`；原 `GET /api/memories/platforms` 为同一目录的兼容入口。
- 原记忆、人物、画像历史、出处、关系 API 使用 `platform=<space_id>` 选择空间，仍受管理员认证保护。不同空间可有相同目录 ID，但不能因此取另一空间的新数据。

## 整理和验收边界

本次“整理”是保留历史的结构迁移、空间内目录归并、有效资料展示和来源核验，不批量调用模型重写220个人物，不删除失败记录，也不把 `request_failed/storage_failed` 改成成功。空内容、null/undefined、重复主题与有效原话筛选沿用现有查询规则；模型提炼质量仍需另行验证。

核心回归见 [spaces/tests.rs](../../../crates/core/src/memory/spaces/tests.rs)：V24 升级、渠道原生裁剪、重放幂等、修改/删除隔离、跨渠道身份不再合并、第三个无 QQ 前缀的渠道，以及来源和画像保留。管理员 API 回归见 [memories_api.rs](../../../crates/webui/tests/memories_api.rs)，浏览器见 [memories-flow.spec.js](../../../webui-frontend/tests/memories-flow.spec.js) 与 [relations-flow.spec.js](../../../webui-frontend/tests/relations-flow.spec.js)。这些模拟测试不替代生产副本迁移核对、真实模型调用或客户端回聊。
