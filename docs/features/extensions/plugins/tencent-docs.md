# 子衿：腾讯文档连接、读取与受控编辑

[插件索引](README.md) · [扩展宿主](../host.md) · [操作契约](../../../../plugins/tencent-docs/SKILL.md)

已实现官方 HTTP MCP 连接及 Tool/Skill 入口。自动化使用临时 HTTP 服务和 fake 账号接口；没有真实 Token 时，不将构建、插件加载或模拟回执当作实服验收。

## 入口与执行

- `tencent-docs.catalog`：初始化连接，查询实时工具目录与输入 Schema，属于只读工具。
- `tencent-docs.read`：仅调用目录中确认只读的搜索、读取操作，拒绝写入。
- `tencent-docs.call`：创建、编辑入口，声明 ExternalWrite；管理员开启 `allow_writes` 后仍只允许私聊。删除及破坏性操作始终拒绝，不能用只读注解覆盖删除限制。
- `tencent-docs.assist` 与 `/文档`、`/docs` 共用 Connector。`/文档 工具` 无需模型即可检查目录；普通指令选择一步工具，先检查 catalog，再检查选中的 read/call 开关和会话范围。复杂多步任务由 Agent 使用同一组工具推进。

参数 `{name,arguments}` 必须匹配实际目录；使用宿主共享的有界 Schema 子集做前置校验，完整标准仍由官方服务校验，不猜文件 ID。读取结果原文进入返回数据及有界命令摘要，不能只回复“调用完成”而丢掉文档内容。

## 配置与授权

固定端点 `https://docs.qq.com/openapi/mcp`，Token 通过 `Authorization` 请求头发送；禁止自定义域名、重定向及将凭据放在 URL。配置页 `/plugins/tencent-docs` 复用公共表单与能力权限，新增插件默认关闭。

配置页的连接向导直接提供[腾讯文档授权页](https://docs.qq.com/open/auth/mcp.html)入口。管理员回填个人 Token，后台先向固定官方端点执行 MCP 初始化和 `tools/list`，成功后保存并启用，保留调用限制、范围和写入开关。此方式明确将 `token_env` 清空，切换到刚回填的 Token；失败不替换原配置，页面不回显 Token。后台单次检查有总超时，不自动重试。腾讯文档目前使用官方个人 Token，不能把它称为已经实现 OAuth 自动回调。

高级配置仍可选择以下来源：

1. 在运行云团的进程/容器设置 `TENCENT_DOCS_TOKEN`，插件 `token_env` 填该变量名。必须把变量实际传入容器，宿主 shell 中存在不等于容器可读取。
2. `token_env` 留空时，可使用面板的 `token` secret 字段。沿用已有存储与掩码，不声称已引入加密 Vault。

一旦指定 `token_env`，变量缺失或为空会明确失败，不静默回退到旧 Token、误连另一个账号。凭据不发送到 QQ 或模型。配置保存并启用后，“检查连接”通过已注册 `tencent-docs.catalog` 实际取目录；成功不等于某个文档已读取或已编辑。系统检查域为 `private:plugin-check`，有限会话范围需显式允许该域。

## 传输与失败

初始化以 `2025-06-18` 提议协议版本；接受 `2024-11-05`、`2025-03-26`、`2025-06-18`、`2025-11-25` 的 initialize/tools 公共子集。初始化请求不预设 HTTP 协议头，后续 initialized、目录分页和调用使用服务端协商版本的 `MCP-Protocol-Version`。未知或缺失版本明确失败，不放行任意版本，也不实现旧式 SSE 端点发现。协议失败发生在个人 Token 保存之前，修复后需在管理页重新提交尚未保存的 Token；不能把协议失败误判为 Token 无效。

共享 [`crates/mcp-http/src/lib.rs`](../../../../crates/mcp-http/src/lib.rs) 完成 initialize、initialized、Session、目录分页及 JSON/SSE 返回。SSE 等完整事件并匹配 JSON-RPC id；响应流最多1MiB，完整目录最多2048项/16页/8MiB，业务返回最多48KB。无无限流读取、自动重连写入或重试。

写入后的传输错误、缺失回执或超大回执返回 `ResultUnknown`，需核对原文档；不当作“未执行”继续 loop。服务端错误只返回错误码，不直接回显可能含凭据的错误正文。此客户端只支持有界单次结果，不实现长期订阅或反向服务端工具请求；会话失效时重新应用插件连接配置。

官方契约见[腾讯文档团队 MCP 指南](https://developer.cloud.tencent.com.cn/mcp/server/11803)，实际工具和完整参数以实时 `tools/list` 为准。

## 源码与验证

- [`plugins/tencent-docs/src/lib.rs`](../../../../plugins/tencent-docs/src/lib.rs)：配置、动态目录、读写分路、命令/聊天/Agent 共享入口。
- [`plugins/tencent-docs/src/tests.rs`](../../../../plugins/tencent-docs/src/tests.rs)：假接口校验参数、写权限、删除限制、Skill 工具门控、未知结果不重试及原文输出。
- [`crates/mcp-http/src/tests.rs`](../../../../crates/mcp-http/src/tests.rs)：真实 loopback HTTP 握手、Session、分页、SSE、ID 关联和凭据错误脱敏；不连接真实腾讯账号。
- [`webui-frontend/tests/plugins-flow.spec.js`](../../../../webui-frontend/tests/plugins-flow.spec.js)：连接配置、secret 保留、先保存后检查。
- [`crates/webui/tests/pages_api.rs`](../../../../crates/webui/tests/pages_api.rs)：认证、只读探针、真实注册表及持久工具开关。

验证命令：`cargo test -p yuantuan-plugin-tencent-docs -p yuantuan-mcp-http`。当前提交的 CI 和实服结果分别报告；源码、功能映射及此文档须同步维护。


账号操作人按[当前渠道主人](../../runtime/management.md)校验，官方身份必须匹配 AppID 和目标私聊或本群成员：对话 Tool/Skill 只对该真实发言者开放，未配置则拒绝，范围开关不能把管理员账号授权给其他群成员。管理员页面探针及明确登记的核心只读巡检使用宿主固定身份；它们不能执行写操作。此身份由应用启动加载，修改主配置后需重启应用；不是再填一套插件账号权限。


界面展示名为“子衿”，沿用现有《诗经》系命名，出处《郑风·子衿》。副标题保留腾讯文档和用途；内部插件 ID `tencent-docs`、Tool/Skill 名、命令、配置路径与持久记录继续沿用原值，无数据迁移。

协议回归使用本地 HTTP fixture 验证四个版本的初始化、协商头、Session、分页和调用；不代表腾讯文档真实账号授权已经通过。


## 按需发现工具（FreeHand 参考第一阶段）

共享 [`crates/mcp-http/src/catalog.rs`](../../../../crates/mcp-http/src/catalog.rs) 负责有界目录校验与发现投影，供后续连接器复用。保留现有 `tencent-docs.catalog/read/call` 三个统一入口；catalog 的空参数兼容旧调用，但默认只返回20项名称、用途摘要和只读/破坏性提示，不返回完整Schema。`query` 按名称与描述关键词检索，`offset`/`limit` 分页（最多40项），`name` 精确取得一项完整Schema（最多40KB）。返回total、matched、has_more和next_offset；省略不代表没有能力，目录元数据不授予执行权限。

完整目录校验名称唯一、名称长度、Schema对象、2048项和8MiB边界；HTTP传输保留单响应1MiB，最多16页，拒绝重复游标及过长游标。超过任何边界明确失败，不返回静默截断的完整目录。一次发现操作同步完整有界目录，不持久保存目录或跨账号共享缓存。

个人Token连接探针只读取工具接口首页并检查首项声明，不再依赖完整目录同步，成功表示能访问工具接口，不证明后续页、文档读取或写入成功。目录同步与业务调用仍可能独立失败；不把这些状态冒充已完成业务操作。

Skill先按摘要选工具，最多4轮检索或翻页，然后单独提供选中工具的Schema填写参数；不会把所有工具Schema塞进提示。调用继续核对真实工具、管理员、读写开关、会话、参数和未知结果，不因目录检索放宽权限。Agent也可以经同一catalog入口逐步检索。按名称读取的单项 Schema 连同外层字段完整进入 Agent 工具历史，普通工具结果仍使用16000字节的预览阈值。未实现通用Bash里的MCP命令网关或模型自行编辑任务上下文，这些属于后续阶段；已有CLI/Skill沙箱入口保持原契约。

新增回归覆盖600项目录摘要/检索/翻页/单项Schema、超限与重复声明、权限及参数拒绝、两段模型输入分离；真实loopback HTTP覆盖大于200项的分页、连接探针不读取后续页。测试使用fixture，不代表腾讯真实账号已授权。
