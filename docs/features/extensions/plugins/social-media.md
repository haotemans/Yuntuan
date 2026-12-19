# 采薇：视频与图文解析

[返回功能索引](../../README.md) · [返回文档总索引](../../../README.md) · [本模块索引](README.md)

**当前状态：实验性（真实平台可用性不稳定）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> B站、抖音、小红书、X 分享链接解析、受限下载及附件发送。

采薇的工具和技能要求渠道同时支持图片与视频。撤回和合并转发是可选行为，缺少这两项能力不会阻止解析。

[官方被动回复按原消息分页](../../../../plugins/social-media/src/pages.rs)，群聊每批最多 4 个附件，私聊最多 3 个，另留一次回复发送说明。余下文件由原发送者在原会话发送 `/下载 继续 <续取码>` 领取。续取码一次有效，首次下载 24 小时后失效，最多保留 64 组待领记录。过期只清理索引，不代表客户端已经收到文件。

## 实际行为

- Rust 编译期插件，可用 `/下载`、`/download` 或已启用的消息匹配器解析链接。
- 下载器按文件/总量上限流式落盘，再通过回复队列发送媒体；已确认成功回执后才清理相应临时文件。
- QQ 官方群聊和私聊支持发送本地 MP4。单个视频与说明一起发送，跳过 OneBot 撤回原分享和合并转发。下载完成与送达回执分别记录，上传或确认失败时保留文件。大小和分片规则见 [QQ 接入](../../adapter-qq/qq.md)。

## 边界

- **实验性**：平台反爬、登录限制、HTTP 412、公开接口变化会使已通过单测的解析路径失效。
- 仅处理允许访问的公开内容，不破解登录或 DRM；平台逐项实测记录在[插件 README](../../../../plugins/social-media/README.md)。

## 对应实现（本页负责的主源码）

- [`plugins/social-media/src/abogus_johnserf.rs`](../../../../plugins/social-media/src/abogus_johnserf.rs)
- [`plugins/social-media/src/douyin.rs`](../../../../plugins/social-media/src/douyin.rs)
- [`plugins/social-media/src/http.rs`](../../../../plugins/social-media/src/http.rs)
- [`plugins/social-media/src/lib.rs`](../../../../plugins/social-media/src/lib.rs)
- [`plugins/social-media/src/parse.rs`](../../../../plugins/social-media/src/parse.rs)
- [`plugins/social-media/src/websign.rs`](../../../../plugins/social-media/src/websign.rs)

## 验证入口

- 目前未在此功能页指定独立测试；请根据主仓库 CI 和对应模块测试核验，不能据此推断已端到端验收。

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。
