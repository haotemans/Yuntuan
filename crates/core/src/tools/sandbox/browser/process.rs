//! Short-lived, mount-free Chromium process. No browser control socket is
//! published, even on the sandbox network. Only the broker owns network I/O.
use super::{network, SandboxConfig};
use crate::tools::sandbox::{capture, docker_command, ContainerCleanup};
use anyhow::{ensure, Context, Result};
use futures_util::{stream::FuturesUnordered, StreamExt};
use serde_json::{json, Value};
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout},
};

const IMAGE: &str = "yuantuan-task-browser:v1";
const FRAME: usize = 13 * 1024 * 1024;
const TOTAL: usize = 24 * 1024 * 1024;

pub(super) async fn ready(cfg: &SandboxConfig) -> Result<()> {
    ensure!(cfg.enabled, "未开启沙箱");
    cfg.validate()?;
    let mut cmd = docker_command(&cfg.docker_command);
    cmd.args([
        "image",
        "inspect",
        "--format",
        r#"{{index .Config.Labels "org.yuantuan.browser.protocol"}}"#,
        IMAGE,
    ]);
    let probe = capture(&mut cmd, Duration::from_secs(5), 512).await?;
    ensure!(
        probe.code == Some(0) && probe.stdout.text.trim() == "1",
        "未安装兼容的任务浏览器镜像"
    );
    Ok(())
}

pub(super) struct Process {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    cleanup: ContainerCleanup,
}

impl Process {
    pub(super) fn start(cfg: &SandboxConfig) -> Result<Self> {
        let name = format!("{}-browser-{:032x}", cfg.namespace, rand::random::<u128>());
        let mut cmd = docker_command(&cfg.docker_command);
        cmd.args([
            "run",
            "--rm",
            "-i",
            "--init",
            "--pull=never",
            "--name",
            &name,
            "--network=none",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges:true",
            "--read-only",
            "--user=1000:1000",
            "--tmpfs=/tmp:rw,nosuid,nodev,size=192m,mode=1777",
            "--shm-size=96m",
            "--memory=512m",
            "--pids-limit=128",
            "--cpus=1",
            "--log-driver=none",
            "--entrypoint=/usr/bin/timeout",
            IMAGE,
            "--kill-after=2s",
            "600s",
            "/usr/local/bin/node",
            "/opt/worker/worker.cjs",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        let mut child = cmd.spawn()?;
        Ok(Self {
            cleanup: ContainerCleanup::new(cfg.docker_command.clone(), name),
            input: child.stdin.take().context("browser stdin")?,
            output: BufReader::new(child.stdout.take().context("browser stdout")?),
            child,
        })
    }

    pub(super) fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub(super) async fn stop(&mut self) {
        let _ = self.input.shutdown().await;
        self.cleanup.remove().await;
    }

    async fn send(&mut self, value: &Value) -> Result<()> {
        let mut line = serde_json::to_vec(value)?;
        ensure!(line.len() < FRAME, "browser command too large");
        line.push(b'\n');
        self.input.write_all(&line).await?;
        self.input.flush().await?;
        Ok(())
    }

    pub(super) async fn exchange(
        &mut self,
        command: Value,
        human: bool,
        locked: Option<String>,
        mut post: Option<String>,
    ) -> Result<Value> {
        self.send(&command).await?;
        drop(command);
        let mut requests = FuturesUnordered::new();
        let mut frames = 0;
        let mut bytes = 0;
        let mut line = Vec::new();
        loop {
            // read_until retains partial bytes across select! cancellation.
            let mut reader = (&mut self.output).take((FRAME - line.len()) as u64);
            tokio::select! {
                read = reader.read_until(b'\n',&mut line), if requests.len()<4 => {
                    ensure!(read? > 0 && line.last()==Some(&b'\n'),"invalid browser frame");
                    let mut v: Value = serde_json::from_slice(&line)?;
                    line.clear();
                    if v.get("error").is_some() {
                        return Ok(json!({"unavailable":true}));
                    }
                    if v["result"].is_object() {
                        return Ok(v["result"].take());
                    }
                    frames+=1;
                    ensure!(frames<=80,"browser request limit");
                    let req:network::Request=serde_json::from_value(v["fetch"].take())?;
                    let seq = req.seq;
                    let permitted = locked.as_deref().is_none_or(|site|
                        network::target(&req.url).is_ok_and(|u|u.origin().ascii_serialization()==site));
                    if !permitted || bytes>=TOTAL || frames>64 {
                        self.send(&json!({"seq":seq,"blocked":true})).await?;
                        continue;
                    }
                    // One explicit human action can authorize at most one POST.
                    let consent = if req.method=="POST" && human { post.take() } else { None };
                    requests.push(async move {
                        (seq,network::fetch(req,human,consent).await)
                    });
                }
                Some((seq, reply)) = requests.next(), if !requests.is_empty() => {
                    match reply {
                        Ok((value,len)) if bytes + len <= TOTAL => {
                            bytes += len;
                            self.send(&value).await?;
                        }
                        _ => self.send(&json!({"seq":seq,"blocked":true})).await?,
                    }
                }
            }
        }
    }
}
