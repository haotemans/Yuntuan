# 人格与回复示例版本

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现（代码入口）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 静态人设文本、回复示例、版本提交和回滚。

## 实际行为

- WebUI 允许查看默认人格、创建包含回复示例的新版本，以及切换为历史内容的回滚版本。
- 回滚通过新建版本表达，不删除或改写旧历史；回复时由上下文构建器读取有效人格。

## 边界

- 人格由管理者维护；聊天中的任意文本不会直接成为全局人格配置。
- 版本化与回复风格契约参见[ADR-0002](../../adr/0002-static-personality-prompt.md)和[回复示例工作记录](../../changes/personality-reply-examples.md)。

## 面板交互

人设页由 NSH 发起首次加载和手动刷新，在标题区显示版本数。提示词草稿、保存和历史版本列表由浏览器编辑控件处理。回滚历史版本时，NSH 对话框要求确认，确认后由控件提交对应版本号。见 [NSH 页面实现](../../../webui-frontend/src/native/ConfigPages.tsx)。

## 对应实现（本页负责的主源码）

- [`crates/core/src/personality.rs`](../../../crates/core/src/personality.rs)
- [`crates/webui/src/personality.rs`](../../../crates/webui/src/personality.rs)
- [`webui-frontend/src/views/Personality.jsx`](../../../webui-frontend/src/views/Personality.jsx)

## 验证入口

- [`webui-frontend/tests/personality-flow.spec.js`](../../../webui-frontend/tests/personality-flow.spec.js)
- [`crates/core/tests/bot_context.rs`](../../../crates/core/tests/bot_context.rs)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。


页面沿用[管理界面规范](../webui/admin-ui.md)的共享中性主题与响应式外壳；页面主标题使用可聚焦的 `h1`，支持从键盘跳过导航直达主要内容。此次界面调整不改变本功能的数据、接口和权限规则。
