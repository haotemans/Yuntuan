//! QQ group/C2C media upload. Never expose a local file through a public HTTP server.
use super::{response_json, video::Video, OfficialQq};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::Path;
use tokio::io::AsyncReadExt;

use yuantuan_plugin_api::platform::qq::MAX_IMAGE_BYTES as MAX_IMAGE;
pub(super) struct Prepared {
    pub content: String,
    pub media: Option<Media>,
}

pub(super) enum Media {
    Image(String),
    Video(Video),
}

pub(super) async fn prepare(db: &Path, segments: &Value) -> Result<Prepared> {
    let mut content = String::new();
    let mut attachment = None;
    let parts = segments.as_array().context("回复消息格式无效")?;
    ensure!(parts.len() <= 16, "QQ 官方回复消息段过多");
    for part in parts {
        match part["type"].as_str() {
            Some("text") => content.push_str(
                part["data"]["text"]
                    .as_str()
                    .context("QQ 回复文本格式无效")?,
            ),
            Some(kind @ ("image" | "video")) => {
                ensure!(attachment.is_none(), "QQ 官方单条回复只支持一张图片或一个视频");
                let source = part["data"]["file"].as_str().context("QQ 媒体来源缺失")?;
                attachment = Some((kind, source));
            }
            _ => anyhow::bail!("QQ 官方回复不支持此消息段"),
        }
    }
    ensure!(content.chars().count() <= 4000, "QQ 官方回复正文超过4000字");
    ensure!(attachment.is_some() || !content.trim().is_empty(), "QQ 官方机器人回复正文为空");
    let media = match attachment {
        Some(("video", source)) => Some(Media::Video(Video::prepare(local_file(db, source).await?).await?)),
        Some((_, source)) => Some(Media::Image(prepare_image(db, source).await?)),
        None => None,
    };
    Ok(Prepared { content, media })
}

async fn local_file(db: &Path, source: &str) -> Result<tokio::fs::File> {
    let url = reqwest::Url::parse(source).context("QQ 媒体须为宿主文件")?;
    ensure!(url.scheme() == "file", "QQ 媒体不读取任意远端地址");
    let path = url.to_file_path().map_err(|_| anyhow::anyhow!("QQ 媒体文件路径无效"))?;
    let root = tokio::fs::canonicalize(db.parent().context("数据目录缺失")?).await?;
    let path = tokio::fs::canonicalize(path).await.context("QQ 媒体文件不存在")?;
    ensure!(path.starts_with(&root), "QQ 媒体必须位于云团数据目录内");
    ensure!(tokio::fs::metadata(&path).await?.is_file(), "QQ 媒体不是普通文件");
    Ok(tokio::fs::File::open(path).await?)
}

async fn prepare_image(db: &Path, source: &str) -> Result<String> {
    let bytes = if let Some(encoded) = source.strip_prefix("base64://") {
        ensure!(encoded.len() <= MAX_IMAGE.div_ceil(3) * 4, "QQ 图片超过8MiB");
        STANDARD.decode(encoded).context("QQ 图片编码无效")?
    } else {
        let mut bytes = vec![];
        local_file(db, source).await?.take(MAX_IMAGE as u64 + 1).read_to_end(&mut bytes).await?;
        bytes
    };
    ensure!(!bytes.is_empty() && bytes.len() <= MAX_IMAGE, "QQ 图片为空或超过8MiB");
    // Preserve original GIF bytes; do not silently flatten animated memes.
    ensure!(
        bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || bytes.starts_with(b"\xff\xd8\xff")
            || bytes.starts_with(b"GIF87a")
            || bytes.starts_with(b"GIF89a")
            || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")),
        "QQ 图片须为 PNG、JPEG、GIF 或 WebP"
    );
    Ok(STANDARD.encode(bytes))
}

impl OfficialQq {
    pub(super) async fn upload_media(
        &self,
        scope: &str,
        recipient: &str,
        token: &str,
        media: Media,
    ) -> Result<String> {
        let target = format!("/v2/{scope}/{recipient}");
        let body = match media {
            Media::Image(data) => json!({"file_type":1,"file_data":data,"srv_send_msg":false}),
            Media::Video(video) => video.upload_body(self, &target, token).await?,
        };
        let value = self.upload_post(&target, "files", token, body).await?;
        Ok(value["file_info"]
            .as_str()
            .filter(|v| !v.is_empty() && v.len() <= 32 * 1024)
            .context("QQ 媒体上传未返回有效 file_info，尚未发送消息")?
            .into())
    }

    pub(super) async fn upload_post(
        &self,
        target: &str,
        step: &str,
        token: &str,
        body: Value,
    ) -> Result<Value> {
        let response = self
            .request(
                reqwest::Method::POST,
                &format!("{target}/{step}"),
                token,
            )
            .timeout(std::time::Duration::from_secs(120))
            .json(&body)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("QQ 媒体上传失败，尚未发送消息"))?;
        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            self.0.token.lock().await.take();
        }
        response_json(response, &format!("上传 QQ 官方媒体 {step}")).await
    }
}
