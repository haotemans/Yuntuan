//! yuantuan-adapter-webchat：Web 聊天渠道（与 OneBot / QQ 官方并列的第三个渠道）。
//! 面板登录用户直接与云团对话：会话、人物标识、记忆与关系空间都是 web_chat 原生，
//! 不借用任何 QQ 标识。core 只看到 `web-chat_private_<session>` 这种带前缀的 chat_id。

use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Value};
use sqlx::Row;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::io::AsyncReadExt;
use yuantuan_core::{
    db::{self, params, SqliteExt},
    event::{Event, EventBus, MessageReceivedPayload},
    memory::spaces,
    platform::PlatformStatus,
    reply_engine::{SendFn, SendOperation, SendRequest},
};

/// 本渠道标识（由本适配器登记到核心渠道注册表）。
pub const WEB_CHAT_ID: &str = "web_chat";
/// 本渠道会话/人物标识前缀。
pub const WEB_CHAT_PREFIX: &str = "web-chat_";
/// 会话 chat_id 前缀：`web-chat_private_<session>`。
pub const WEB_CHAT_CHAT_PREFIX: &str = "web-chat_private_";

pub fn web_chat_chat_id(session: &str) -> String {
    format!("{WEB_CHAT_CHAT_PREFIX}{session}")
}

pub fn web_chat_session(chat_id: &str) -> Option<&str> {
    chat_id
        .strip_prefix(WEB_CHAT_CHAT_PREFIX)
        .filter(|session| valid_session_id(session))
}

/// 会话标识：小写十六进制或短横线，1..=32 字节。
pub fn valid_session_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 32
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// 单条用户输入上限（字符）。
pub const MAX_TEXT_CHARS: usize = 4000;
/// 单个媒体附件上限（字节）。
pub const MAX_MEDIA_BYTES: usize = 16 * 1024 * 1024;
/// 媒体附件保留时长（秒）：新建会话时清理过期文件。
pub const MEDIA_RETENTION_SECS: i64 = 30 * 24 * 3600;
/// 合成平台消息编号基数：远离 OneBot 的 message_id 取值范围，避免与 R4 判定冲突。
const PLATFORM_MESSAGE_ID_BASE: i64 = 1_000_000_000_000;
/// 面板操作者在本渠道的人物标识（与 QQ 标识无关）。
pub const OPERATOR_PID: &str = "web-chat_user_admin";
pub const OPERATOR_NAME: &str = "管理员";
const CHAT_TYPE: &str = "private";

#[derive(Clone)]
pub struct WebChat(Arc<Inner>);

struct Inner {
    db_path: PathBuf,
    bus: EventBus,
    status: RwLock<PlatformStatus>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Only decoded and bounded pixels reach disk. Never accept a client URL,
/// filename, or local path as an incoming attachment.
pub struct UploadedImage {
    png: Vec<u8>,
    source_len: usize,
}

impl UploadedImage {
    pub fn source_len(&self) -> usize {
        self.source_len
    }

    pub async fn parse(encoded: String) -> Result<Self> {
        const LIMIT: usize = 8 * 1024 * 1024;
        static DECODERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
        ensure!(encoded.len() <= LIMIT.div_ceil(3) * 4, "图片超过 8 MiB");
        let permit = DECODERS.try_acquire().context("图片处理繁忙，请稍后再试")?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let bytes = BASE64.decode(encoded).context("图片编码无效")?;
            sniff_mime("image", &bytes)?;
            let source_len = bytes.len();
            yuantuan_core::llm::LlmGateway::encode_upload_pixels(bytes)
                .map(|png| Self { png, source_len })
                .map_err(|_| anyhow::anyhow!("无法读取图片，请检查格式、尺寸和大小"))
        }).await?
    }
}

fn normalize_text(text: &str) -> Result<String> {
    let trimmed = text.trim();
    ensure!(!trimmed.is_empty(), "消息内容不能为空");
    ensure!(
        trimmed.chars().count() <= MAX_TEXT_CHARS,
        "消息内容超过 {MAX_TEXT_CHARS} 字"
    );
    Ok(trimmed.to_owned())
}

fn normalize_title(title: Option<&str>) -> Result<String> {
    let title = title.unwrap_or_default().trim();
    ensure!(title.chars().count() <= 60, "会话标题超过 60 字");
    Ok(title.to_owned())
}

fn media_dir(db_path: &Path) -> PathBuf {
    db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("chat-media")
}

/// 只接受宿主数据目录内的普通文件或内联 base64，不读取任意远端地址。
async fn read_source(db_path: &Path, source: &str) -> Result<Vec<u8>> {
    if let Some(encoded) = source.strip_prefix("base64://") {
        ensure!(
            encoded.len() <= MAX_MEDIA_BYTES.div_ceil(3) * 4,
            "媒体超过 16MiB"
        );
        return BASE64.decode(encoded).context("媒体编码无效");
    }
    let url = url::Url::parse(source).context("媒体须为宿主文件或 base64")?;
    ensure!(
        url.scheme() == "file",
        "媒体须为宿主文件或 base64，不读取任意远端地址"
    );
    let file = url
        .to_file_path()
        .map_err(|_| anyhow::anyhow!("媒体文件路径无效"))?;
    let root = tokio::fs::canonicalize(db_path.parent().context("媒体数据目录缺失")?).await?;
    let file = tokio::fs::canonicalize(file)
        .await
        .context("媒体文件不存在")?;
    ensure!(file.starts_with(&root), "媒体必须位于云团数据目录内");
    let opened = tokio::fs::File::open(file).await?;
    ensure!(opened.metadata().await?.is_file(), "媒体不是普通文件");
    let mut bytes = Vec::new();
    opened
        .take(MAX_MEDIA_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .await?;
    Ok(bytes)
}

fn sniff_mime(kind: &str, bytes: &[u8]) -> Result<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Ok("image/png");
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Ok("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Ok("image/gif");
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return Ok("image/webp");
    }
    if kind == "video" {
        if bytes.get(4..8) == Some(b"ftyp") {
            return Ok("video/mp4");
        }
        if bytes.starts_with(b"\x1A\x45\xDF\xA3") {
            return Ok("video/webm");
        }
        bail!("视频须为 MP4 或 WebM");
    }
    bail!("图片须为 PNG、JPEG、GIF 或 WebP");
}

const WEB_CHANNEL: yuantuan_core::platform::ChannelSpec = yuantuan_core::platform::ChannelSpec {
    id: WEB_CHAT_ID,
    prefix: WEB_CHAT_PREFIX,
    capabilities: &[
        yuantuan_core::platform::Capability::Image,
        yuantuan_core::platform::Capability::Video,
        yuantuan_core::platform::Capability::LocalTranscript,
    ],
};

impl yuantuan_core::platform::ChannelPlugin for WebChat {
    fn spec(&self) -> yuantuan_core::platform::ChannelSpec { WEB_CHANNEL }
    fn sender(&self) -> Option<SendFn> { Some(self.send_fn()) }
    fn status(&self) -> PlatformStatus { WebChat::status(self) }
}

impl WebChat {
    pub fn new(db_path: PathBuf, bus: EventBus) -> Self {
        // 渠道归属由适配器登记，核心层不再内置任何渠道前缀。
        yuantuan_core::platform::register_channel(WEB_CHANNEL);
        Self(Arc::new(Inner {
            db_path,
            bus,
            status: RwLock::new(PlatformStatus {
                id: WEB_CHAT_ID,
                state: "online",
                account: Some("panel".into()),
                detail: None,
            }),
        }))
    }

    pub fn status(&self) -> PlatformStatus {
        self.0.status.read().unwrap().clone()
    }

    pub fn db_path(&self) -> &Path {
        &self.0.db_path
    }

    /// 新建会话：仅登记标题与时间，首条消息到达时才注册记忆空间路由。
    pub async fn create_session(&self, title: Option<&str>) -> Result<Value> {
        let title = normalize_title(title)?;
        // 会话创建频率低，顺带清理过期媒体附件。
        if let Err(error) = self.prune_media().await {
            tracing::warn!(%error, "聊天媒体清理失败");
        }
        let session: String = format!("{:016x}", rand::random::<u64>());
        let chat_id = web_chat_chat_id(&session);
        let ts = now_secs();
        let mut conn = db::connect(&self.0.db_path).await?;
        conn.execute(
            "INSERT INTO web_chat_sessions(chat_id,title,created_at,updated_at) VALUES(?1,?2,?3,?3)",
            params![chat_id, title, ts],
        )
        .await?;
        Ok(json!({"chat_id":chat_id,"title":title,"created_at":ts,"updated_at":ts}))
    }

    /// 会话是否已登记（用于 HTTP 层区分 404 与 500）。
    pub async fn session_exists(&self, chat_id: &str) -> Result<bool> {
        if web_chat_session(chat_id).is_none() {
            return Ok(false);
        }
        let mut conn = db::connect(&self.0.db_path).await?;
        Ok(sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM web_chat_sessions WHERE chat_id=?1)",
        )
        .bind(chat_id)
        .fetch_one(&mut *conn)
        .await?)
    }

    pub async fn sessions(&self) -> Result<Vec<Value>> {
        let mut conn = db::connect(&self.0.db_path).await?;
        let rows = sqlx::query(
            "SELECT s.chat_id,s.title,s.created_at,s.updated_at,
                (SELECT COUNT(*) FROM messages m WHERE m.chat_id=s.chat_id) AS message_count,
                (SELECT MAX(m.ts) FROM messages m WHERE m.chat_id=s.chat_id) AS last_ts,
                (SELECT substr(COALESCE(m.text,''),1,80) FROM messages m WHERE m.chat_id=s.chat_id ORDER BY m.msg_id DESC LIMIT 1) AS preview
             FROM web_chat_sessions s
             ORDER BY COALESCE((SELECT MAX(m.ts) FROM messages m WHERE m.chat_id=s.chat_id),s.updated_at) DESC,s.created_at DESC,s.chat_id DESC
             LIMIT 100",
        )
        .fetch_all(&mut *conn)
        .await?;
        rows.into_iter()
            .map(|row| {
                Ok(json!({
                    "chat_id": row.try_get::<String, _>("chat_id")?,
                    "title": row.try_get::<String, _>("title")?,
                    "created_at": row.try_get::<i64, _>("created_at")?,
                    "updated_at": row.try_get::<i64, _>("updated_at")?,
                    "message_count": row.try_get::<i64, _>("message_count")?,
                    "last_ts": row.try_get::<Option<i64>, _>("last_ts")?,
                    "preview": row.try_get::<Option<String>, _>("preview")?.unwrap_or_default(),
                }))
            })
            .collect()
    }

    /// 增量读取会话消息（`after_id` 之后），机器人回复由回复引擎落库为 sender_pid='self'。
    pub async fn messages(&self, chat_id: &str, after_id: i64, limit: i64) -> Result<Vec<Value>> {
        ensure!(web_chat_session(chat_id).is_some(), "会话标识无效");
        let limit = limit.clamp(1, 200);
        let mut conn = db::connect(&self.0.db_path).await?;
        let rows = sqlx::query(
            "SELECT m.msg_id,m.sender_pid,COALESCE(NULLIF(m.nickname,''),'云团') AS nickname,
                COALESCE(m.text,'') AS text,m.ts,m.has_image,m.decision_state,m.reply_anchor_id,
                (SELECT COALESCE(json_group_array(mi.url),'[]') FROM message_images mi WHERE mi.msg_id=m.msg_id AND mi.url<>'') AS images,
                (SELECT json_group_array(json_object('url','/api/chat/media/'||ordered.id,'mime',ordered.mime))
                 FROM (SELECT wm.id,wm.mime FROM web_chat_media wm
                       WHERE wm.chat_id=m.chat_id AND wm.platform_message_id=m.external_msg_id
                       ORDER BY wm.image_index,wm.id) AS ordered) AS media
             FROM messages m WHERE m.chat_id=?1 AND m.msg_id>?2 ORDER BY m.msg_id LIMIT ?3",
        )
        .bind(chat_id)
        .bind(after_id.max(0))
        .bind(limit)
        .fetch_all(&mut *conn)
        .await?;
        rows.into_iter()
            .map(|row| {
                let sender_pid: String = row.try_get("sender_pid")?;
                let images: String = row.try_get("images")?;
                let media: String = row.try_get("media")?;
                let mut urls: Vec<Value> = serde_json::from_str::<Value>(&images)
                    .ok()
                    .and_then(|v| v.as_array().cloned())
                    .unwrap_or_default();
                let media: Vec<Value> = serde_json::from_str(&media).unwrap_or_default();
                urls.extend(media.iter().filter(|m|m["mime"].as_str().is_some_and(|mime|mime.starts_with("image/"))).map(|m|m["url"].clone()));
                Ok(json!({
                    "msg_id": row.try_get::<i64, _>("msg_id")?,
                    "sender": if sender_pid == "self" { "bot" } else { "user" },
                    "sender_pid": sender_pid,
                    "nickname": row.try_get::<String, _>("nickname")?,
                    "text": row.try_get::<String, _>("text")?,
                    "ts": row.try_get::<i64, _>("ts")?,
                    "has_image": row.try_get::<i64, _>("has_image")? != 0,
                    "images": urls,
                    "media": media,
                    "state": row.try_get::<String, _>("decision_state")?,
                    "reply_anchor_id": row.try_get::<Option<i64>, _>("reply_anchor_id")?,
                }))
            })
            .collect()
    }

    /// 用户发言：登记原生记忆空间路由 → 落 messages → 发布 MessageReceived。
    pub async fn send_user_message(&self, chat_id: &str, text: &str) -> Result<i64> {
        self.send_user_input(chat_id, text, None).await
    }

    pub async fn send_user_input(
        &self,
        chat_id: &str,
        text: &str,
        image: Option<UploadedImage>,
    ) -> Result<i64> {
        self.send_user_images(chat_id, text, image.into_iter().collect())
            .await
    }

    pub async fn send_user_images(
        &self,
        chat_id: &str,
        text: &str,
        images: Vec<UploadedImage>,
    ) -> Result<i64> {
        ensure!(web_chat_session(chat_id).is_some(), "会话标识无效");
        ensure!(
            web_chat_session(chat_id).is_some(),
            "会话标识无效"
        );
        let has_image = !images.is_empty();
        let text = if has_image && text.trim().is_empty() {
            String::new()
        } else {
            normalize_text(text)?
        };
        let ts = now_secs();
        let mut conn = db::connect(&self.0.db_path).await?;
        let mut tx = conn.begin_immediate().await.context("开启聊天事务失败")?;
        let known: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM web_chat_sessions WHERE chat_id=?1)",
        )
        .bind(chat_id)
        .fetch_one(&mut *tx)
        .await?;
        ensure!(known, "会话不存在");
        spaces::register_source(&mut tx, WEB_CHAT_ID, chat_id, CHAT_TYPE, OPERATOR_PID).await?;
        tx.execute(
            "INSERT INTO persons(person_id,display_name,first_seen,last_seen) VALUES(?1,?2,?3,?3)
             ON CONFLICT(person_id) DO UPDATE SET last_seen=excluded.last_seen",
            params![OPERATOR_PID, OPERATOR_NAME, ts],
        )
        .await?;
        tx.execute(
            "INSERT OR IGNORE INTO identities(person_id,platform,platform_uid) VALUES(?1,?2,'admin')",
            params![OPERATOR_PID, WEB_CHAT_ID],
        )
        .await?;
        let mut stored = Vec::new();
        let result: Result<i64> = async {
        let platform_id = if has_image {
            for image in images {
                stored.push(self.write_media("image", &image.png).await?);
            }
            Some(Self::record_media(&mut tx, chat_id, &stored, ts, true).await?)
        } else {
            None
        };
        let msg_id: i64 = sqlx::query_scalar(
            "INSERT INTO messages(chat_id,chat_type,sender_pid,nickname,text,mentions,at_me,has_image,ts,external_msg_id)
             VALUES(?1,?2,?3,?4,?5,'[]',0,?6,?7,?8) RETURNING msg_id",
        )
        .bind(chat_id)
        .bind(CHAT_TYPE)
        .bind(OPERATOR_PID)
        .bind(OPERATOR_NAME)
        .bind(&text)
        .bind(has_image)
        .bind(ts)
        .bind(platform_id)
        .fetch_one(&mut *tx)
        .await?;
        for index in 0..stored.len() {
            tx.execute("INSERT INTO message_images(msg_id,image_index,url) VALUES(?1,?2,'')",params![msg_id,index as i64]).await?;
        }
        let title = if text.is_empty() { "图片" } else { text.as_str() };
        tx.execute(
            "UPDATE web_chat_sessions SET title=CASE WHEN title='' THEN substr(?3,1,40) ELSE title END,updated_at=?2 WHERE chat_id=?1",
            params![chat_id, ts, title],
        )
        .await?;
        tx.commit().await.context("提交聊天事务失败")?;
        Ok(msg_id)
        }.await;
        let msg_id = match result {
            Ok(id) => id,
            Err(e) => {
                for (path, _, _) in stored {
                    let _ = tokio::fs::remove_file(path).await;
                }
                return Err(e);
            }
        };
        self.0
            .bus
            .publish(Event::MessageReceived(MessageReceivedPayload {
                msg_id,
                chat_id: chat_id.to_owned(),
                chat_type: CHAT_TYPE.into(),
                sender_pid: OPERATOR_PID.into(),
                text,
                at_me: false,
                has_image,
                reply_to: None,
                sender_bot: false,
                image_urls: Vec::new(),
                ts,
            }));
        Ok(msg_id)
    }

    /// 回复引擎的发送出口：只接受本渠道的回复来源，正文由回复引擎落库。
    pub async fn send(&self, req: SendRequest) -> Result<Value> {
        let route = req.platform_reply.context("缺少 Web 聊天回复来源")?;
        ensure!(route.platform == WEB_CHAT_ID, "Web 聊天回复通道不匹配");
        ensure!(
            req.operation == SendOperation::Message,
            "Web 聊天仅支持普通消息"
        );
        ensure!(web_chat_session(&route.chat_id).is_some(), "会话标识无效");
        let mut text = String::new();
        let mut sources: Vec<(&'static str, String)> = Vec::new();
        for segment in req.segments.as_array().into_iter().flatten() {
            match segment["type"].as_str() {
                Some("text") => text.push_str(segment["data"]["text"].as_str().unwrap_or_default()),
                Some("at") => {}
                Some("image") => sources.push((
                    "image",
                    segment["data"]["file"]
                        .as_str()
                        .context("图片来源缺失")?
                        .to_owned(),
                )),
                Some("video") => sources.push((
                    "video",
                    segment["data"]["file"]
                        .as_str()
                        .context("视频来源缺失")?
                        .to_owned(),
                )),
                _ => {}
            }
        }
        if text.trim().is_empty() && sources.is_empty() {
            bail!("回复内容为空");
        }
        let mut receipt = json!({
            "platform": WEB_CHAT_ID,
            "chat_id": route.chat_id,
            "delivered": true,
            "media": sources.len(),
        });
        if !sources.is_empty() {
            // 媒体送达面板即视为已送达：返回合成消息编号，回复引擎据此落库并确认。
            let id = self.store_media(&route.chat_id, &sources).await?;
            receipt["message_id"] = json!(id);
            receipt["platform_message_id"] = json!(id.to_string());
        }
        Ok(receipt)
    }

    async fn write_media(&self, kind: &str, bytes: &[u8]) -> Result<(PathBuf, &'static str, i64)> {
        ensure!(!bytes.is_empty() && bytes.len() <= MAX_MEDIA_BYTES, "媒体为空或超过 16MiB");
        let mime = sniff_mime(kind, bytes)?;
        let dir = media_dir(&self.0.db_path);
        tokio::fs::create_dir_all(&dir).await?;
        let path = dir.join(format!("{:016x}.bin", rand::random::<u64>()));
        use tokio::io::AsyncWriteExt;
        let mut file = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await?;
        if let Err(err) = async {
            file.write_all(bytes).await?;
            file.flush().await
        }
        .await
        {
            drop(file);
            let _ = tokio::fs::remove_file(&path).await;
            return Err(err.into());
        }
        Ok((path, mime, bytes.len() as i64))
    }

    async fn store_media(&self, chat_id: &str, sources: &[(&'static str, String)]) -> Result<i64> {
        let mut stored = Vec::new();
        for (kind, source) in sources {
            let bytes = read_source(&self.0.db_path, source).await?;
            stored.push(self.write_media(kind, &bytes).await?);
        }
        let mut conn = db::connect(&self.0.db_path).await?;
        let mut tx = conn.begin_immediate().await?;
        let id = Self::record_media(&mut tx, chat_id, &stored, now_secs(), false).await?;
        tx.commit().await?;
        Ok(id)
    }

    async fn record_media(
        tx: &mut sqlx::SqliteConnection,
        chat_id: &str,
        stored: &[(PathBuf, &'static str, i64)],
        ts: i64,
        upload: bool,
    ) -> Result<i64> {
        ensure!(!stored.is_empty(), "缺少媒体");
        let mut ids = Vec::new();
        for (path, mime, bytes) in stored {
            tx.execute(
                "INSERT INTO web_chat_media(chat_id,platform_message_id,path,mime,bytes,created_at) VALUES(?1,0,?2,?3,?4,?5)",
                params![chat_id, path.to_string_lossy().to_string(), mime, bytes, ts],
            )
            .await?;
            ids.push(tx.last_insert_rowid().await?);
        }
        let platform_message_id = -(PLATFORM_MESSAGE_ID_BASE + ids[0]);
        for (index, id) in ids.iter().enumerate() {
            tx.execute(
                "UPDATE web_chat_media SET platform_message_id=?2,image_index=?3 WHERE id=?1",
                params![id, platform_message_id, upload.then_some(index as i64)],
            )
            .await?;
        }
        Ok(platform_message_id)
    }

    /// 读取已保存的媒体附件（路径必须位于聊天媒体目录内）。
    pub async fn media(&self, id: i64) -> Result<Option<(PathBuf, String)>> {
        let mut conn = db::connect(&self.0.db_path).await?;
        let row: Option<(String, String)> =
            sqlx::query_as("SELECT path,mime FROM web_chat_media WHERE id=?1")
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;
        let Some((path, mime)) = row else {
            return Ok(None);
        };
        let dir = tokio::fs::canonicalize(media_dir(&self.0.db_path)).await?;
        let file = tokio::fs::canonicalize(&path)
            .await
            .context("媒体文件不存在")?;
        ensure!(file.starts_with(&dir), "媒体必须位于聊天媒体目录内");
        Ok(Some((file, mime)))
    }

    async fn prune_media(&self) -> Result<()> {
        let cutoff = now_secs() - MEDIA_RETENTION_SECS;
        let mut conn = db::connect(&self.0.db_path).await?;
        let paths: Vec<String> = sqlx::query_scalar("SELECT path FROM web_chat_media WHERE created_at<?1")
            .bind(cutoff)
            .fetch_all(&mut *conn)
            .await?;
        conn.execute(
            "DELETE FROM web_chat_media WHERE created_at<?1",
            params![cutoff],
        )
        .await?;
        for path in paths {
            let _ = tokio::fs::remove_file(path).await;
        }
        Ok(())
    }

    pub fn send_fn(&self) -> SendFn {
        let chat = self.clone();
        Arc::new(move |request| {
            let chat = chat.clone();
            Box::pin(async move { chat.send(request).await })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use yuantuan_core::reply_engine::{ChatType, PlatformReply};

    async fn fixture() -> (WebChat, EventBus, std::path::PathBuf) {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "yt-webchat-{}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("yuantuan.db");
        let mut conn = db::connect(&path).await.unwrap();
        db::migrate(&mut conn).await.unwrap();
        drop(conn);
        let bus = EventBus::default();
        (WebChat::new(path, bus.clone()), bus, root)
    }

    #[tokio::test]
    async fn user_message_registers_native_space_and_publishes_event() {
        let (chat, bus, root) = fixture().await;
        let mut rx = bus.subscribe();
        let session = chat.create_session(None).await.unwrap();
        let chat_id = session["chat_id"].as_str().unwrap().to_owned();
        assert!(web_chat_session(&chat_id).is_some());
        let msg_id = chat.send_user_message(&chat_id, "  你好云团  ").await.unwrap();
        let event = rx.recv().await.unwrap();
        let Event::MessageReceived(payload) = event else {
            panic!("期望 MessageReceived");
        };
        assert_eq!(payload.msg_id, msg_id);
        assert_eq!(payload.chat_id, chat_id);
        assert_eq!(payload.chat_type, "private");
        assert_eq!(payload.sender_pid, OPERATOR_PID);
        assert_eq!(payload.text, "你好云团");
        let mut conn = db::connect(chat.db_path()).await.unwrap();
        let space: String =
            sqlx::query_scalar("SELECT space_id FROM memory_space_routes WHERE chat_id=?1")
                .bind(&chat_id)
                .fetch_one(&mut *conn)
                .await
                .unwrap();
        assert_eq!(space, WEB_CHAT_ID);
        // 其他渠道空间看不到本渠道人物。
        let leaked: i64 = sqlx::query_scalar(&spaces::scoped_sql(
            "onebot",
            "SELECT COUNT(*) FROM persons WHERE person_id=?1",
        )
        .unwrap())
        .bind(OPERATOR_PID)
        .fetch_one(&mut *conn)
        .await
        .unwrap();
        assert_eq!(leaked, 0);
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn invalid_input_and_unknown_session_are_rejected() {
        let (chat, _bus, root) = fixture().await;
        let session = chat.create_session(Some("  日常  ")).await.unwrap();
        assert_eq!(session["title"], "日常");
        let chat_id = session["chat_id"].as_str().unwrap().to_owned();
        assert!(chat.send_user_message(&chat_id, "   ").await.is_err());
        assert!(chat
            .send_user_message(&chat_id, &"字".repeat(MAX_TEXT_CHARS + 1))
            .await
            .is_err());
        assert!(chat
            .send_user_message("web-chat_private_missing", "在吗")
            .await
            .is_err());
        assert!(chat.create_session(Some("标".repeat(61).as_str())).await.is_err());
        assert!(chat.messages("dm_42", 0, 10).await.is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn sessions_and_messages_are_listed_incrementally() {
        let (chat, _bus, root) = fixture().await;
        let first = chat.create_session(None).await.unwrap()["chat_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let second = chat.create_session(Some("第二个")).await.unwrap()["chat_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let first_id = chat.send_user_message(&first, "第一条").await.unwrap();
        chat.send_user_message(&first, "第二条").await.unwrap();
        chat.send_user_message(&second, "另一个会话").await.unwrap();
        let sessions = chat.sessions().await.unwrap();
        assert_eq!(sessions.len(), 2);
        let newest = sessions
            .iter()
            .find(|s| s["chat_id"] == second)
            .expect("第二个会话");
        assert_eq!(newest["message_count"], 1);
        assert_eq!(newest["title"], "第二个");
        let older = sessions
            .iter()
            .find(|s| s["chat_id"] == first)
            .expect("第一个会话");
        assert_eq!(older["message_count"], 2);
        assert_eq!(older["title"], "第一条");
        assert_eq!(older["preview"], "第二条");
        let all = chat.messages(&first, 0, 50).await.unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0]["sender"], "user");
        assert_eq!(all[0]["state"], "pending");
        let tail = chat.messages(&first, first_id, 50).await.unwrap();
        assert_eq!(tail.len(), 1);
        assert_eq!(tail[0]["text"], "第二条");
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn transport_only_accepts_this_channel_and_plain_messages() {
        let (chat, _bus, root) = fixture().await;
        let chat_id = chat.create_session(None).await.unwrap()["chat_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let request = |platform: &'static str, operation: SendOperation| SendRequest {
            chat_type: ChatType::Private,
            target: 0,
            segments: json!([{"type":"text","data":{"text":"在的"}}]),
            operation,
            platform_reply: Some(PlatformReply {
                platform,
                chat_id: chat_id.clone(),
                anchor_msg_id: 1,
            }),
        };
        let receipt = chat
            .send(request(WEB_CHAT_ID, SendOperation::Message))
            .await
            .unwrap();
        assert_eq!(receipt["delivered"], true);
        assert_eq!(receipt["chat_id"], chat_id);
        assert!(chat
            .send(request("qq_official", SendOperation::Message))
            .await
            .is_err());
        assert!(chat
            .send(request(WEB_CHAT_ID, SendOperation::Forward))
            .await
            .is_err());
        let mut empty = request(WEB_CHAT_ID, SendOperation::Message);
        empty.segments = json!([]);
        assert!(chat.send(empty).await.is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn media_is_stored_in_the_data_directory_and_linked_to_the_bot_message() {
        let (chat, _bus, root) = fixture().await;
        let chat_id = chat.create_session(None).await.unwrap()["chat_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let anchor = chat.send_user_message(&chat_id, "画一张").await.unwrap();
        let png = b"\x89PNG\r\n\x1a\nfixture";
        let request = SendRequest {
            chat_type: ChatType::Private,
            target: 0,
            segments: json!([
                {"type":"image","data":{"file":format!("base64://{}", BASE64.encode(png))}},
                {"type":"text","data":{"text":"画好了"}}
            ]),
            operation: SendOperation::Message,
            platform_reply: Some(PlatformReply {
                platform: WEB_CHAT_ID,
                chat_id: chat_id.clone(),
                anchor_msg_id: anchor,
            }),
        };
        let receipt = chat.send(request).await.unwrap();
        let platform_message_id = receipt["message_id"].as_i64().unwrap();
        assert!(platform_message_id < 0);
        assert_eq!(receipt["media"], 1);
        // 回复引擎按回执落库；这里写入等价的机器人消息以验证关联。
        let mut conn = db::connect(chat.db_path()).await.unwrap();
        conn.execute(
            "INSERT INTO persons(person_id,display_name,first_seen,last_seen) VALUES('self','云团',1,1) ON CONFLICT(person_id) DO NOTHING",
            params![],
        )
        .await
        .unwrap();
        conn.execute(
            "INSERT INTO messages(chat_id,chat_type,sender_pid,nickname,text,mentions,at_me,has_image,ts,external_msg_id,reply_anchor_id)
             VALUES(?1,'private','self','云团','（图片）','[]',0,1,unixepoch(),?2,?3)",
            params![chat_id, platform_message_id, anchor],
        )
        .await
        .unwrap();
        let items = chat.messages(&chat_id, 0, 50).await.unwrap();
        let bot = items.iter().find(|m| m["sender"] == "bot").unwrap();
        let urls = bot["images"].as_array().unwrap();
        assert_eq!(urls.len(), 1);
        let id: i64 = urls[0]
            .as_str()
            .unwrap()
            .rsplit('/')
            .next()
            .unwrap()
            .parse()
            .unwrap();
        let (path, mime) = chat.media(id).await.unwrap().unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(tokio::fs::read(&path).await.unwrap(), png);
        assert!(chat.media(id + 100_000).await.unwrap().is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn media_outside_the_data_directory_or_with_unknown_format_is_rejected() {
        let (chat, _bus, root) = fixture().await;
        let chat_id = chat.create_session(None).await.unwrap()["chat_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let outside = root.with_extension("png");
        std::fs::write(&outside, b"\x89PNG\r\n\x1a\noutside").unwrap();
        let request = |file: String| SendRequest {
            chat_type: ChatType::Private,
            target: 0,
            segments: json!([{"type":"image","data":{"file":file}}]),
            operation: SendOperation::Message,
            platform_reply: Some(PlatformReply {
                platform: WEB_CHAT_ID,
                chat_id: chat_id.clone(),
                anchor_msg_id: 1,
            }),
        };
        let outside_url = url::Url::from_file_path(&outside).unwrap().to_string();
        assert!(chat.send(request(outside_url)).await.is_err());
        assert!(chat
            .send(request(format!("base64://{}", BASE64.encode(b"not-an-image"))))
            .await
            .is_err());
        assert!(chat
            .send(request("https://example.org/a.png".into()))
            .await
            .is_err());
        let _ = std::fs::remove_file(outside);
        let _ = std::fs::remove_dir_all(root);
    }
}
