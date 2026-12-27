# 任务交接

## 1. 当前总目标与验收标准

在仓库根目录的 `AGENTS.md` 中加入高通过率、多 Agent 避坑与 78~80 轮自动交接规则，并创建本交接文件。验收标准是规则完整可读、`HANDOFF.md` 的五个必需章节齐全，且文档静态检查通过。

## 2. 已完成改动清单

- `AGENTS.md`
  - 新增第 8 节“高通过率与多 Agent 避坑规则及 78~80 轮自动交接”。
  - 加入 6 条高通过率与多 Agent 规则。
  - 加入交接触发条件、`HANDOFF.md` 五节要求、交接提醒语和新会话接手规则。
- `HANDOFF.md`
  - 创建当前任务的交接记录，包含目标、改动、验证、后续步骤和约束。

## 3. 已运行验证与真实结果

- `python scripts/check_feature_docs.py`
  - 通过。结果为 `OK: 7 modules, 33 features, 192 primary source files, canonical links and ownership verified`。
- `git diff --check -- AGENTS.md`
  - 通过，未发现空白错误。
- 已创建提交 `8c928f8`，提交信息为 `docs: add Codex handoff rules to AGENTS`。
- 当前未运行编译、单元测试或浏览器测试，因为本次改动只涉及 Markdown 文档。
- 工作区仍有其他与本任务无关的已修改和未跟踪文件，未将它们加入本次提交。

## 4. 未完成事项与下一步第一条指令

当前请求的文档改动已完成。新会话接手后按以下顺序确认状态：

1. 执行 `git status --short`，确认不要处理本任务之外的工作区改动。
2. 执行 `git diff --check -- AGENTS.md HANDOFF.md`，确认两份文档没有空白错误。
3. 若用户继续提出仓库开发任务，先读取本文件和相关源码，再按 `AGENTS.md` 的执行顺序推进。

## 5. 关键约束与已排雷结论

- 只修改本任务要求的 `AGENTS.md` 和 `HANDOFF.md`，不要覆盖或暂存其他未提交文件。
- 不在提示词、命令输出、日志、测试或交接文件中写入真实密钥、令牌、私钥、个人敏感信息或保密代码。
- 本次只做文档变更，不把文档检查结果表述为应用运行或真实服务验证。
- `HANDOFF.md` 中的验证结果只记录已经实际运行的命令，不把未运行的编译、测试或部署写成通过。
