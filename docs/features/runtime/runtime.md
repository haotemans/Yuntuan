# 启动、监督与部署

[返回功能索引](../README.md) · [返回文档总索引](../../README.md) · [本模块索引](README.md)

**当前状态：已实现（部署依赖现场环境）**。此判断基于当前 `main` 的代码入口静态核对；真实模型、NapCat 与外部 API 需在目标环境单独验收。

> 程序装配、服务生命周期、容器部署和停机安全。

启动时通过 `Channels` 装配 OneBot、QQ 官方和 Web 聊天插件，统一生成回复出口、宿主服务和状态探针。接入配置和网关生命周期仍由启动流程管理。

启动时独立校验并加载 [QQ 官方主人列表](management.md)。列表为空时不授权，AppID 不匹配时拒绝整批官方授权，不影响 OneBot。更改聊天主人后需重启。装配层将 OneBot 与官方 Bot 的[主人验证](management.md#主人验证)回调接入管理页，仅将官方私聊的固定验证码发送能力交给[控制台登录](../webui/admin-ui.md#qq-验证码登录)。收码授权与 NapCat 扫码提醒分开保存，开启收码无需重启。

## 实际行为

启动时注册有会话范围限制的归档检索工具，并监督[任务归档](../core/tasks.md#任务归档)后台同步。开发沙箱预检通过后注册文件工具，再单独检查任务浏览器镜像协议。缺少浏览器时文件工具仍可用。应用和管理面板共用同一浏览器控制器，仅在使用时创建临时容器，部署条件见[沙箱指南](../../reference/agent-sandbox.md)。

启动时在编译期插件目录后装配内置[自知](../extensions/plugins/self-manager.md)，共享实时工具/Skill注册表与沙箱配置，装配后使用弱引用读取插件状态。运行时扩展目录从插件持久数据加载，不需应用重建；扩展Docker卷需独立备份，应用更新不清理这些卷。

装配LLM时同时注入会话调用指标保存器；与配置热重载路径保持一致。指标只保存模型标识、usage和请求耗时等元数据，不存提示词或密钥。详见[模型角色与运行参数](../webui/models.md)。

启动时采集运行日志并开启有界后台写盘；监督器提供组件状态、重启次数和变更时间快照。日志和进程接口见[运行控制台](console.md)。Linux 前端 CI 同时验证控制台筛选、错误详情及手机布局。

宿主启动时注册内置 `diagnostics.recent` Tool 及同名自检 Skill，共享现有工具和技能注册表，并向自检提供本进程加载的 Bash 启用状态。自检使用的数据源及访问范围见[运行自检](../core/diagnostics.md)。

启动装配完成 SQLite 迁移后按配置分别启动 OneBot 和 QQ 官方网关，并始终装配 Web 聊天渠道；各适配器在构造时向核心渠道注册表登记自己的会话前缀，发送入口按 `platform_reply.platform` 分派到对应渠道，停机时终止官方网关任务。`[qq_official]` 配置类型由 `adapter-qq` 持有，装配层把它的校验与重启提示作为注入式校验器交给 WebUI。V27 起不再同步跨渠道记忆关联，旧 `qq_official.memory_links` 只告警忽略。配置与接入边界见 [QQ 接入](../adapter-qq/qq.md) 与 [Web 聊天接入](../adapter-webchat/web-chat.md)。

- `yuantuan` 包仍是运行时二进制名称；攸宁是项目名称。入口依次加载配置、数据迁移、插件、QQ、任务、定时归纳和 WebUI。
- `Supervisor` 管理长期后台任务的异常与重启；数据库与外部服务的关闭顺序有明确边界。
- 发布包内嵌 NSH Web 构建产物；常规 Linux 测试和构建由 GitHub Actions 完成。Windows Actions 打包仅在 `v*` 发布标签触发时执行。

启动时先安装内置云团图包，再扫描管理员图库；注册采集监听和限速视觉审核后台任务，复用可热更新的 LLM/steal 槽位。审核失败保持待审，不阻塞消息管线；图包安装标记保留管理员后续删除和分类调整。

Linux CI 在全量工作区测试和发布构建前，先运行主理人命令、QQ审核权限与申请队列迁移的针对性回归；复用现有任务及编译缓存，不新增并行打包流水线。

运行时与管理API复用核心归纳配置类型，旧配置缺少画像限额字段时沿用默认值；配置加载和管理页写入均校验时刻、人数、间隔及会话批次预算。夜间画像与群聊归纳共用一个可取消调度句柄，具体规则见[记忆功能](../core/memory.md)。

## NapCat 登录检查

启用 OneBot 和 QQ 官方 Bot 后，可为 `yuantuan` 服务单独挂载只读私密文件 `/run/secrets/napcat-recovery.json`。主进程在配置有效时将 `napcat_login` 注册到监督器，随应用启动、停止。未配置时保持原有行为。这个任务不调用 Docker，不重启 NapCat，也不要求独立定时任务。配置与投递规则见 [NapCat 登录恢复与扫码提醒](../adapter-qq/qq.md#napcat-登录恢复与扫码提醒)。

部署时保持私密文件在配置模板、Git、数据目录和面板备份之外。更换此文件或绑定账号后更新应用容器挂载。Linux CI 先运行模拟登录、提醒去重和重连竞态回归，再执行全工作区测试。现场验收时分开检查登录状态日志、OneBot 的 `get_login_info` 握手和官方 Bot 网关。真实扫码提醒以官方私聊接口回执为准。

## 部署与自动清理

现有服务器使用 `~/yuantuan/deploy.sh <完整提交 SHA>` 部署。入口在 `~/yuantuan` 上加互斥锁，调用 `src/deploy/` 下的 `release.py`、`retention.py` 和 `workspaces.py`。需要 Linux、Python 3.11 以上、Docker Compose、容器内的任务 Docker 和已登记的在线版本。清理部署文件前还需要用 `lsof` 核查跨用户的文件占用，非 root 账号通过 `sudo -n` 调用。服务器上的部署工具要与已验证的主分支文件一致，更新工具时保留现场 Compose 和配置。

准备产物时用 `work=$(~/yuantuan/deploy.sh --workspace "$sha")` 为完整提交 SHA 预留私有目录 `releases/<SHA>/deployment-work/`，验证程序使用 `TMPDIR="$work"`。下载 ZIP、解出的临时程序、部署脚本副本、测试库和截图都放在这里。目录专供临时文件使用，部署成功后会清空。正式镜像包、校验文件、验收证据放在上一级。此命令不更新服务，未完成部署时重试会复用同一目录。

1. 确认合并提交的 Linux CI 成功。把该提交的应用、浏览器镜像和校验文件放入 `releases/<SHA>/`，核对归档摘要、标签、镜像修订和二进制摘要。分别加载到宿主和任务 Docker，使用 `yuantuan:ci-<SHA>` 和 `yuantuan-task-browser:ci-<SHA>`。隔离冒烟验证通过后才将完整 SHA 写入同目录的 `smoke-passed`。
2. 入口复核产物，确认没有在途任务，通过 SQLite 在线备份和运行目录归档创建 `backups/pre-<SHA 前九位>/`。核验清单、配置及两个回滚标签后仅用 `docker compose -f deploy/compose.yml up -d --no-deps --no-build yuantuan` 更新应用。
3. 运行镜像和二进制、健康端点、数据库、配置、QQ 官方网关连接、沙箱、浏览器及 NapCat 容器身份通过检查后，写入 `releases/<SHA>/deployed.json`，随即执行清理。网关连接只代表连接状态，模型调用和投递需要另行验证。切换后若 QQ 尚未就绪，修复后可对同一 SHA 再执行部署入口以复验，保留原快照。

| 对象 | 保留范围 |
| --- | --- |
| 应用及浏览器镜像、对应的 CI 镜像压缩包 | 保留当前及前两次成功部署各自的镜像和已有的正式 `.tar.gz` 包。分开核验两个 Docker 的镜像 ID、版本与标签，保留容器引用和其他用途的镜像。重复的 `verified-*.zip` 经内容校验后删除，受保护版本若只剩 ZIP 则保留。校验文件、验收证据和部署记录用于追溯。 |
| 临时程序和测试残留 | 只清理已有成功记录且目录标记与提交匹配的工作区，以及摘要匹配的独立应用程序副本。暂存中或部署失败的工作区留作重试。 |
| 运行数据与配置 | 最近 3 次部署前的完整快照，包括 SQLite 数据库。 |
| SQLite | 另外保留北京时间今天及前 6 个自然日每天最后一份已有快照，与最近 3 份取并集。按数据库快照时间计算，缺少部署的日期不补造。只保留数据库的目录带有 `retained-db.sha256`。 |

对在线版本运行 `~/yuantuan/deploy.sh --plan <SHA>` 预览文件数量、字节数和镜像范围，或用 `--cleanup` 复核后重试清理。两者均不切换容器。清理随成功部署执行，没有定时任务。

旧版 `deploy-*`、`stage-*`、`yuantuan-*-verify-日期` 和散落的历史镜像包只接受逐文件核实的清单。清单存放于已验收版本的 `reviewed-work.json`，`revision` 指向负责清理的提交，`files` 将相对于部署账号主目录的受限路径映射到 SHA-256。清理后移除清单，未列出的文件保留。禁止仅凭目录名或年龄清空旧目录。

核验保护的回滚镜像和快照后，依据两个 Docker 中所有容器的挂载和进程占用检查部署文件。发现符号链接、硬链接、占用、校验失败或清单变化时停止。只逐个删除已识别的文件、空目录和镜像标签，保护生产数据、Docker 卷、构建缓存、[面板备份](backup.md)及其他服务。

## 边界

- 更新攸宁时必须保留 SQLite、密钥、插件配置和 NapCat 账号登录状态；**不要顺手重启/重建 NapCat**。
- 部署指南见[项目 README](../../../README.md)和[运行时设计](../../design/runtime-design.md)。

## 对应实现（本页负责的主源码）

- [`crates/core/src/lib.rs`](../../../crates/core/src/lib.rs)
- [`crates/core/src/supervisor.rs`](../../../crates/core/src/supervisor.rs)
- [`crates/yuantuan/src/config.rs`](../../../crates/yuantuan/src/config.rs)
- [`crates/yuantuan/src/db.rs`](../../../crates/yuantuan/src/db.rs)
- [`crates/yuantuan/src/main.rs`](../../../crates/yuantuan/src/main.rs)
- [`crates/yuantuan/src/shutdown.rs`](../../../crates/yuantuan/src/shutdown.rs)
- [`deploy/deploy.sh`](../../../deploy/deploy.sh)
- [`deploy/release.py`](../../../deploy/release.py)
- [`deploy/retention.py`](../../../deploy/retention.py)
- [`deploy/workspaces.py`](../../../deploy/workspaces.py)

## 验证入口

- [`crates/core/tests/sqlx_storage.rs`](../../../crates/core/tests/sqlx_storage.rs)
- [`deploy/tests/test_retention.py`](../../../deploy/tests/test_retention.py) 用临时 SQLite、ZIP、目录和模拟 Docker 验证保留规则、文件占用、历史清单、引用保护和部署失败路径。现场镜像及网关状态需要单独检查。

维护规则：修改上列源码的功能行为时，同一 PR 更新本页；新增、删除或迁移模块时同步更新 `catalog.json`。测试入口只代表可追踪的验证位置，不代表本次执行通过。

V12启动保持现有服务装配，Agent默认2个执行槽；任务回聊由pipeline持有的后台worker处理，随pipeline取消。主进程用量sink保存供应商可用的缓存统计，未知值保持NULL。

消息恢复不再在启动阶段逐条等待模型：只修复持久处理状态，由消息管线每30秒补读。受监督管线重启时同样恢复推理状态，执行状态不明保持uncertain。

V14迁移回归同步最新版本断言，继续验证已有申请、记忆、消息和运行配置保留；消息失败边界见[会话调度](../core/conversation.md)。

核心导出working_context模块，启动迁移新增V16工作记忆表；现有画像、群记忆、任务、Provider和插件配置不被模板覆盖。Linux CI新增工作记忆和回复时效针对性回归，再运行既有全工作区测试。部署仍只切换yuantuan应用，NapCat保持原容器与登录态；设计完整性不代表已部署，详见[工作记忆](../core/memory.md)。

核心迁移增加V17任务说明表，Linux CI在全量测试前验证任务说明、版本恢复与管理API；仍保留2个任务执行槽，不改变NapCat、Provider或插件设置。迁移实现不代表已部署，服务器切换需独立请求与现场验收。


启动装配将同一个ToolRegistry同时注入聊天管线与TaskRunner，Router/Chat可了解实际底层工具，仍由Agent执行任务细节。插件热注册/注销共享实例；不额外创建一套工具实现、不改变默认开关或自动启用沙箱。该改动不新增数据库迁移，工具协议和回执继续V18，见[任务功能](../core/tasks.md#工具发现与参数修正)。


启动夜间调度时传递与Router/Chat/任务共用的`llm_slot`；保存Provider或角色配置后，后台会话下一批、人物下一次也读取新配置，避免持续使用启动时模型。凌晨3点、每晚10人、串行60秒间隔仍沿用现有配置；持久覆盖、诊断及同类失败熔断见[记忆功能](../core/memory.md#v19近期增量历史补齐与整理诊断)。这项源码修改不等于目标服务器已更新。


新增公共 `scheduled_tools` 受监督调度协程，使用与插件和 Agent 共用的 ToolRegistry；通过 SQLite 到期扫描和租约恢复，不为夸克另造 Cron。服务关闭时与其它受监督后台组件一同停止。此处只读每日检查，无自动换链；业务契约见[统一每日只读工具调度](../core/scheduler.md)。

编译清单新增默认编入的 `plugin-qzone` feature，装配层将已有适配器和security.super_admin_qq传入受限QQ空间服务；未编译该feature则无对应插件，新运行目录仍沿用插件默认未启用规则。不创建第二个QQ登录会话，应用部署不得随带重启NapCat。具体功能见[QQ空间](../extensions/plugins/qzone.md)。


服务插件默认编入 `plugin-tencent-docs` 和 `plugin-quark-drive`，运行时仍默认关闭；无 Token 或无 CLI/授权时不伪造连接成功。Dockerfile 的 connector-runtime 阶段提供 Node.js 22，CLI 及其 OAuth 配置须由管理员安装到持久 data 路径；仓库镜像不会下载账号凭据或在后台运行官方更新脚本。Docker 构建已补齐全部 workspace manifests、编译所需 SKILL.md 和实际前端构建产物。CI 对 Node 基础运行时做烟测，该烟测不代表完整应用镜像/真实账号联调；应用 Linux 构建和后端测试另行执行。只改仓库不等于更新服务器。

默认编译增加核心插件 `plugin-douyin`（清扬），仍默认关闭；Dockerfile缓存层同步包含抖音插件和WebChat适配器清单。运行时为设备SDK准备应用可写的 `/var/lib/dbus`，缺失系统machine-id时由插件建立到持久私有标识的链接，不在镜像中固化设备或账号数据。CLI版本、凭据目录、扫码与部署边界见[清扬](../extensions/plugins/douyin.md)。

装配在插件加载后、开始接收事件前，将 security.super_admin_qq 写入共享账号身份槽；腾讯文档/夸克的 Connector 和工具可见性均从该槽校验。它是启动配置，变更后需要重启云团；不改变现有 QQ空间适配器的账号检查。

## 定时 Agent 与 Bash 装配

启动额外监督 scheduled_agents，使用当前热更新模型槽、共享 ToolRegistry/EventBus 与原 TaskRunner，契约见[每日 Agent 任务](../core/scheduler.md)。Bash 配置启用但环境预检失败时告警、保持未注册，主应用继续服务。管理接口使用启动时加载的沙箱配置显示状态、执行无命令预检；修复后重启生效。Docker 预检不等同于真实模型任务成功。

## 统一管理与守护重启

装配主人和持久运维授权、管理工具与显式重启技能；运行时注入管理服务给 WebUI，重启请求通过内部 watch 信号进入优雅停机链路，由明确配置的进程守护恢复。不再要求容器部署的用户手动 SSH 重启，不操作 NapCat。运行时镜像声明 supervised 模式，需配合 Compose restart policy；完整授权/状态契约见[机器人管理](management.md)。

## 能力注册表装配

启动装配通过 `ServiceRegistry` 注册协议网关（`onebot_gateway`、`official_gateway`）及扩展服务（群管理、QQ 空间），并经 `PluginManager::load_with_registry` 注入插件宿主，替代逐项位置参数；同时向 WebUI 注入 `adapter-qq::avatar_resolver()` 与 `config_hooks`（移除原核心层 `napcat_slot` 依赖）。

## 自定义数据目录与响应时间

应用启动和模型配置热更新都按当前 `data.dir` 定位数据库。模型调用耗时与 token 用量写入该库的 `llm_call_metrics` 和 `llm_usage`，与当前会话记录关联。使用独立目录验收时，应在未热更新配置的情况下发起一次网页对话，再检查当前目录的调用记录和[决策追踪](../webui/admin-ui.md#云团记忆与图片输入)。
