# Repository Agent Instructions

## 1. Principles
- Prioritize correctness, speed, maintainability, and low resource usage.
- Work autonomously; avoid unnecessary confirmations and repeated operations.
- Inspect only relevant files; reuse known context and results.
- Prefer minimal, targeted changes over broad rewrites.
- Never claim unverified results.

## 2. Repository & Documentation
- Inspect relevant repository structure, code, tests, and documentation before editing.
- The GitHub repository `haotemans/youning` is the shared source of truth; use the current branch and remote commits rather than machine-specific paths.
- Maintain a clean, modular, consistent directory hierarchy.
- Keep source code, tests, documentation, and directory indexes synchronized.
- Update affected README, module docs, architecture docs, and file references.
- Maintain `module → feature → source → tests` ownership in `docs/features/catalog.json`.
- Keep one canonical feature document under `docs/features/<module>/`; plugin documents belong in `docs/features/extensions/plugins/`. Directory `README.md` files are indexes, not duplicate feature descriptions.
- Update the affected canonical feature document in the same PR as code, API, configuration, UI, or test changes; update the catalog when source or test paths change.
- Run `python scripts/check_feature_docs.py` before committing; use `--base origin/main` to check PR synchronization after committing. Link to detailed rules in [docs/governance.md](docs/governance.md).
- Distinguish implemented behavior, planned work, mock validation, and real-service verification; never use a design document or a green build as proof of live behavior.
- Place new files in their proper modules; avoid scattered files and duplicate implementations.
- Remove verified dead code, obsolete files, unused dependencies, and redundant documentation.
- Update imports, paths, and manifests when restructuring modules.
- Keep generated files, caches, binaries, and temporary outputs out of Git.
- Preserve useful build caches, user data, and unrelated changes.
- Avoid unnecessary restructuring or documentation duplication.

## 3. Implementation & Validation
- Follow existing architecture, conventions, and interfaces.
- Implement complete changes with appropriate tests and documentation.
- Run targeted tests, lint, and type checks before expensive full builds.
- For documentation-only changes, validate documentation, mappings, and links; do not manually trigger optional application builds or packaging. Existing required CI checks must still pass.
- Reuse dependencies, virtual environments, and incremental build caches.
- All compilation and packaging must run in GitHub Actions, managed using `gh`; do not compile on this workstation or the deployment server. This includes Rust builds/checks/tests that compile code, frontend builds/type checks/browser suites that start a build or dev server, and Docker image builds that compile application sources.
- Local work is limited to editing, Git operations, lightweight documentation/static validation that does not compile, and transferring verified CI artifacts. Do not install local build toolchains or regenerate local build output without an explicit later user request.
- Use Linux GitHub Actions runners for routine validation and release artifacts. Use a Windows GitHub Actions runner only when Windows-specific validation or packaging is explicitly required; do not run routine Windows builds.
- Reuse GitHub Actions dependency/build caches. Download only the exact validated artifact needed for delivery, preferably directly to the server; avoid accumulating local artifact copies. Remove verified disposable local build outputs when freeing space, but preserve user data, unrelated files, useful dependencies/caches, and rollback evidence; never follow junctions or symlinks during cleanup.
- Trigger expensive packaging only when required.
- Do not claim platform-specific validation when the platform is unavailable.

## 4. Git & CI
- Check `git status` and relevant `git diff` before committing.
- Stage only related changes; never commit secrets.
- Commit completed work automatically with meaningful messages.
- Batch related changes and minimize remote pushes.
- Inspect `.github/workflows/` once; refresh only when changed.
- Push the completed task branch and identify CI for its exact commit; do not reuse an earlier commit's green result as evidence for a new head.
- Avoid redundant workflows, excessive polling, and full-log downloads.
- Monitor required CI using `gh run watch <run-id> --compact --interval 60 --exit-status`.
- Read failed logs only; fix root causes before retrying.
- GitHub Actions runners execute remote builds; `gh` only manages them.
- Report `Not Run` when no relevant CI was triggered.

## 5. Pull Requests & Merging
- Reuse existing PRs or create one when appropriate.
- Standing user authorization: automatically commit and push completed work, then merge the task PR into `main` once required CI for its exact current head and applicable browser regressions pass. Mark a draft PR ready when necessary; do not stop at a passing branch or ask for confirmation again.
- UI and browser behavior changes require relevant browser tests. For changes without browser impact, report `Browser: Not Applicable` with the reason and complete the applicable checks. Respect a later explicit request to defer merging or deployment.
- Prefer the repository's established merge strategy.
- Never force-push, bypass protection, or merge failing required checks.
- Verify remote commits, CI results, and final merge state.

## 6. Efficiency & Reporting
- Minimize token usage, network traffic, tool calls, and build time.
- Avoid repeated file reads, dependency installation, and unchanged tests.
- Prefer targeted searches, diffs, logs, and incremental verification.
- Clean disposable artifacts only when safe and necessary.
- Stop repeated attempts when a concrete external blocker is identified.
- Report concisely: changes, commit, push, CI, merge, and blockers.

## 7. Server Deployment
- Standing user authorization: after the validated application/UI change is merged into `main`, automatically deploy that merged version to the existing server and finish the health/QQ checks below. No additional deployment confirmation is needed. Respect an explicit request to defer deployment; documentation-only changes do not require a service update unless requested.
- By default, build/update/restart only the `yuantuan` service. Keep the existing NapCat container running; do not recreate, redeploy, or restart NapCat without a separate explicit request.
- After preparing the image, update only the application with `docker compose -f deploy/compose.yml up -d --no-deps --no-build yuantuan`. Do not run untargeted Compose `up`, `down`, or `restart` during an application update.
- Do not apply NapCat Compose changes as part of a normal application deployment; preserve its container and named volumes to retain QQ login state.
- Preserve databases, runtime configuration, provider credentials, plugin settings, enablement state, and unrelated runtime data. Back up before switching versions and retain a usable rollback image/artifact.
- Use the GitHub-built Linux artifact for the exact validated commit; verify its checksum and the running revision. Never overwrite server configuration with a repository template.
- Check application health and the existing QQ connection after deployment; distinguish a healthy process from successful model calls or confirmed media delivery.
- If SSH or another external dependency is blocked, preserve prepared artifacts and report the blocker; do not claim deployment succeeded.

## Execution Order
Inspect → Implement → Update Docs & Structure → Validate (including applicable browser tests) → Commit → Push → Check exact-head CI → Merge into main → Verify the merged revision/artifact → Deploy application changes → Verify health and QQ connection.

**Keep code clean, documentation accurate, project structure consistent, and operations efficient.**

## 8. 高通过率与多 Agent 避坑规则及 78~80 轮自动交接

用 Codex CLI 在 free.pirten.com 开发时，从分工到测试都遵守以下 6 条规则。长任务接近 78~80 轮时，自动写好 `HANDOFF.md` 并提醒用户开新会话。

### 高通过率与多 Agent 避坑硬规则（6 条）

1. **在同一会话里完成开发和验证**。每个独立会话都要完成真实的端到端编程任务，从改代码到跑测试。至少 2 轮用户对话，助手回复和工具调用合计至少 15 轮。单轮问答、只查一行或不用工具的短活并入主会话，不要单独开会话或刻意凑轮数。
2. **多 Agent 不重复派发**。并行时，每个会话负责独立的模块或子任务，范围互不重叠。不要把同一道题或完全相同的提示词发到多个会话反复跑。重复任务不计入通过奖励。
3. **不压缩上下文，不中途换模型**。关闭客户端的自动压缩，也不要手动压缩（`/compact`）。同一会话不要切到非本站模型继续开发。
4. **用官方编程客户端接入**。选用 Codex CLI、Claude Code、OpenCode 或 Cline。支持 Responses 的客户端请用 `/v1/responses`。新版 Codex 用户请在 `~/.codex/config.toml` 顶层设置 `approvals_reviewer = "user"`，改由用户审批，停用本站未开放的自动审批模型 `codex-auto-review`。
5. **保护密钥、凭据和私有代码**。提示词、命令行输出、日志、单元测试和交接文件中严禁出现真实 API Key、Token、PEM 私钥、个人敏感信息、公司私仓代码或公司和客户的保密资料。建议用[隔离启动脚本](https://free.pirten.com/isolation)，只开放当前项目目录。
6. **提前交接，别误点撤回**。接近 78~80 轮或上下文接近 180K~200K tokens 时，按下方流程写好 `HANDOFF.md`，提醒用户开新会话，避开 100 次调用上限。在「我的质量」页，已通过或待定的会话一旦撤回，就会记为未通过，直接拉低通过率。

### 78~80 轮自动交接硬规则

为避免触发单会话 100 次调用上限或 250K 输入上下文上限（本站不启用上下文压缩），请在长任务中严格执行以下交接流程：

1. **主动计数与预警**
   - 在连续开发与工具调用过程中，持续关注当前会话累计工具/助手轮次与上下文体积。
   - 正常阶段专注于端到端代码修改、命令验证与排查，无需提前打断任务。

2. **触发交接时机（满足任一条件即执行）**
   - 当前会话助手/工具轮次达到 **78~80 轮**。
   - 或自估当前上下文输入已接近 **180K~200K tokens**（长日志、大文件较多时提前触发）。

3. **交接动作（写入 `HANDOFF.md` 后停下）**
   - 立刻将当前进行中的最小改动收尾到可编译/可定位状态，不要在临近上限时开启新的大重构。
   - 在项目根目录创建或覆盖写入 `HANDOFF.md`，必须包含以下 5 节：
     1. **当前总目标与验收标准**（一句话说明最终要做成什么、怎么算通过）。
     2. **已完成改动清单**（精确列出改过的文件路径、关键函数/符号与改动要点）。
     3. **已运行验证与真实结果**（命令、通过项、当前仍存在的失败点与原样报错摘要）。
     4. **未完成事项与下一步第一条指令**（按顺序写明新会话接手后立刻要做的 1~3 步）。
     5. **关键约束与已排雷结论**（明确不能碰的边界、已经试过但行不通的方案）。
   - 写完 `HANDOFF.md` 后，在回复中明确提醒用户：

     > 当前会话已接近 80 轮安全交接点，我已把完整进度、文件清单与下一步指令写入 `HANDOFF.md`。请新开一个会话，首句直接发送：`阅读 HANDOFF.md 继续执行`，即可无缝续接。

4. **新会话接手规则**
   - 当用户要求阅读 `HANDOFF.md` 继续时，先完整读取 `HANDOFF.md` 与其中提到的关键文件，再从「下一步第一条指令」继续推进，不要重复做已完成的改动。
   - 全部任务验收完成后，可按需更新或清理 `HANDOFF.md`。
