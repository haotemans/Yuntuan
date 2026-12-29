# 云团数据模型 V0.1（设计基线）

[文档索引](../README.md) · [总体架构](../design/architecture-v0.1.md) · [数据库迁移](../../crates/core/src/db.rs)

> 文档性质：V0.1 数据与输入契约基线，包含设计目标。后续新增表、字段和迁移以 `db.rs` 为准；本页不是由运行数据库生成的完整 schema。

> 对应 [architecture-v0.1.md](../design/architecture-v0.1.md) 的落地表结构。变更走治理协议：小改直接改 + 修订记录，大改先 ADR。

## 后续迁移说明（2026-10-09）

当前版本为 [V36](../../crates/core/src/db/capability_ledger_v36.sql)。技能调用时将自身或渠道归属写入 `capability_invocations.category`，取值为 `core`、`channel` 或空。历史空值保留。工具归属从同一调用、任务、版本和工具名对应的定义快照读取。交付按任务和版本匹配，状态与回执分别保留。

[V35](../../crates/core/src/db/self_growth_v35.sql) 中，`self_memories.important` 默认为 0，`cues` 默认为空数组。网页上传的 `web_chat_media.image_index` 从 0 开始，旧记录可空。`image_reviews` 以复看请求消息为主键，按原消息、图序号和摘要匹配，随来源失效。成长日记和习惯阶段从已有记录计算。

[V34](../../crates/core/src/db/self_memory_v34.sql) 新增云团自己的记忆、状态、修订号和来源关联。详见[功能说明](../features/core/memory.md#云团自己的记忆库)。本页下方继续保留 V0.1 基线。V5 新增任务调度/列表索引；2026-10-10 的 V6 按 [ADR-0008](../adr/0008-grounded-bot-context.md) 增加：

同日按 [ADR-0010](../adr/0010-sqlx-sqlite-access.md) 将驱动迁移为 SQLx；SQLite 文件、迁移 SQL 和 user_version 保持不变，不新增 V8 或 `_sqlx_migrations`。连接池、事务、异步 API 与备份契约见[异步访问参考](sqlite-access.md)。

- `messages.external_msg_id INTEGER NULL` 和 `(chat_id, chat_type, external_msg_id)`、`(chat_id, msg_id)` 索引。`reply_to` 为外部消息编号，不是本地 msg_id。
- `long_memories.source_chat_id TEXT NULL`、`source_msg_id INTEGER NULL`、`source_end_msg_id INTEGER NULL`。显式事实引用一条消息；归纳事实引用窗口；旧 NULL 来源不回填猜测。
- `person_profile_facts(person_id, field, content, source_msg_id, evidence_quote, updated_at)`，主键 `(person_id, field)`，person_id 引用 persons。保存简档当前字段及本人原话出处，不替代每日 summaries。

没有删除或重写旧业务行。人物资料、检索和来源校验详见 [Bot 上下文](bot-context.md)。V6 失败回滚、旧数据保留和并发幂等迁移有 `db.rs` 测试。

V7 按 [ADR-0009](../adr/0009-semantic-participation-policy.md) 增加 `messages.reply_anchor_id INTEGER NULL` 和 `(reply_anchor_id, msg_id)` 索引。它是成功发送的 Bot 气泡所回复的**本地**消息 ID，与外部 QQ `reply_to` 编号分开；写入时验证锚点同 chat/type 且不是 self。旧 NULL 不猜测回填，该历史关联不设外键。加列、索引和版本推进共用事务，有失败回滚与历史行保留测试。

Decision 输入新增 dialogue、active_tasks 和场景负载；输出新增 assessment、reply_mode；事件 JSON 新增 policy。它们不是数据库新增表，当前契约见[语义参与框架](decision-framework.md)，不应只依赖下方 V0.1 示例判断现行字段。

每步迁移使用 `BEGIN IMMEDIATE`，取得写锁后重新读取 `user_version`；V4 的列存在性检查、加列、索引和版本更新位于同一事务。迁移失败一起回滚，多个连接启动时串行推进版本。任务创建、收尾及事件序号语义见[Agent 持久化参考](message-flow-rules.md#agent-任务执行与持久化2026-10-09-加固)。

V8 保存人设回复示例，V9 保存原消息关联的图片语境。V10 新增持久好友/入群申请表 `membership_requests`，以 `(bot_qq,request_type,group_id,sub_type,flag)` 去重；保存待审/评估中/提交中/已同意/已拒绝/待确认状态、申请理由、审核资料、自动评估次数和时间。仅新增业务表及索引，不重写旧消息、画像、群聊记忆或摘要；失败回滚与V9数据保留有回归测试。具体审核契约见[主理人](../features/extensions/plugins/moderator.md)。

---

## 一、存储布局

所有运行数据集中在 `data/` 目录（docker 单卷挂载、备份、迁移都只认它）：

```text
data/
  yuantuan.db        # SQLite（WAL）
  memes/             # 表情包文件实体（元数据在 meme_library 表）
  artifacts/         # 任务产出文件
  archive/           # 任务归档 / 聊天归档
  logs/              # 运行日志与 trace（轮转，设上限）
  backups/           # 备份暂存（推送 GitHub 私有仓前）
```

---

## 二、身份与人

```sql
-- 全局唯一的人
CREATE TABLE persons (
  person_id   TEXT PRIMARY KEY,      -- 内部稳定ID
  display_name TEXT,                 -- 当前称呼（可变，仅展示）
  first_seen  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  note        TEXT
);

-- 平台账号 ↔ person
CREATE TABLE identities (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id     TEXT NOT NULL REFERENCES persons(person_id),
  platform      TEXT NOT NULL,       -- qq | telegram | ...
  platform_uid  TEXT NOT NULL,       -- QQ号等
  UNIQUE(platform, platform_uid)
);

-- 群内名片（昵称漂移档案；messages 里另冗余发言时名片）
CREATE TABLE member_profiles (
  chat_id    TEXT NOT NULL,
  person_id  TEXT NOT NULL REFERENCES persons(person_id),
  card       TEXT,                   -- 当前群名片
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(chat_id, person_id)
);
```

QQ 号在同平台全局唯一：同一个人出现在多个群，天然收敛为同一 person_id，无需跨群匹配。

机器人固定使用 `person_id = 'self'`。QQ 适配层在 `get_login_info` 握手成功后登记机器人 QQ 身份；若旧版本将该 QQ 绑定到 `p_<QQ>`，更新绑定为 `self`，但保留旧人物与消息。握手前到达的 OneBot 消息使用事件的 `self_id` 判断自身消息与 @机器人，避免误建普通成员身份。

---

## 三、消息流水（全量落库）

```sql
CREATE TABLE messages (
  msg_id      INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     TEXT NOT NULL,          -- 群号或私聊会话
  chat_type   TEXT NOT NULL,          -- group | private
  sender_pid  TEXT NOT NULL REFERENCES persons(person_id),
  nickname    TEXT,                   -- 发言时名片（可漂移，故冗余）
  text        TEXT,
  mentions    TEXT,                   -- JSON数组：被@的person_id列表（关系统计原料）
  reply_to    INTEGER,
  at_me       INTEGER DEFAULT 0,
  has_image   INTEGER DEFAULT 0,
  ts          INTEGER NOT NULL
);
CREATE INDEX idx_msg_chat_ts   ON messages(chat_id, ts);
CREATE INDEX idx_msg_sender_ts ON messages(sender_pid, ts);
```

外部依赖：500 条窗口、夜间归纳、@统计、摘要索引的全部数据源。

---

## 四、长期记忆与摘要

```sql
-- 长期记忆：人物/群/云团自身 三主体单表
CREATE TABLE long_memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL,           -- person | chat | self
  owner_id   TEXT NOT NULL,           -- person_id 或 chat_id
  content    TEXT NOT NULL,
  source     TEXT NOT NULL,           -- explicit（Decision实时）| consolidation（夜间归纳）
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_lm_owner ON long_memories(owner_type, owner_id);

-- 摘要：时间线索引。"找群历史/找某人的对话"的入口
CREATE TABLE summaries (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type   TEXT NOT NULL,         -- chat | person
  owner_id     TEXT NOT NULL,
  period       TEXT NOT NULL,         -- daily
  date         TEXT NOT NULL,         -- 2026-10-02
  summary      TEXT NOT NULL,
  msg_id_start INTEGER,               -- 覆盖的消息区间
  msg_id_end   INTEGER,
  created_at   INTEGER NOT NULL,
  UNIQUE(owner_type, owner_id, period, date)
);
```

规则：

- 每群每日一条摘要（聊天归档索引）；人物摘要按日滚动（"小明最近在聊什么"入口）
- 长期记忆存**提炼事实**，摘要存**时间线索引**，两者各司其职不混淆
- 敏感信息（密码/密钥/证件类）在显式与归纳两个写入处都拒收

---

## 五、关系系统

```sql
-- 单向边：只存当前值
CREATE TABLE relationship_edges (
  from_pid   TEXT NOT NULL,
  to_pid     TEXT NOT NULL,
  trust      REAL DEFAULT 0.5,
  familiar   REAL DEFAULT 0.0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(from_pid, to_pid)
);

-- 事件流水：可回放、可审计
CREATE TABLE relationship_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  from_pid      TEXT NOT NULL,
  to_pid        TEXT NOT NULL,
  kind          TEXT NOT NULL,        -- mention | help | platform | ...
  delta_familiar REAL DEFAULT 0,
  delta_trust    REAL DEFAULT 0,
  evidence      TEXT,                 -- 消息区间 / 摘要引用
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_re_pair ON relationship_events(from_pid, to_pid);
```

规则：

- A→B 与 B→A 是两条独立边（A 信 B ≠ B 信 A）
- 云团 = 特殊 person_id `'self'`；"云团↔人"亲密度就是 from/to 含 'self' 的边，不做特殊结构
- `/api/relations` 将当前机器人 QQ 和已登记到 `self` 的 QQ 所对应的旧节点归并显示为一个 `self`，头像使用当前 QQ；不按昵称合并。图谱内关系边同步映射，合并产生的自身环不显示，同方向重复边采用更新时间较新的值、同时间优先原本连接 `self` 的值。此投影不迁移或删除历史人物、消息、记忆、关系行。
- V1 熟悉度主要由 **@互动统计**驱动（A@B→familiar 增量，按 mentions 字段）；信任分由夜间归纳提炼（"A 帮助 B 解决问题"类事件）
- 夜间归纳只追加 events、重算 edges 当前值——"亲密度怎么涨的"永远讲得清

---

## 六、人格版本

```sql
CREATE TABLE personality_versions (
  version_no INTEGER PRIMARY KEY,
  content    TEXT NOT NULL,           -- 人设提示词全文
  note       TEXT,                    -- 修改说明（"回滚自 v2"）
  created_by TEXT NOT NULL,           -- admin
  created_at INTEGER NOT NULL,
  active     INTEGER DEFAULT 0        -- 全局唯一 active=1
);
```

回滚语义：生成新版本号、内容等于旧版、note 写明来源——历史永远线性单向。

V31 将[云团自己的经验](../features/core/memory.md#云团自己的经验)单独保存于 `self_experiences`，按 `feedback_id` 去重。暂停状态由 `self_experience_paused` 按做法类别维护。复盘和暂停均不触碰 `personality_versions`。结构以[迁移 SQL](../../crates/core/src/db/self_experience_v31.sql)为准。

---

## 七、Meme 库

```sql
CREATE TABLE meme_library (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  file         TEXT NOT NULL,          -- data/memes/ 下相对路径
  category     TEXT NOT NULL,          -- 类别标签
  md5          TEXT NOT NULL,
  phash        TEXT,                   -- 感知哈希（感知去重）
  embedding    BLOB,                   -- DINOv3 向量，可选槽位（默认不用）
  added_by     TEXT NOT NULL,          -- admin | steal（偷表情包）
  status       TEXT DEFAULT 'active',  -- pending（待确认）| active
  use_count    INTEGER DEFAULT 0,
  last_used_ts INTEGER,
  created_at   INTEGER NOT NULL
);
```

管线：

- **去重**：md5 精确 + pHash 感知（本地免费底座）；DINOv3（魔搭 API）为可选增强，做导入时相似图聚类建议，不可用自动降级 pHash
- **分类**：导入时可由多模态 LLM 自动建议类别标签，管理员确认入库；模型不支持视觉则纯手动
- **偷表情包**：开关开启后，群聊图片进 `pending` 队列，去重跑同一管线，管理员一键收编
- **抽图**：类别内按"最久未用"加权随机（last_used_ts 升序加权），杜绝三连发

---

## 八、Task 系统

```sql
CREATE TABLE tasks (
  task_id        TEXT PRIMARY KEY,
  goal           TEXT NOT NULL,
  state          TEXT NOT NULL,        -- pending | running | finished | failed | archived
  budget_max_calls INTEGER NOT NULL,   -- 工具循环硬预算
  used_calls     INTEGER DEFAULT 0,
  created_by_pid TEXT NOT NULL,
  chat_id        TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  finished_at    INTEGER
);

-- 工具调用流水（每步一行，摘要级）
CREATE TABLE task_events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(task_id),
  seq     INTEGER NOT NULL,
  kind    TEXT NOT NULL,               -- tool_call | tool_result | note
  payload TEXT,                        -- 摘要
  ts      INTEGER NOT NULL
);
CREATE INDEX idx_te_task ON task_events(task_id, seq);
```

产出文件实体进 `data/artifacts/`，表里只存路径；归档 = state 转 `archived` + 摘要进 `data/archive/`。

### 完工交接契约（Agent → Bot）

- `result_summary`：≤300 字人话结果摘要
- `artifacts`：产出文件路径列表
- `key_data`：关键数据点（长度、耗时、通过率等）

Bot 只拿这三样组织语言，不接触工具流水。

### 上下文截断规则

LLM 可见的工具结果恒经 Runtime 硬性截断：最近一步结果全量进 Working Memory，更早的压成摘要行；全文只存 task_events。截断由 Runtime 执行，不指望模型自觉（与 Schema 校验同一哲学）。

---

## 九、State 持久化

```sql
CREATE TABLE state_kv (
  key        TEXT PRIMARY KEY,         -- 当前话题等轻量状态
  value      TEXT,
  updated_at INTEGER NOT NULL
);
```

**mood 不入库**：情绪只活在内存，重启即 calm（"睡一觉起来总是平静的"）。

---

## 十、Decision 输入契约（Decision Context）

每字段有界，由 Context Builder 组装；摘要优先于原始消息。

```json
{
  "anchor": {
    "msg_id": 100,
    "sender_pid": "p_001",
    "text": "原始触发消息（超长截断）",
    "at_me": true,
    "reply_to_me": false
  },
  "window_messages": [
    {"msg_id": 100, "sender_pid": "p_001", "text": "A 的原始消息"},
    {"msg_id": 101, "sender_pid": "p_007", "text": "窗口内普通插话"}
  ],
  "message": {
    "text": "原文（超长截断）",
    "chat_type": "group | private",
    "at_me": true,
    "reply_to_me": false,
    "has_image": false,
    "mentions": ["person_id..."]
  },
  "sender": {
    "person_id": "p_001",
    "nickname": "当前名片",
    "trust": 0.8,
    "familiar": 0.7,
    "affinity_self": 0.6
  },
  "scene": {
    "recent_speakers": ["p_001", "p_007"],
    "msgs_since_my_reply": 3,
    "my_replies_last_5min": 1,
    "chat_topic": "当前话题摘要，可空"
  },
  "memory_hints": ["≤5条，关于sender/本群的长期记忆精选"],
  "mood": "calm | happy | angry | down",
  "active_task": null
}
```

`anchor` 是本轮不可变的回复对象；`window_messages` 只提供 10 秒聚合窗口中的上下文。Decision 输出不包含目标 person 或目标 msg_id，Runtime 始终按 anchor 路由回复。B 的独立 @/引用请求创建自己的窗口与 anchor。同 chat 已存在普通等待窗口时，新普通消息加入该窗口；若无等待窗口，则新建窗口；@/引用云团始终另建独立窗口。

窗口裁剪规则：必须保留 anchor、窗口内所有 @/引用云团消息和最后 30 条普通消息；Decision `state` 最多 8,000 字符，并以模型 tokenizer 对完整模板/schema 后的输入做 8,192-token 硬限制。超出的消息仍在 `messages` 表中，不能送入本次 Decision。窗口有创建序号，Runtime 按同 chat 的创建序号入发送队列。bot_chat 的 40,000 字符预算单独计算。

输出 Schema 见 [architecture-v0.1.md](../design/architecture-v0.1.md) 第十三章。

---

## 十一、更新语义总表

| 动作 | 时机 | 写入方 |
| --- | --- | --- |
| 消息落库 | 实时 | QQ 适配层收到即写 |
| 显式记忆 | 实时 | Decision.memory_write |
| 夜间归纳 | 固定时间（默认每夜） | 每 chat 取最新 500 条 → summaries + long_memories + relationship_events → 重算 edges |
| 摘要 | 夜间归纳产物 | 每群每日 1 条 + 人物按日滚动 |
| meme 抽图 | Decision=send_meme | 类别内最久未用加权随机 |
| 人格版本 | 管理员 WebUI 操作 | 新版本号 + active 切换 |

---

## 十二、事件表（events）

Event Bus 全量事件的落库副本（由 tracer 订阅写入），Decision trace 页与任务执行可视化页的数据源：

```sql
CREATE TABLE events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  kind    TEXT NOT NULL,     -- MessageReceived | DecisionMade | TaskStepDone | ...
  payload TEXT,              -- JSON，按事件类型定结构
  ts      INTEGER NOT NULL
);
CREATE INDEX idx_events_ts ON events(ts);
```

轮转保留 7 天（定时任务清理）。

---

## 修订记录

- 2026-10-15：明确机器人握手身份登记、握手前事件识别和图谱旧身份归并；保留历史记录并区分同名群友。
- 2026-10-02 V0.1：数据模型定稿（拷问轮 Q21–Q25）：三主体长期记忆单表、每日摘要索引、@统计驱动熟悉度、人格线性版本链、meme 去重双档 + DINOv3 可选槽位、消息 mentions 字段、mood 免持久化、Decision 输入契约。
- 2026-10-02（Q26–Q30）：Task 章新增完工交接契约（result_summary + artifacts + key_data）与工具结果硬性截断规则。
- 2026-10-02（Q34–Q37）：新增第十二章 events 表（Event Bus 落库副本，7 天轮转），供 trace 与任务可视化页查询。
- 2026-10-09：按文档用途迁移目录，统一标题层级和引用；区分设计基线、实施记录与当前代码来源。


## V11：增量记忆存储（2026-11-06）

本节补充早期表设计；实际迁移以[db.rs](../../crates/core/src/db.rs)的V11事务为准，行为契约见[记忆功能](../features/core/memory.md)。

| 表 | 关键边界 |
| --- | --- |
| `memory_progress` | `(stage, owner_id, chat_type)`唯一；`baseline`为旧数据兼容边界，`cursor`只在批次成功后推进 |
| `memory_batches` | 记录固定输入区间、10分钟租约、running/completed/failed；同scope最多一个running批次 |
| `memory_facts` | 原话事实及出处；同归属、内容和原消息唯一；结果投影到既有long_memories供兼容召回 |
| `memory_diary_entries` | 按批次/归属唯一，单独保存会话类型、编号、实际日期、消息区间与发言数，不覆盖旧summaries |
| `person_profile_versions` | 保存每次资料来源推进，当前表person_profile_facts仍保留；触发器原子归档，不构造旧版本 |

消息增加会话类型/编号/消息ID及人物/消息ID索引，支撑连续前缀读取。迁移不删除原表与原始消息，不清理配置或凭据；旧窗口和画像整理进度仅作为兼容基线，不能等同于新处理器的完整覆盖证明。

## V13：周期判断与即时入口（2026-11-08）

`messages` 追加 `sender_bot INTEGER DEFAULT 0`、`decision_state TEXT DEFAULT pending`、`decision_attempts INTEGER DEFAULT 0`、`decision_retry_at INTEGER DEFAULT 0`；不删除原始记录。`processed_at` 继续表示消费完成，失败不会回写。`pending/deciding/executing/done/uncertain` 区分尚未判断、正在推理、开始执行、完成与待核实；处理按会话类型/编号隔离。新待处理索引只包含未完成的非self、非机器人消息。行为契约见[会话调度](../features/core/conversation.md)。

## V14：停止失败的自动判断（2026-11-08）

messages追加decision_error TEXT。pending/deciding之后可以进入failed，表示确定性错误、累计失败达3次或待处理超过10分钟；不删除原文，也不冒充done或uncertain。自动队列忽略failed，读取界面可看原因；重新加载模型配置不清零失败次数。

## V15：图片缓存与纠正（2026-11-08）

`message_images`追加`content_hash TEXT`与`meme_id INTEGER`（可空、关联图库），原url/observation保持；新增`image_corrections(source_msg_id,image_index,correction_msg_id,description,evidence_quote)`，前三列组成主键，关联图片与纠正原消息。纠正追加保存、读取时按实际会话/原话/上界核对，原观察不覆盖。迁移SQL为[`vision_v15.sql`](../../crates/core/src/db/vision_v15.sql)，完整行为集中在[记忆功能](../features/core/memory.md)。


## V18：工具契约与调用关联（2026-11-15）

新增tool_contracts(name,definition_json,updated_at)与tool_invocation_records(invocation_id,task_id,revision,call_id,protocol,definition_json,status,error_json,elapsed_ms)，仅追加元数据，旧调用结果不换格式。后者引用task_invocations和tasks，并按任务/版本/调用编号唯一。结果状态及恢复含义见[任务功能](../features/core/tasks.md#v18-统一工具执行接口)，迁移见[存储](../features/core/storage.md)。

## V20：任务成果、浏览器会话与归档设计提案

以下是 [ADR-0020](../adr/0020-task-artifacts-browser-archive.md) 的目标模型。[V32](../../crates/core/src/db/task_artifacts_v32.sql) 支持按投递版本和附件序号保存原附件。[V33](../../crates/core/src/db/task_outputs_v33.sql) 将任务级成果扩展至沙箱和网页，保留原 ID 和父版本。独立成果投递和清理策略仍在设计中。

### 成果登记

建议新增 `artifacts` 元数据表，文件体位于 `data/artifacts/tasks/<task_id>/<artifact_id>/content`。一个成果只登记一个稳定 ID；转换结果通过 `parent_artifact_id` 形成版本链，不覆盖原件。

| 字段 | 用途 |
| --- | --- |
| `artifact_id` | 不透明、不可复用的成果 ID |
| `task_id` / `task_revision` | 任务归属和版本，输入附件可为空 |
| `kind` | 输入、处理中间件、最终输出或归档引用 |
| `storage_key` | 受控相对键，不保存可执行的宿主路径 |
| `original_name` / `media_type` | 用户名称和检测后的内容类型 |
| `size_bytes` / `sha256` | Runtime 校验后的大小和哈希 |
| `parent_artifact_id` / `created_by` | 版本来源和受控创建来源 |
| `state` / `expires_at` | 文件生命周期和清理时间 |

建议另设 `artifact_deliveries` 记录每个成果的渠道投递回执。它与 `task_outbox` 解耦，至少区分 `ready`、`queued`、`sent`、`delivery_unknown`、`expired` 和 `deleted`，不能用任务的 `finished` 代替投递成功。

### 归档索引

[V33 工作区表](../../crates/core/src/db/task_workbench_v33.sql) 的 `task_archives` 以任务 ID 和归档版本为主键，存储不可变 JSON、SHA-256 和可检索元数据。`task_archive_queue` 承接历史回填和迟到回执。`task_browser_wait` 只保存任务版本、等待原因和开始时间，`task_send_attempts` 记录尝试时间。详情见[任务归档](../features/core/tasks.md#任务归档)。

### 兼容与迁移

现有 `task_outbox.artifacts` JSON、插件专属 `artifacts` 目录和沙箱命名卷保持可读。迁移先复制并登记成果，再逐步把新任务改为传递 ID；旧路径不能直接暴露给模型，也不能在没有投递回执的情况下自动清理。


### V19 人物整理覆盖与诊断

`portrait_coverage(person_id,msg_id,batch_id,processed_at)`以人物和消息为主键，原消息删除时联删；只在有效批次完成的同一事务中追加。`memory_progress`仍为连续边界，尚未闭合的历史缺口不会被近期覆盖跳过。`portrait_runs`以`batch_id`关联原`memory_batches`，保存实际provider/model/reasoning、status/error_kind、elapsed_ms/repairs、inspected_messages/updated_fields/rejected_updates及source_start_ts/source_end_ts；处理时间来自原批次started_at/finished_at。错误不存Provider正文或密钥。SQL定义为[`portrait_v19.sql`](../../crates/core/src/db/portrait_v19.sql)，原V18及更早数据保留。
