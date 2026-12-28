# Agent 开发沙箱

[文档索引](../README.md) · [后端工作记录](../changes/backend-hardening-workbench.md)

## 当前实现

2026-10-09 第一版为 Agent 注册 `sandbox_exec`。后端调用 Docker CLI，在独立 Linux 容器中执行 Bash；镜像预装 Git、Python 3.12（含 pip/venv）、Bun 1.3.0、ripgrep。没有宿主命令执行降级路径。实现入口：[工具](../../crates/core/src/tools/sandbox.rs)、[Agent](../../crates/core/src/agent.rs)、[镜像](../../deploy/sandbox/Dockerfile)。

执行链路：`Agent → Tool Registry → sandbox_exec → Docker CLI → 临时容器 + 当前任务的命名卷`。

- `ToolCtx.task_id` 由执行器注入，模型不能传 task_id、挂载点、Docker 参数、镜像或网络选项。
- 每条命令创建一个容器，完成后删除；同一任务始终挂载 `<namespace>-workspace-<task_id>` 到 `/workspace`，不同任务使用不同卷。卷跨命令和后端重启保留；现有中断任务仍按 Agent 规则失败收尾，不自动重放。
- `cwd` 是 `/workspace` 内的相对目录。每次是新 shell，`cd`、`export` 和后台服务不跨调用保留；文件、Git 仓库、venv 和包缓存保留。
- stdout/stderr 并行读取，各自限长，超限继续排空。返回退出码、超时标记、耗时和截断标记。非零退出码仍作为命令结果返回给模型，不能视为命令成功；124 按 GNU timeout 惯例表示超时，137 可能是强制终止或内存限制，不能据此唯一判断原因。
- 任务回放 `tool_result.details` 保存命令和有界输出；不要在命令文本或打印输出中放凭据。其他工具默认不额外保存详情。
- Tool trait 增加参数 JSON Schema，Agent 目录携带 schema，MCP 转发已有 `inputSchema`。当前统一执行器同时支持JSON动作与显式原生tool_calls，完整规则以[任务功能](../features/core/tasks.md)为准。

## 配置

向实际使用的 `config.toml`（Compose 部署为 `deploy/yuantuan-config.toml`）追加：

```toml
[sandbox]
enabled = true
docker_command = "docker"
image = "yuantuan-sandbox:local"
namespace = "yuantuan"
network = "none"
memory_mb = 512
cpus = 1.0
pids_limit = 128
timeout_secs = 60
max_output_bytes = 16384
```

默认 `enabled=false`：旧配置继续运行，不注册沙箱工具，也不调用 Docker。启用后启动检查 Docker daemon 与本地镜像均为 Linux；不可用时告警、不注册 Bash，主应用继续服务，修复后重启。执行时 `--pull=never`，镜像必须预先构建。修改配置重启生效；配置 API 在写文件前校验沙箱字段，明确返回 `requires_restart`。运行参数页提供沙箱配置，定时任务页展示注册状态与环境预检；预检不执行命令。

`timeout_secs` 上限 90 秒，为 Docker 创建、停止和清理留出时间；Agent 原有 120 秒工具超时、10 轮预算、默认最多 2 个任务并发。每次命令可申请更短的超时，不能超过配置上限。

`network="none"` 支持已有文件与预装工具，不支持克隆远端或下载包。管理员设为 `bridge` 后可以访问外网，也可能访问宿主/局域网服务；这里没有域名白名单或内网地址拦截。需要细粒度网络隔离时，在专用 Docker daemon 的网络层配置策略。模型不能改变此设置。

## Linux 部署

推荐后端连接**专用 rootless Docker daemon**，其数据目录和用户只服务 Agent 沙箱。控制端拥有该 daemon 的管理能力；Docker socket 只交给后端，不挂进执行代码的沙箱。rootless daemon 要能通过 cgroup v2/systemd delegation 实际执行 CPU、内存和进程限额。

1. 准备好专用 rootless Docker socket，确认后端容器的 UID 1000 可访问它。以下路径为示例，需要按服务器调整。外层 Compose 仍使用原有 Docker context。

   ```bash
   export YUANTUAN_DOCKER_SOCKET=/run/user/1000/docker.sock
   DOCKER_HOST="unix://${YUANTUAN_DOCKER_SOCKET}" docker info
   DOCKER_HOST="unix://${YUANTUAN_DOCKER_SOCKET}" docker build \
     -t yuantuan-sandbox:local deploy/sandbox
   ```

   构建参数 `BUN_IMAGE`、`PYTHON_IMAGE` 可选其他经验证的版本或 digest。不要在镜像内放 API key、SSH 私钥或业务配置。

2. 修改沙箱配置后，启用可选 Compose overlay：

   ```bash
   docker compose -f deploy/compose.yml -f deploy/compose.sandbox.yml \
     up -d --build yuantuan
   ```

   Overlay 选用后端 `sandbox-runtime` 构建 target（仅增加 Docker CLI），并设置后端的 `DOCKER_HOST`。普通 Dockerfile 默认 target 保持原运行时。Bun/Python/Git 只装在沙箱镜像里。

3. 如果直接运行 Linux 后端二进制：为该进程安装 Docker CLI，设置同一个 `DOCKER_HOST`，配置 `[sandbox]` 后启动即可。

既有生产配置保持原样；远端验收使用独立源码目录和测试资源，结果见下方“验证状态”。

## 验收与使用

在装有 Rust 工具链、能够连接专用 Linux Docker daemon 的机器上执行：

```bash
DOCKER_HOST="unix://${YUANTUAN_DOCKER_SOCKET}" \
  cargo test -p yuantuan-core --test sandbox_docker -- --ignored --nocapture
```

测试验证三种开发工具、同任务文件与 Git 状态保留、跨任务隔离、非 root 身份、根文件系统只读、非零退出码、大输出截断、超时、取消清理与 Docker 限额配置。测试使用随机命名空间，只清理本次的测试卷。默认 `cargo test --workspace` 不要求 Docker，真实容器测试显式标记 ignored；不能把普通测试通过等同于容器验收通过。限额字段验收不替代服务器实际压力测试。

服务器未安装 Rust、使用普通 Docker 时，可在独立源码副本执行：

```bash
bash deploy/sandbox/verify.sh
```

该[脚本](../../deploy/sandbox/verify.sh)构建 `yuantuan-sandbox:local`，在 1 核/1.5 GiB/256 进程上限的 Rust 1.92 容器内编译测试，再由当前 Linux 用户执行测试程序；编译容器不挂 Docker socket。缓存留在 `.sandbox-verify/`（已忽略），测试串行运行。使用现有同名镜像的环境应先选择独立测试 daemon，避免覆盖生产沙箱镜像。该无 Rust 入口的 rootless 编译路径尚未验证。

模型可调用：

```json
{"action":"tool_call","tool_name":"sandbox_exec","tool_args":{"command":"git --version; python --version; bun --version"}}
```

写文件、计算、运行 JS 示例：

```json
{"command":"python - <<'PY'\nfrom pathlib import Path\nPath('answer.txt').write_text(str(sum(range(101))))\nprint(Path('answer.txt').read_text())\nPY\nbun -e 'console.log(6 * 7)'"}
```

需要第三方 Python 包时在工作区建立 venv：`python -m venv .venv`，后续使用 `.venv/bin/python` 和 `.venv/bin/pip`。Bun 项目直接在工作区执行 `bun init` / `bun install` / `bun run`；下载依赖需管理员开启网络。Git 可本地 init、diff、commit；远端访问需要网络，私有仓凭据注入尚未实现。

## 资源与保留边界

- 容器使用 UID/GID 1000、只读 rootfs、删除全部 capabilities、禁止新增权限、限制 CPU/内存（禁用额外 swap）/进程数/文件描述符；`/tmp` 为 128 MiB tmpfs。只读根和非 root 不等于虚拟机级隔离，仍与宿主共享内核。
- 容器内 `timeout` 限制命令生命周期，宿主另外限制整个 Docker 调用。正常完成 `--rm`；超时/取消触发 `docker rm --force`。后端被 SIGKILL 或 Docker daemon 不可用时无法承诺立即清理；容器内计时器提供第二道终止机制，清理失败会记日志。后端超时可能无法保留部分输出，返回明确截断标记。
- 工作卷**不会自动删除，也没有逐任务磁盘配额**。应为专用 daemon 的数据目录配置容量约束并安排运维清理；没有复用跨任务包缓存。默认关闭沙箱，适合先在受控任务中验收。
- 查看容器：`docker ps -a --filter label=yuantuan.sandbox=yuantuan`。查看工作卷：`docker volume ls --filter name=yuantuan-workspace-`。这些命令都必须指向沙箱 daemon。
- 任务完成且文件已取出后，由管理员针对明确的卷执行 `docker volume rm <完整卷名>`。不要对整个服务器执行 volume prune 作为沙箱清理。
- 命名卷不纳入备份。需要保留的文件应在[任务回放](../features/core/tasks.md#沙箱文件和浏览器)中保存为成果，已保存的副本与归档 JSON 随数据目录备份。尚无自动卷回收。

## 文件桥和任务浏览器

启用沙箱并通过预检后，文件操作在同一任务卷的独立容器运行，固定使用 Python 3 的隔离模式。只读操作以只读方式挂载。文件容器和浏览器始终使用 [Docker none 网络](https://docs.docker.com/engine/network/drivers/none/)，即使 Bash 选择 bridge 也不改变此限制。

浏览器为独立的 [Linux 镜像](../../deploy/browser/Dockerfile)。部署时从同一 main 提交的 GitHub Actions 下载 `yuantuan-browser-linux-x86_64`，校验制品摘要和内部 `yuantuan-browser.sha256`，在应用使用的专用沙箱 daemon 加载 `yuantuan-browser.tar.gz`。核对镜像 `yuantuan-task-browser:ci-<提交>` 的 revision 标签后再标记为 `yuantuan-task-browser:v1`。重启应用进行协议检查。缺少兼容镜像只关闭浏览器入口，不要求常驻容器或额外端口。

截图由容器内的 Chromium 渲染，使用文泉驿、Liberation 和 DejaVu 字体。镜像构建时以工作进程用户运行 `fc-list`，检查中文、拉丁文、阿拉伯文和希伯来文的代表字形。检查只覆盖指定字符，遇到特殊字体或复杂排版时仍需查看实际截图。

每个实例最多一个会话。按需创建只读、非 root、无宿主挂载的 Chromium 容器，限制 1 CPU、512 MiB、128 进程、3 分钟空闲和 10 分钟总时长。浏览器使用 [Playwright 路由](https://playwright.dev/docs/api/class-route) 和 [独立上下文](https://playwright.dev/docs/api/class-browsercontext)，禁用服务工作线程和 WebSocket。网页请求经标准流交给宿主校验并转发。只允许公网域名的默认 HTTP(S) 端口，限制跳转、固定每次解析得到的地址，拒绝本地、私网及特殊地址。地址范围参考 IANA 的 [IPv4](https://www.iana.org/assignments/iana-ipv4-special-registry/) 和 [IPv6](https://www.iana.org/assignments/iana-ipv6-special-registry/) 注册表。每次操作最多转发 64 个请求，单响应最多 8 MiB，交给页面的响应体合计最多 24 MiB。

自动操作只转发 GET 和 HEAD，不携带管理员登录状态。人工接管后浏览器只能由面板原会话使用。填写或上传后将后续请求锁定在当前 HTTPS 来源，另开地址将重建上下文。POST 须逐次确认。浏览器的单页、网络、验证码和交互控件限制可能导致特定站点无法使用。提交遇到中断时，先在站点核实结果。验证路径和未实现项见 [ADR-0020](../adr/0020-task-artifacts-browser-archive.md)。

## 验证状态

### 2026-10-10 记录：165 服务器实测

- 授权来源：用户明确允许到“165 那台服务器”测试。环境：`165.154.182.21`，Ubuntu 24.04 / Linux 6.8，2 核、约 3.8 GiB 内存，Docker 29.1.3，普通 rootful daemon，cgroup v2/systemd。
- 测试代码为 `aba9087`，独立目录 `/home/ubuntu/yuantuan-sandbox-verify-aba9087`；入口为本轮新增 `deploy/sandbox/verify.sh`。构建测试耗时 2 分 44 秒，两个真实 Docker 集成测试均通过（0 失败、0 忽略，执行 4.82 秒）。日志与退出码保留为该目录的 `verify.log`、`verify.exit`，退出码 0。
- 镜像成功构建，大小 119,366,008 字节；镜像 ID `sha256:ecf49c0ca25778f308bde1bf587d06b8f351f94758cd5bfeb25155b3104f792b`。工具实测：Git 2.39.5、Python 3.12.15、Bun 1.3.0。
- 通过：文件/Git 状态跨调用保留、跨任务隔离、非 root 身份、只读根目录、未挂宿主配置或 Docker socket、非零退出码、stdout/stderr 截断、超时与取消清理。结束后按标签检查无遗留测试容器，三个测试命名卷均已删除；镜像、独立源码、编译缓存和日志保留用于复验。
- 独立容器探测读取 cgroup 文件：`memory.max=536870912`、`cpu.max=100000 100000`、`pids.max=128`；默认禁网无路由。此证据确认内核约束已设置，不代表做过 OOM/持续负载压力测试。
- `bash -n deploy/sandbox/verify.sh` 和两份 Compose 合并的 `config --quiet` 检查通过。未启用生产沙箱、未重启现有服务；后端 `sandbox-runtime` 镜像启动与 rootless socket 权限/Compose 实际部署仍待验收。
- 连接时原有 `yuantuan` 已处于 `Exited (137)`，`OOMKilled=false`；没有据退出码推断原因，也未在本次测试中恢复该服务。

此前本地 Rust 验证见[后端工作记录](../changes/backend-hardening-workbench.md)。
