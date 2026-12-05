//! Administrator-only QR operations; not registered as tools or skills.
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::io::AsyncReadExt;

pub const VERSION: &str = "1.0.12";
#[derive(Clone)]
pub struct Runtime {
    pub(crate) cli: PathBuf,
    pub(crate) auth_dir: PathBuf,
    pub(crate) config_dir: PathBuf,
}
pub enum Login {
    Authorized,
    Pending {
        png: Vec<u8>,
        expires_in: u64,
        retry_after: u64,
    },
}
impl Runtime {
    pub async fn new(cli: &str, auth: &str) -> Result<Self> {
        ensure!(
            !cli.is_empty() && !auth.is_empty(),
            "请先配置抖音官方 CLI 与专用私有凭据目录"
        );
        ensure!(
            Path::new(cli).is_absolute() && Path::new(auth).is_absolute(),
            "抖音 CLI 和凭据目录必须是绝对路径"
        );
        ensure!(
            Path::new(auth).file_name().is_some(),
            "请使用专用私有子目录，不能使用文件系统根目录"
        );
        let cli = tokio::fs::canonicalize(cli)
            .await
            .context("抖音官方 CLI 不存在，请先安装官方1.0.12发行包")?;
        ensure!(
            cli.is_file()
                && matches!(
                    cli.file_name().and_then(|s| s.to_str()),
                    Some("douyin-open-cli" | "douyin-open-cli.exe")
                ),
            "仅支持官方 douyin-open-cli 可执行文件"
        );
        private_dir(Path::new(auth)).await?;
        let auth_dir = tokio::fs::canonicalize(auth).await?;
        let config_dir = auth_dir.join("config");
        private_dir(&config_dir).await?;
        private_dir(&auth_dir.join("tmp")).await?;
        #[cfg(target_os = "linux")]
        super::device::prepare(&auth_dir).await?;
        Ok(Self {
            cli,
            auth_dir,
            config_dir,
        })
    }
    pub async fn version(&self) -> Result<()> {
        let out = super::process::capture(self, &["--version".into()]).await?;
        ensure!(
            std::str::from_utf8(&out).ok().map(str::trim) == Some("douyin-open-cli version 1.0.12"),
            "当前适配器仅验证抖音官方 CLI 1.0.12，请安装对应发行包"
        );
        Ok(())
    }
    pub async fn run(&self, args: &[String]) -> Result<Value> {
        super::process::parse(&super::process::capture(self, args).await?)
    }
    pub async fn login(&self, complete: bool) -> Result<Login> {
        let data = self
            .run(&[
                "auth".into(),
                "login".into(),
                if complete { "--complete" } else { "--begin" }.into(),
            ])
            .await?;
        match data["status"].as_str() {
            Some("success") => {
                let state = self.run(&["auth".into(), "status".into()]).await?;
                ensure!(
                    state["logged_in"] == true,
                    "授权回执已返回，但本地凭据尚未就绪；请检查运行用户和持久化目录"
                );
                Ok(Login::Authorized)
            }
            Some("pending") => {
                let path = data["qr_image_path"]
                    .as_str()
                    .context("官方 CLI 未返回二维码图片")?;
                let png = self.qr_image(Path::new(path)).await?;
                let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
                let expires = data["expires_at"].as_u64().or_else(|| {
                    data["expires_at"]
                        .as_str()
                        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                        .map(|d| d.timestamp().max(0) as u64)
                });
                let expires_in = expires
                    .context("官方 CLI 未返回可识别的二维码到期时间")?
                    .saturating_sub(now)
                    .min(600);
                ensure!(expires_in > 0, "抖音二维码已过期，请重新获取");
                let retry_after = data["retry_after_seconds"]
                    .as_u64()
                    .unwrap_or(3)
                    .clamp(1, 60);
                Ok(Login::Pending {
                    png,
                    expires_in,
                    retry_after,
                })
            }
            _ => anyhow::bail!("抖音授权未完成，请检查官方 CLI 状态后重新发起"),
        }
    }
    async fn qr_image(&self, path: &Path) -> Result<Vec<u8>> {
        ensure!(path.is_absolute(), "二维码路径不是绝对路径");
        let path = tokio::fs::canonicalize(path)
            .await
            .context("官方二维码文件不存在")?;
        ensure!(
            path.starts_with(&self.auth_dir) && path.extension().is_some_and(|e| e == "png"),
            "二维码文件必须位于抖音专用凭据目录内"
        );
        let mut bytes = vec![];
        tokio::fs::File::open(path)
            .await?
            .take(512_001)
            .read_to_end(&mut bytes)
            .await?;
        ensure!(
            bytes.len() <= 512_000 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "官方二维码不是有效的有界 PNG 文件"
        );
        Ok(bytes)
    }
    pub fn config(&self) -> Value {
        json!({"cli_path":self.cli.to_string_lossy(),"auth_dir":self.auth_dir.to_string_lossy()})
    }
}
async fn private_dir(path: &Path) -> Result<()> {
    if tokio::fs::try_exists(path).await? {
        ensure!(
            !tokio::fs::symlink_metadata(path)
                .await?
                .file_type()
                .is_symlink(),
            "抖音私有目录不能是符号链接"
        );
    }
    tokio::fs::create_dir_all(path)
        .await
        .context("无法创建抖音私有目录")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).await?;
    }
    Ok(())
}
pub fn account_view(data: &Value) -> Value {
    let mut safe = json!({});
    for key in [
        "logged_in",
        "credential_status",
        "expires_at",
        "token_expired",
        "missing_scopes",
        "reauthorization_required",
        "required_scopes",
        "requested_scopes",
        "scope_verification",
        "reauthorization_reason",
    ] {
        if let Some(v) = data.get(key) {
            safe[key] = v.clone();
        }
    }
    safe
}
