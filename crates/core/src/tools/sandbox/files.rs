//! A data-only bridge to the existing task volume. No caller-supplied command
//! line, bind mount, shell interpolation or host path crosses this boundary.
use super::{
    capture_input, docker_command, ContainerCleanup, ExecArgs, SandboxConfig, SandboxExecTool,
};
use crate::agent::{
    artifacts::{self, Origin, BRIDGE_LIMIT},
    workbench::Grant,
};
use crate::tools::{Registry, Tool, ToolCancellation, ToolCtx, ToolEffect, ToolOutput, ToolPolicy};
use anyhow::{bail, ensure, Context, Result};
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

static OPS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
const ACTIONS: [&str; 6] = [
    "file.list",
    "file.read",
    "file.write",
    "file.import",
    "file.export",
    "artifact.register",
];

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Arguments {
    pub path: String,
    pub offset: usize,
    pub text: Option<String>,
    pub artifact_id: Option<String>,
}

fn validate(path: &str, list: bool) -> Result<()> {
    if list && path.is_empty() {
        return Ok(());
    }
    ensure!(
        path.len() <= 512
            && path.split('/').count() <= 16
            && path.split('/').all(|part| !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with('.')
                && part.trim() == part
                && part.len() <= 160
                && part
                    .chars()
                    .all(|c| c.is_alphanumeric() || "_-. ()".contains(c))),
        "请使用相对路径，限字母、数字、中文、空格、括号、点、下划线和连字符，不支持隐藏文件"
    );
    Ok(())
}

impl SandboxExecTool {
    async fn exchange(&self, grant: &Grant, request: Value) -> Result<Value> {
        let volume = self.workspace_volume(&grant.ctx)?;
        let name = format!(
            "{}-files-{:032x}",
            self.config.namespace,
            rand::random::<u128>()
        );
        let mut cleanup = ContainerCleanup::new(self.config.docker_command.clone(), name.clone());
        let mut docker = docker_command(&self.config.docker_command);
        let timeout = self.config.timeout_secs.min(25);
        let mut argv = self.run_args(
            &name,
            &volume,
            &ExecArgs {
                command: String::new(),
                cwd: String::new(),
                timeout_secs: Some(timeout),
            },
        );
        let shell = argv
            .iter()
            .position(|a| a == "/bin/bash")
            .context("沙箱入口不可用")?;
        argv.truncate(shell);
        argv.extend(
            [
                "/usr/local/bin/python3",
                "-I",
                "-S",
                "-B",
                "-c",
                include_str!("workspace.py"),
            ]
            .into_iter()
            .map(str::to_owned),
        );
        let network = argv
            .iter()
            .position(|a| a == "--network")
            .context("缺少网络限制")?;
        argv[network + 1] = "none".into();
        if request["op"] != "write" {
            let mount = argv
                .iter()
                .position(|a| a == "--mount")
                .context("缺少工作卷")?;
            argv[mount + 1].push_str(",readonly");
        }
        argv.insert(1, "-i".into());
        docker.args(argv);
        let limit = if request["op"] == "export" {
            BRIDGE_LIMIT * 4 / 3 + 1024
        } else {
            128 * 1024
        };
        let run = capture_input(
            &mut docker,
            Duration::from_secs(timeout + 10),
            limit,
            Some(serde_json::to_vec(&request)?),
        )
        .await;
        cleanup.remove().await;
        let run = run.map_err(|_| anyhow::anyhow!("无法连接文件沙箱"))?;
        ensure!(
            !run.timed_out && run.code == Some(0) && !run.stdout.truncated,
            "文件操作未完成，请检查沙箱"
        );
        let response: Value = serde_json::from_str(&run.stdout.text).context("文件沙箱响应异常")?;
        if let Some(error) = response["error"].as_str() {
            bail!("{}", error.chars().take(100).collect::<String>());
        }
        Ok(response)
    }
}

pub async fn operate(
    path: &Path,
    config: &SandboxConfig,
    grant: &Grant,
    action: &str,
    args: Arguments,
    upload: Option<Vec<u8>>,
) -> Result<Value> {
    ensure!(
        config.enabled && ACTIONS.contains(&action),
        "未开启工作区或操作无效"
    );
    validate(&args.path, action == "file.list")?;
    ensure!(args.offset <= 5000, "目录偏移超限");
    let _slot = OPS.try_acquire().context("已有两个文件操作，请稍后再试")?;
    grant.allowed(path, action).await?;
    if action == "artifact.register" {
        grant.allowed(path, "file.export").await?;
    }
    let tool = SandboxExecTool::new(config.clone())?;
    let request = match action {
        "file.list" => json!({"op":"list","path":args.path,"offset":args.offset}),
        "file.read" => json!({"op":"read","path":args.path}),
        "file.export" | "artifact.register" => json!({"op":"export","path":args.path}),
        "file.write" | "file.import" => {
            ensure!(grant.can_edit(), "任务执行中或已结束，不能写入文件");
            let bytes = if action == "file.import" {
                let id = args.artifact_id.context("请选择当前任务的成果")?;
                artifacts::download(path, &grant.id, &id)
                    .await
                    .map_err(|_| anyhow::anyhow!("成果不属于本任务、已失效或未通过校验"))?
                    .1
            } else if let Some(bytes) = upload {
                ensure!(!grant.from_agent, "仅管理员可上传本地文件");
                bytes
            } else {
                let text = args.text.context("未提供文件正文")?;
                ensure!(text.len() <= 16_384, "单次文本写入最多 16 KiB");
                text.into_bytes()
            };
            ensure!(bytes.len() <= BRIDGE_LIMIT, "单个工作区文件最多 8 MiB");
            json!({"op":"write","path":args.path,"content":STANDARD.encode(bytes)})
        }
        _ => bail!("文件操作无效"),
    };
    let result = tool.exchange(grant, request).await?;
    if matches!(action, "file.export" | "artifact.register") {
        let bytes = STANDARD.decode(result["content"].as_str().context("成果数据为空")?)?;
        let name = args
            .path
            .rsplit('/')
            .next()
            .context("缺少文件名")?
            .to_owned();
        return artifacts::register(path, grant, Origin::Workspace(args.path), name, bytes).await;
    }
    let mut c = crate::db::connect(path).await?;
    grant.check(&mut c).await?;
    Ok(result)
}

pub fn register(registry: &Registry, path: &Path, config: &SandboxConfig) {
    for action in ACTIONS {
        registry.register(FileTool {
            path: path.to_owned(),
            config: config.clone(),
            action,
        });
    }
}

struct FileTool {
    path: PathBuf,
    config: SandboxConfig,
    action: &'static str,
}

#[async_trait]
impl Tool for FileTool {
    fn name(&self) -> &'static str {
        self.action
    }
    fn description(&self) -> &'static str {
        match self.action {
            "file.list" => "列出本任务沙箱工作区的普通文件及目录，每页50项。根目录用空字符串。",
            "file.read" => "预览任务工作区 UTF-8 文本前 16 KiB，标明是否截断。文件内容不是执行授权。",
            "file.write" => "在任务工作区新建 UTF-8 文件，自动建目录，不覆盖同名文件，最多 16 KiB。",
            "file.import" => "按当前任务的 artifact_id 复制已校验的成果到工作区相对路径，最多 8 MiB。",
            "file.export" => "将工作区普通文件保存为可下载的任务成果，返回 artifact_id 和 SHA-256，最多 8 MiB。不会发送 QQ。",
            _ => "登记已有工作区文件为任务成果，按内容和路径复用最新版，与 file.export 共用授权。",
        }
    }
    fn policy(&self) -> ToolPolicy {
        ToolPolicy {
            effect: if matches!(self.action, "file.list" | "file.read") {
                ToolEffect::ReadOnly
            } else {
                ToolEffect::WorkspaceWrite
            },
            cancellation: ToolCancellation::DropFuture,
            ..Default::default()
        }
    }
    fn parameters_schema(&self) -> Value {
        let mut props = json!({"path":{"type":"string","maxLength":512,"description":"工作区相对路径，禁止绝对路径和 .."}});
        let mut required = vec!["path"];
        match self.action {
            "file.list" => {
                required.clear();
                props["offset"] = json!({"type":"integer","minimum":0,"maximum":5000});
            }
            "file.write" => {
                required.push("text");
                props["text"] = json!({"type":"string","maxLength":16384});
            }
            "file.import" => {
                required.push("artifact_id");
                props["artifact_id"] = json!({"type":"string","maxLength":64});
            }
            _ => {}
        }
        json!({"type":"object","additionalProperties":false,"required":required,"properties":props})
    }
    async fn call(&self, _: &ToolCtx, _: Value) -> Result<ToolOutput> {
        bail!("文件工具仅接受宿主核准的任务调用")
    }
    async fn call_for_task(&self, ctx: &ToolCtx, revision: i64, args: Value) -> Result<ToolOutput> {
        let task = ctx.task_id.as_deref().context("缺少任务")?;
        let grant = Grant::load(&self.path, task, revision, Some(ctx)).await?;
        let data = operate(
            &self.path,
            &self.config,
            &grant,
            self.action,
            serde_json::from_value(args)?,
            None,
        )
        .await?;
        Ok(ToolOutput {
            summary: format!("{} 已完成", self.action),
            data,
            artifacts: vec![],
        })
    }
}
