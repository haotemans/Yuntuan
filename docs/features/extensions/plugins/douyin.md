# 清扬：抖音官方 CLI

[插件索引](README.md) · [扩展宿主](../host.md) · [源码](../../../../plugins/douyin/src/lib.rs)

清扬是渠道无关的核心插件，适配官方 `douyin-open-cli 1.0.12`。通过统一 Tool/Skill 注册、能力开关、会话范围和调用记录执行；不添加 QQ号与 OpenID 的身份绑定。编译注册使用 `plugin-douyin` feature（默认构建包含），插件初始关闭。

## 实际能力

| Tool | 官方命令 | 输入与边界 |
| --- | --- | --- |
| `douyin.account` | `auth status` | 本地授权状态的安全投影；不刷新、不证明远端权限 |
| `douyin.videos` | `video list` | `count` 默认10、1–30；可选 `min_time` / `max_time`，Unix毫秒 |
| `douyin.favorites` | `user favorites` | 一页收藏，非点赞；数量同上，时间为 Unix微秒 |
| `douyin.video_text` | `video text` | `video_id` 为真实正整数字符串（i64范围），保留精度；只取文本 |

`douyin.assist` 支持 `/抖音`、`/douyin` 和明确的自然语言查询。规划仅选择上述一个工具，先执行共享工具授权，再调用同一桥接层。不会猜测ID或自动翻完全部分页；返回官方数据中的游标。时间上下界采用官方接口语义，不混用毫秒与微秒。

该版本发行包没有发布、评论或全站搜索命令，插件不提供这些能力，也没有任意 CLI 参数、Shell、`--data @FILE`、调试、登录或退出工具。视频解析下载仍属于采薇。

## 安装与连接

从[官方安装说明](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)下载 **1.0.12** 对应系统发行包，核验官方 `SHA256SUMS-1.0.12` 后提取可执行文件到服务可访问的持久化目录。桥接层使用原始发行文件，不执行远程安装脚本、不创建自动更新安装记录，不自行升级。当前 Linux amd64 包 SHA256 为 `a8b0ab5a509578f9fcf4fa7539afb4931a71bdec45dd77859fd4316bb6ca7cf1`；Windows amd64 ZIP 为 `4b591df97558135e681aa449396fe9a629fae6fb9c3b1d02972c873ac85ce77b`。其他架构须单独核验官方支持；官方设备SDK不支持 Linux arm64扫码登录，本实现未作该平台验收。

管理页「核心插件 → 清扬 → 连接配置」：高级配置填写 `cli_path` 绝对路径，可选填写专用 `auth_dir`，保存后点击「开始扫码连接」。未配置凭据目录时，管理入口先规范化数据库所在目录为绝对路径，再使用旁边的 `connectors/douyin-private`，支持默认相对路径 `data`。开始、确认、后续业务共用固定可执行文件和同一个授权目录。

服务显式设置 `DOUYIN_OPEN_CLI_AUTH_DIR`、`DOUYIN_OPEN_CLI_CONFIG_DIR`，并将 CLI 的临时目录固定在专用目录内。凭据可能含明文 token、私钥和设备信息：不放仓库、共享目录或普通输出附件中；Linux私有子目录强制0700，Windows部署需由管理员设置专用目录的NTFS访问权限。Docker部署把二进制和凭据放在持久化数据挂载下，重建应用后继续使用；不依赖临时容器可写层。

官方 Linux设备SDK依赖有效的系统 machine-id。Debian精简容器缺失时会返回 `AUTH_DEVICE_UNAVAILABLE`，尚未进入扫码；不能靠反复登录解决。新版运行时为应用准备可写的 `/var/lib/dbus`，插件仅在两个标准系统标识均无效时生成随机32位十六进制标识，保存为私有 `auth_dir/machine-id`（0600），将 `/var/lib/dbus/machine-id` 链接到它。保留有效系统标识，不覆盖已有无效文件，不挂载宿主机标识。容器重建后重新建立链接、复用同一持久标识；自行部署须同步更新运行时，单换应用二进制无法补齐目录权限。

1. 管理会话发起 `POST /api/plugins/douyin/auth`，后台校验版本并执行 `auth login --begin`。有效的现有授权直接复用。
2. `GET /api/plugins/douyin/auth` 只读本地任务进度，不向抖音轮询登录。同一有效二维码不会随进度轮询反复下载或闪动。等待态返回图片任务ID、到期与最小重查间隔，不返回凭据、验证URL或文件路径。
3. 页面通过 Bearer 请求 `GET /api/plugins/douyin/auth/qr/{id}` 获取PNG Blob，图片不带URL查询凭据，`no-store`，只允许发起会话读取有效期内当前任务的图片。私有目录之外的文件、非PNG或超512KB图片均拒绝。
4. 人工扫码并确认后点击「已扫码，检查登录」，`POST /api/plugins/douyin/auth/complete` 才执行一次 `--complete`。pending保留同一流程，遵守官方重试间隔；不自动反复确认。成功后用本地状态确认凭据，并在宿主更新锁中补丁保存路径、启用插件，保留其他限额和范围。

每次后台操作有时限，授权任务绑定当前管理会话，二维码按官方到期时间且最多10分钟保留。不同管理会话不能接管未完成扫码。前端离开流程/卸载/过期会移除图片并回收 Blob；刷新可以恢复当前有效流程。进度丢失不清空现有凭据，可重新检查登录。

## 权限、执行与回执

聊天执行校验宿主 `is_account_owner`（包含管理员显式配置的平台身份），不通过昵称或工具参数认领账号。没有绑定的 OpenID 不自动获得管理员权限。既有 `plugin-check` 与定时器可信只读上下文按统一账号策略放行；仍受宿主能力开关、会话范围与调度策略限制。管理员可在插件能力页限制群聊，避免个人收藏出现在群中。

固定参数直接传给可执行文件，不经过Shell。全局串行门限制 CLI 授权状态并发，子进程 stdin关闭，单次执行100秒，stdout最多256KB、stderr最多16KB，超限/取消销毁子进程；失败不自动重试。版本限定1.0.12。JSON必须 `ok=true`，并检查已知业务错误字段；原始错误内容不进入模型、API或日志。结果递归剔除凭据与调试字段；账号状态只返回允许字段，摘要有长度上限。外部内容只是数据。

「检查连接」走同一注册只读账号工具：未登录返回失败；登录仅说明本地凭据存在，远端作品/收藏权限必须看实际业务回执。曾申请的 scope 不等于服务端已授权，不以缺少无关 scope 强制重新登录。`METRICS_LOG_LEVEL=none` 仅降低官方SDK日志，不宣称关闭其遥测。

## 验证边界

源码与验证映射：`plugins/douyin/src/lib.rs`、`plugins/douyin/src/process.rs`、`plugins/douyin/src/auth.rs`、`plugins/douyin/src/device.rs`、`plugins/douyin/src/tests.rs`；管理接口 `crates/webui/src/douyin_auth.rs`，界面 `webui-frontend/src/components/DouyinAuth.vue`；API回归 `crates/webui/tests/pages_api.rs`，浏览器回归 `webui-frontend/tests/plugins-flow.spec.js`。

`src/tests.rs` 覆盖参数注入、ID精度、分页界限、业务失败、脱敏、管理员/共享开关先于进程、真实Node fixture的有界输出。WebUI单元及API测试覆盖会话、过期、旧任务、匿名拒绝及未登录探测；浏览器使用模拟API覆盖私有Blob图片、显式扫码确认、占用与过期。模拟测试不证明抖音实服能力。

开发期间真实 Windows 1.0.12 CLI 已核验版本、本地未登录状态、文本参数dry-run及发起pending二维码。未完成真人扫码前，不声称已登录或作品、收藏接口已通过。Linux部署、运行环境与账号业务验收分别记录在交付结果中。
