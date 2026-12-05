//! Fixed executable invocation, bounded capture and safe JSON interpretation.
use anyhow::{ensure, Context, Result};
use serde_json::Value;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    sync::Mutex,
};
static GATE: Mutex<()> = Mutex::const_new(());
async fn bounded<R: AsyncRead + Unpin>(reader: R, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    reader.take(limit + 1).read_to_end(&mut bytes).await?;
    ensure!(bytes.len() as u64 <= limit, "抖音 CLI 输出超过上限");
    Ok(bytes)
}
pub(super) async fn capture(runtime: &super::auth::Runtime, args: &[String]) -> Result<Vec<u8>> {
    let _guard = GATE.lock().await;
    let mut child = Command::new(&runtime.cli)
        .args(args)
        .current_dir(&runtime.auth_dir)
        .env("DOUYIN_OPEN_CLI_AUTH_DIR", &runtime.auth_dir)
        .env("DOUYIN_OPEN_CLI_CONFIG_DIR", &runtime.config_dir)
        .env("TMPDIR", runtime.auth_dir.join("tmp"))
        .env("TMP", runtime.auth_dir.join("tmp"))
        .env("TEMP", runtime.auth_dir.join("tmp"))
        .env("METRICS_LOG_LEVEL", "none")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .context("无法启动抖音官方 CLI，请检查可执行文件与运行环境")?;
    let stdout = child.stdout.take().context("CLI stdout 不可用")?;
    let stderr = child.stderr.take().context("CLI stderr 不可用")?;
    let work = async {
        let (out, _, status) =
            tokio::try_join!(bounded(stdout, 256_000), bounded(stderr, 16_000), async {
                child.wait().await.map_err(anyhow::Error::from)
            })?;
        // Recognize this fixed SDK error without forwarding private provider output.
        if !status.success() {
            check_device_error(&out)?;
        }
        // Never expose raw stderr or an error response (which may contain credentials).
        ensure!(
            status.success(),
            "抖音 CLI 执行失败，请检查账号授权、网络及官方服务状态"
        );
        Ok(out)
    };
    tokio::time::timeout(Duration::from_secs(100), work)
        .await
        .context("抖音 CLI 执行超时，请检查连接；未自动重试")?
}
fn check_device_error(bytes: &[u8]) -> Result<()> {
    if let Ok(value) = serde_json::from_slice::<Value>(bytes) {
        anyhow::ensure!(value["error"]["code"] != "AUTH_DEVICE_UNAVAILABLE", "抖音设备 SDK 不可用（AUTH_DEVICE_UNAVAILABLE），尚未进入扫码登录；请检查运行环境与设备注册网络");
    }
    Ok(())
}
pub(super) fn parse(bytes: &[u8]) -> Result<Value> {
    check_device_error(bytes)?;
    let envelope: Value = serde_json::from_slice(bytes).context("抖音 CLI 未返回有效 JSON")?;
    ensure!(
        envelope["ok"] == true,
        "抖音 CLI 返回失败，请检查管理页授权与官方接口权限"
    );
    let data = envelope
        .get("data")
        .context("抖音 CLI 回执缺少 data")?
        .clone();
    for object in [&data, &data["data"], &data["extra"]] {
        for field in ["error_code", "err_no", "status_code"] {
            if let Some(code) = object.get(field).filter(|c| !c.is_null()) {
                ensure!(
                    code == 0 || code == "0",
                    "抖音远端接口返回业务错误，请检查授权范围和作品可访问性"
                );
            }
        }
    }
    Ok(data)
}
pub(super) fn redact(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| {
                let k = key.to_ascii_lowercase();
                ![
                    "token",
                    "cookie",
                    "authorization",
                    "secret",
                    "private_key",
                    "password",
                    "credential",
                    "headers",
                    "raw_response",
                    "debug",
                    "qr_image_path",
                ]
                .iter()
                .any(|s| k.contains(s))
            });
            for v in map.values_mut() {
                redact(v);
            }
        }
        Value::Array(values) => {
            for v in values {
                redact(v)
            }
        }
        _ => {}
    }
}
