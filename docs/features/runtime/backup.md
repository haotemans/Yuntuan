# 备份与恢复

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现（恢复在启动阶段生效）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> SQLite 与数据目录归档、保留清理、可选 Git 推送和恢复标记。

## 实际行为

本页的面板备份独立于[部署前快照和回滚镜像](runtime.md#部署与自动清理)。部署清理不会改动 `data/backups/` 或面板保留设置。

- 备份打包数据库、表情、附件、`archive/tasks/` 下的[任务归档](../core/tasks.md#任务归档)和插件数据，写入 `data/backups/`。支持本地列表、下载及可选 Git 私有仓推送。数据库与文件分开采集，沙箱命名卷和临时浏览器不在其中。恢复后缺失的快照可按数据库原文重建，已有文件哈希不符须人工核查。
- 面板恢复入口写入待处理标记；**真正解包恢复发生在下次启动打开数据库之前**，不是点击后在线替换全部业务状态。
- 默认备份保留天数和定时调度受配置控制。

## 边界

- 恢复前应停服或保持明确停机流程并额外备份；不要用删除整个 data 目录替代密码重置。
- 参见[备份工作记录](../../changes/backup-page-workbench.md)。

## 面板交互

备份概况直接显示指标名和数值。恢复操作需在居中弹窗中确认，取消不会标记待恢复文件。

NSH 管理归档统计、列表、备份策略、立即备份、失败重试及恢复确认。宿主负责下载文件，只有确认目标归档名后才提交待恢复标记。

## 对应实现（本页负责的主源码）

- [`crates/core/src/backup.rs`](../../../crates/core/src/backup.rs)
- [`crates/webui/src/backup_api.rs`](../../../crates/webui/src/backup_api.rs)
- [`webui-frontend/src/native/Backup.tsx`](../../../webui-frontend/src/native/Backup.tsx)

## 验证入口

- [`webui-frontend/tests/logs-flow.spec.js`](../../../webui-frontend/tests/logs-flow.spec.js)

- [`crates/webui/tests/pages_api.rs`](../../../crates/webui/tests/pages_api.rs)

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。


页面复用[管理界面](../webui/admin-ui.md#共享工作空间界面)的明暗模式和响应式导航。键盘用户可以跳过导航，直接聚焦页面主标题。
