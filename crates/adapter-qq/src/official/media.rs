//! QQ group/C2C image upload. Never expose a local file through a public HTTP server.
use super::{response_json, OfficialQq};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::Path;
use tokio::io::AsyncReadExt;

const MAX_IMAGE: usize = 8 * 1024 * 1024;
pub(super) struct Prepared {
    pub content: String,
    pub image: Option<String>,
}

pub(super) async fn prepare(db: &Path, segments: &Value) -> Result<Prepared> {
    let mut content = String::new();
    let mut image = None;
    let parts = segments.as_array().context("回复消息格式无效")?;
    ensure!(parts.len() <= 16, "QQ 官方回复消息段过多");
    for part in parts {
        match part["type"].as_str() {
            Some("text") => content.push_str(
                part["data"]["text"]
                    .as_str()
                    .context("QQ 回复文本格式无效")?,
            ),
            Some("image") => {
                ensure!(image.is_none(), "QQ 官方单条回复只支持一张图片，请分开发送");
                image = Some(
                    part["data"]["file"]
                        .as_str()
                        .context("QQ 图片来源缺失")?
                        .to_owned(),
                );
            }
            _ => anyhow::bail!("QQ 官方回复目前支持文字、图片和表情；不支持此消息段"),
        }
    }
    ensure!(content.chars().count() <= 4000, "QQ 官方回复正文超过4000字");
    ensure!(
        image.is_some() || !content.trim().is_empty(),
        "QQ 官方机器人回复正文为空"
    );
    let image = if let Some(source) = image {
        let bytes = if let Some(encoded) = source.strip_prefix("base64://") {
            ensure!(
                encoded.len() <= MAX_IMAGE.div_ceil(3) * 4,
                "QQ 图片超过8MiB"
            );
            STANDARD.decode(encoded).context("QQ 图片编码无效")?
        } else {
            let url = reqwest::Url::parse(&source).context("QQ 图片须为宿主图片文件或 base64")?;
            ensure!(
                url.scheme() == "file",
                "QQ 图片须为宿主图片文件或 base64，不读取任意远端地址"
            );
            let file = url
                .to_file_path()
                .map_err(|_| anyhow::anyhow!("QQ 图片文件路径无效"))?;
            let root = tokio::fs::canonicalize(db.parent().context("图片数据目录缺失")?).await?;
            let file = tokio::fs::canonicalize(file)
                .await
                .context("QQ 图片文件不存在")?;
            ensure!(file.starts_with(&root), "QQ 图片必须位于云团数据目录内");
            let opened = tokio::fs::File::open(file).await?;
            ensure!(opened.metadata().await?.is_file(), "QQ 图片不是普通文件");
            let mut bytes = vec![];
            opened
                .take(MAX_IMAGE as u64 + 1)
                .read_to_end(&mut bytes)
                .await?;
            bytes
        };
        ensure!(
            !bytes.is_empty() && bytes.len() <= MAX_IMAGE,
            "QQ 图片为空或超过8MiB"
        );
        // Preserve original GIF bytes; do not silently flatten animated memes.
        ensure!(
            bytes.starts_with(b"\x89PNG\r\n\x1a\n")
                || bytes.starts_with(b"\xff\xd8\xff")
                || bytes.starts_with(b"GIF87a")
                || bytes.starts_with(b"GIF89a")
                || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")),
            "QQ 图片须为 PNG、JPEG、GIF 或 WebP"
        );
        Some(STANDARD.encode(bytes))
    } else {
        None
    };
    Ok(Prepared { content, image })
}

impl OfficialQq {
    pub(super) async fn upload_image(
        &self,
        scope: &str,
        recipient: &str,
        token: &str,
        data: String,
    ) -> Result<String> {
        let response = self
            .request(
                reqwest::Method::POST,
                &format!("/v2/{scope}/{recipient}/files"),
                token,
            )
            .json(&json!({"file_type":1,"file_data":data,"srv_send_msg":false}))
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("QQ 图片上传失败，尚未发送消息"))?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            self.0.token.lock().await.take();
        }
        let value = response_json(response, "上传 QQ 官方图片").await?;
        Ok(value["file_info"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() <= 32 * 1024)
            .context("QQ 图片上传未返回有效 file_info，尚未发送消息")?
            .into())
    }
}
