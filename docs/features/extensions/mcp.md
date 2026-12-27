# MCP 服务连接

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现 stdio 工具子集**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 本地 MCP server 子进程、工具发现、调用及管理页。

插件宿主测试同时覆盖渠道隔离。MCP 的工具发现和授权仍按本页规则执行，普通插件的会话允许列表不会赋予跨渠道调用权。

通过宿主访问已绑定账号时使用[渠道身份校验](host.md)。MCP 工具参数不能指定调用人或借用另一渠道的管理员身份。

## 实际行为

管理页按运行时返回的工具名称生成标签。「刷新工具列表」重新读取服务列表，不执行工具或探测远端。编辑抽屉保留原有环境变量保留与清除规则。

- `McpManager` 从配置启动外部 stdio 子进程，执行初始化和工具发现，将远端工具包装进本地 `ToolRegistry`。
- WebUI 支持服务列表、配置保存及工具调用入口；单个服务出错不应使其他已成功加载服务全部失败。

## 边界

- 当前是 MCP 的工具调用子集，并非覆盖全部 MCP 资源、提示词或传输方式；应按所用服务的协议兼容性单独测试。
- MCP 子进程不会因为 Docker 沙箱可用就自动被隔离；只连接可信服务。

## 面板交互

服务配置仍在侧边抽屉内编辑，删除服务使用普通文字按钮。

MCP 服务卡片、启停、新增和保存操作由 NSH 管理。卡片摘要仅展示程序和参数数量，参数与环境变量通过 NSH 对话框编辑。列表接口只返回环境变量键名。保存接口支持可选字段 `preserve_env_keys`，按同名服务列出应保留的键，服务端从当前磁盘配置补全，显式新值优先。指定的服务或键不存在时返回 409 并取消写入。省略该字段沿用整段替换行为。已保存的服务应使用原标识，换名需重新录入凭据。

## 对应实现（本页负责的主源码）

- [`crates/core/src/mcp.rs`](../../../crates/core/src/mcp.rs)
- [`crates/webui/src/mcp_api.rs`](../../../crates/webui/src/mcp_api.rs)
- [`webui-frontend/src/native/Mcp.tsx`](../../../webui-frontend/src/native/Mcp.tsx)

## 验证入口

- [`crates/webui/src/mcp_api.rs`](../../../crates/webui/src/mcp_api.rs)
- [`webui-frontend/tests/models-flow.spec.js`](../../../webui-frontend/tests/models-flow.spec.js)

- [`crates/core/tests/plugin_host.rs`](../../../crates/core/tests/plugin_host.rs)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。


## 后续设计边界

后续通用工具目录与模型适配目标见 [ADR-0018](../../adr/0018-lightweight-agent-runtime.md)；当前仍为stdio子集，不因规划浏览器服务而自动支持新的远程传输。


V18中已包装的MCP Tool在Agent内进入[统一执行器](../core/tasks.md#v18-统一工具执行接口)，同时支持JSON动作及显式原生tool_calls，真实工具名与原生函数别名由宿主映射。保持现有stdio传输和错误识别；远端能力没有已验证效果声明时按unknown处理，不能因工具名字或远端提示声称只读。WebUI手工调用仍是管理员诊断入口，不创建Agent任务或伪装任务回执。


页面沿用[管理界面规范](../webui/admin-ui.md)的共享中性主题与响应式外壳；页面主标题使用可聚焦的 `h1`，支持从键盘跳过导航直达主要内容。此次界面调整不改变本功能的数据、接口和权限规则。
