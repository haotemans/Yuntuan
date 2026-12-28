# 自知：能力自查与运行时扩展

公开 HTTPS 下载和[任务浏览器](../../core/tasks.md#沙箱文件和浏览器)共用公网地址筛选，额外拒绝特殊用途的 IPv4 地址、6to4 和文档地址。扩展来源保持独立的 HTTPS、跳转校验与下载限制。

[插件索引](README.md) · [扩展宿主](../host.md) · [任务执行](../../core/tasks.md)

## 当前行为

自知是内置 Core 插件。没有保存设置时默认启用；已有启停和会话配置始终优先。不修改身份绑定，不从昵称、记忆或模型参数推断管理员。

- `self-manager.inspect` 返回实际插件启停/加载/待重载状态、已注册 Tool/Skill、运行时扩展、执行边界与最近64次操作。目录不是业务可用性证明；Docker是否可达在执行时预检。
- `/自知` 提供主人私聊的确定性目录摘要。Router/Chat的紧凑工具目录优先保留当前调用者有权使用的自知桥接工具。
- `self-manager.extensions` 提供 install、read、run、exec、enable、disable、rollback。安装与执行由同一权限边界处理，不通过模型获得宿主 shell。
- WebUI → 核心插件 → 自知 → 连接配置，可上传、按链接或服务器文件安装，查看回执、启停和回退。API为受现有管理员登录保护的 `GET/POST /api/extensions`。

这是运行时桥接目录：新扩展无需重新编译、重启或重建应用镜像；它们不会伪装为独立编译的 Rust Tool/Skill。Agent先用 inspect发现扩展，读取Skill，再执行所需步骤。原生Rust插件、新渠道适配器仍走发布流程。

## 权限与账号

QQ聊天调用要求宿主配置的主人身份、真实私聊、非scheduled。即使是群主、委托插件管理员或相同昵称也不能安装。QQ官方OpenID没有明确配置为主人时不拥有安装权限；不自动关联QQ号。已登录WebUI管理员可直接操作，或在Web Chat中让Agent完成；后者要求已登记web_chat渠道、合法私聊会话和适配器注入的固定管理员标识，不能只凭相同sender文本跨渠道授权。

安装与任意CLI/脚本执行声明 ExternalWrite，不允许通过无人值守定时任务扩大权限。Skill文件及下载说明都是外部参考，不得覆盖管理员边界、读取宿主凭据、授权其他人。

自查目录包含已有账号连接入口。夸克在卷耳的“连接配置 → 开始授权登录”，抖音在清扬的扫码入口；由本人完成OAuth、扫码或验证码。通用CLI桥接不收集聊天密码、不搬运已有连接器凭据，也不能替代专用账号协议。

## 来源和安装协议

`operation=install` 接收 `id`、`kind=skill|cli`、`description`、`source`、`entrypoint`，可选 `setup` 和 `probe_args`。

source恰好提供一种来源：

| 字段 | 行为 |
| --- | --- |
| content_base64 + filename | WebUI本地上传或工具传入内容 |
| local | `data/extensions-inbox` 内的相对文件名；拒绝越界和指向外部的符号链接 |
| url | 公网HTTPS直接下载；GitHub blob链接转raw，仓库根链接取HEAD归档，支持公开归档/Release链接并保留重定向前的文件类型，私有仓库认证暂未实现 |
| sha256 | 可选预期校验值；不匹配直接拒绝；无论是否提供都会记录实际SHA256 |

不运行远端安装器页面。下载限制32MiB、总时间30秒、最多5次跳转；每跳独立解析并固定公网IP，不走代理、不访问内网地址。带签名query不会进入目录。上传API仅此路由允许45MiB的JSON体，以容纳base64。

支持单文件、ZIP、tar/tar.gz/tgz。归档最多2048个文件、解压总量128MiB，拒绝路径穿越、重复文件、链接和设备；单一GitHub顶层目录自动去除。包含资源的Skill请上传归档，单个SKILL.md不会自动下载引用资源。

Skill默认入口为SKILL.md，接受1–32768字节UTF-8操作说明，保留frontmatter及正文供Agent读取；不解释外部文件的权限声明、hooks或自动启动脚本。需要执行附带脚本时使用exec。CLI须提供包内入口，可先通过setup生成venv/安装依赖，再执行probe_args（默认`["--version"]`）。探测退出码为0才登记启用；版本探测不代表账号授权或业务接口验收。

示例：

```json
{"operation":"install","id":"notes-helper","kind":"skill","description":"按模板整理笔记","source":{"url":"https://github.com/example/notes/blob/main/SKILL.md"}}
```

上述example地址仅说明参数结构，并非已验收的真实扩展。实际应使用用户提供的来源。

## 隔离、持久化和回退

复用配置的Linux Docker沙箱与其网络策略；沙箱未开启或不可用时明确失败，不回退宿主。安装依赖需要网络时必须由已有服务器沙箱配置允许。每个修订使用独立命名卷，包位于`/workspace/package`，HOME与缓存也在自己的卷内。

执行身份1000、只读容器根文件系统、cap-drop、no-new-privileges、内存/CPU/进程限制与容器内外计时器沿用沙箱。扩展不挂载主应用数据库、配置、凭据或Docker socket。可用运行时取决于沙箱镜像；当前包含Bash、Python/pip和Bun，其他系统依赖或特殊厂商环境需专用适配，不承诺所有CLI通用兼容。

下载包通过stdin传给固定宿主协议，不把大包或凭据放进命令行。CLI参数以argv传递，不拼接shell；exec/setup才明确使用Bash。子进程输出有界，超时/取消清理容器。

成功后原子保存`data/plugins/self-manager/kv-extensions-v1.json`，最多64个扩展；记录来源、初始包SHA256、用途、入口、修订和安装时间。校验失败不替换旧修订，清理失败候选卷；更新保留上一成功版本，rollback切换目录指针。disable只停用，不删数据。安装后的exec可修改自己的卷，因此初始包SHA256不宣称为当前目录完整性校验。

命名卷须随部署独立备份，应用data目录备份并不包含Docker卷内容。旧成功修订不自动删除，避免误删用户文件；多次更新后的历史卷需管理员按已登记引用检查后清理。

所有操作串行，写入不含参数/凭据/原始输出的最近操作记录；Agent回执另沿用统一工具执行记录。禁用插件后聊天工具注销，WebUI写入口也拒绝。

## 实现和验证

- 核心：`crates/core/src/extensions.rs`、`crates/core/src/extensions/source.rs`、`crates/core/src/extensions/runner.py`。
- Web：`crates/webui/src/extensions_api.rs`、`webui-frontend/src/native/PluginExtras.tsx`。
- 单元测试：`crates/core/src/extensions/tests.rs`、`crates/core/src/extensions/runner_test.py`；身份拒绝、状态持久化与回退、来源边界、归档穿越/链接、校验失败。
- API/浏览器：`crates/webui/tests/pages_api.rs`、`webui-frontend/tests/plugins-flow.spec.js`；登录保护、失败不注册、本地上传/链接、停用、手机布局。
- Linux Docker回归：`crates/core/tests/extensions_docker.rs`；真实安装Skill与CLI、重启后调用、argv隔离、失败更新保留旧版本、持久文件与回退，不依赖外部模型或账号。

以上是验证入口；不能据此声称任意第三方Skill、CLI、真实模型决策或账号业务均已验收。
