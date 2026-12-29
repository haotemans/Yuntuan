//! Keep short-lived, signed QQ attachments available for a later quote.
//! This cache never calls a model or persists a file. Only the receiving
//! gateway and its session views share it, never different bot instances.
use crate::event::MessageReceivedPayload;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::Semaphore, time::Instant};

const TTL: Duration = Duration::from_secs(600);
const MAX_BYTES: usize = 24 * 1024 * 1024;
const MAX_FILES: usize = 32;

struct Entry {
    chat: String,
    kind: String,
    message: i64,
    index: i64,
    url: String,
    bytes: Vec<u8>,
    directed: bool,
    expires: Instant,
}

pub(crate) struct Attachments {
    entries: Mutex<VecDeque<Entry>>,
    workers: Arc<Semaphore>,
    http: reqwest::Client,
}

fn temporary_media(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| {
        url.len() <= 2048
            && u.scheme() == "https"
            && u.username().is_empty()
            && u.password().is_none()
            && u.port_or_known_default() == Some(443)
            && u.host_str() == Some("multimedia.nt.qq.com.cn")
            && u.path() == "/download"
    })
}

impl Attachments {
    pub(crate) fn new() -> anyhow::Result<Self> {
        Ok(Self {
            entries: Mutex::new(VecDeque::new()),
            workers: Arc::new(Semaphore::new(2)),
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(8))
                .build()?,
        })
    }

    pub(crate) fn receive(self: &Arc<Self>, m: &MessageReceivedPayload) {
        if !m.has_image
            || m.sender_bot
            || m.sender_pid == "self"
            || m.at_me
            || m.chat_type != "group"
            || !crate::platform::supports(&m.chat_id, crate::platform::Capability::IndexedQuotes)
        {
            return;
        }
        let candidates: Vec<_> = m
            .image_urls
            .iter()
            .take(3)
            .enumerate()
            .filter(|(_, url)| temporary_media(url))
            .map(|(i, u)| (i as i64, u.clone()))
            .collect();
        if candidates.is_empty() {
            return;
        }
        let Ok(permit) = self.workers.clone().try_acquire_owned() else {
            return;
        };
        let cache = self.clone();
        let (chat, kind, message) = (m.chat_id.clone(), m.chat_type.clone(), m.msg_id);
        tokio::spawn(async move {
            let _permit = permit;
            for (index, url) in candidates {
                if let Ok(bytes) = crate::llm::LlmGateway::download_image(&cache.http, &url).await {
                    if image::guess_format(&bytes).is_ok() {
                        cache.insert(Entry {
                            chat: chat.clone(),
                            kind: kind.clone(),
                            message,
                            index,
                            url,
                            bytes,
                            directed: false,
                            expires: Instant::now() + TTL,
                        });
                    }
                }
            }
        });
    }

    /// Keep the bytes from a directed QQ observation for one later crop. Only
    /// the same short-lived origin as passive prefetch can enter the cache.
    pub(super) fn remember(
        self: &Arc<Self>,
        chat: &str,
        kind: &str,
        message: i64,
        index: i64,
        url: &str,
        bytes: &[u8],
    ) {
        if temporary_media(url)
            && crate::platform::supports(chat, crate::platform::Capability::IndexedQuotes)
            && image::guess_format(bytes).is_ok()
        {
            self.insert(Entry {
                chat: chat.into(),
                kind: kind.into(),
                message,
                index,
                url: url.into(),
                bytes: bytes.to_vec(),
                directed: true,
                expires: Instant::now() + TTL,
            });
        }
    }

    fn insert(self: &Arc<Self>, item: Entry) {
        if item.bytes.len() > MAX_BYTES {
            return;
        }
        let mut entries = self.entries.lock().unwrap();
        let start_cleanup = entries.is_empty();
        let now = Instant::now();
        entries.retain(|e| e.expires > now);
        if let Some(pos) = entries.iter().position(|e| {
            e.chat == item.chat && e.kind == item.kind && e.message == item.message
                && e.index == item.index && e.url == item.url
        }) {
            // A late prefetch must never displace bytes we already used.
            if entries[pos].directed || !item.directed {
                return;
            }
            entries.remove(pos);
        }
        entries.push_back(item);
        let mut size: usize = entries.iter().map(|e| e.bytes.len()).sum();
        while entries.len() > MAX_FILES || size > MAX_BYTES {
            let remove = entries.iter().position(|e| !e.directed).unwrap_or(0);
            if let Some(old) = entries.remove(remove) {
                size -= old.bytes.len();
            } else {
                break;
            }
        }
        if start_cleanup {
            let weak = Arc::downgrade(self);
            tokio::spawn(async move {
                loop {
                    let next = {
                        let Some(cache) = weak.upgrade() else { return };
                        let mut queue = cache.entries.lock().unwrap();
                        queue.retain(|e| e.expires > Instant::now());
                        let Some(first) = queue.front() else { return };
                        first.expires
                    };
                    tokio::time::sleep_until(next).await;
                }
            });
        }
    }

    pub(super) fn get(
        &self,
        chat: &str,
        kind: &str,
        message: i64,
        index: i64,
        url: &str,
    ) -> Option<Vec<u8>> {
        let mut entries = self.entries.lock().unwrap();
        entries
            .iter_mut()
            .rev()
            .find(|e| {
                e.expires > Instant::now()
                    && e.chat == chat
                    && e.kind == kind
                    && e.message == message
                    && e.index == index
                    && e.url == url
            })
            .map(|e| {
                e.directed = true;
                e.bytes.clone()
            })
    }
}

/// Empty URLs are never treated as paths. Require a stored receipt for both
/// the message and its conversation, plus a host-generated media filename.
pub(super) async fn uploaded(
    conn: &mut sqlx::SqliteConnection,
    db: &std::path::Path,
    chat: &str,
    kind: &str,
    message: i64,
    index: i64,
) -> anyhow::Result<Vec<u8>> {
    use anyhow::ensure;
    use tokio::io::AsyncReadExt;
    const MAX: u64 = 2 * 1024 * 1024;
    let (path, size):(String,i64) = sqlx::query_as(
        "SELECT f.path,f.bytes FROM messages m
         JOIN web_chat_sessions s ON s.chat_id=m.chat_id
         JOIN web_chat_media f ON f.chat_id=m.chat_id AND f.platform_message_id=m.external_msg_id
         JOIN message_images i ON i.msg_id=m.msg_id
         WHERE m.msg_id=? AND m.chat_id=? AND m.chat_type=? AND m.sender_pid<>'self'
           AND i.image_index=? AND COALESCE(f.image_index,0)=i.image_index AND i.url='' AND i.meme_id IS NULL AND f.mime='image/png'")
        .bind(message).bind(chat).bind(kind).bind(index).fetch_one(conn).await?;
    ensure!((1..=MAX as i64).contains(&size), "媒体大小不符");
    let root = db
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("chat-media");
    let path = std::path::Path::new(&path);
    ensure!(
        path.parent() == Some(root.as_path())
            && path.extension().is_some_and(|v| v == "bin")
            && path
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())),
        "媒体来源不符"
    );
    ensure!(
        tokio::fs::symlink_metadata(&root).await?.is_dir()
            && tokio::fs::symlink_metadata(path).await?.is_file(),
        "媒体不是普通文件"
    );
    let mut bytes = Vec::new();
    tokio::fs::File::open(path)
        .await?
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .await?;
    ensure!(
        bytes.len() == size as usize
            && image::guess_format(&bytes).ok() == Some(image::ImageFormat::Png),
        "媒体数据不符"
    );
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test(start_paused = true)]
    async fn only_short_lived_media_is_retained_and_never_borrowed_across_messages() {
        let url = "https://multimedia.nt.qq.com.cn/download?fileid=fixture";
        assert!(temporary_media(url));
        for invalid in [
            "https://example.test/download",
            "https://multimedia.nt.qq.com.cn.example.test/download",
            "http://multimedia.nt.qq.com.cn/download",
        ] {
            assert!(!temporary_media(invalid));
        }
        let cache = Arc::new(Attachments::new().unwrap());
        let store = |id| {
            cache.insert(Entry {
                chat: "room".into(),
                kind: "group".into(),
                message: id,
                index: 0,
                url: url.into(),
                bytes: vec![1, 2, 3],
                directed: false,
                expires: Instant::now() + TTL,
            })
        };
        store(1);
        tokio::time::advance(Duration::from_secs(309)).await;
        assert!(cache.get("room", "group", 1, 0, url).is_some());
        for (chat, kind, id, index, u) in [
            ("room", "private", 1, 0, url),
            ("other", "group", 1, 0, url),
            ("room", "group", 2, 0, url),
            ("room", "group", 1, 1, url),
            ("room", "group", 1, 0, "different"),
        ] {
            assert!(cache.get(chat, kind, id, index, u).is_none());
        }
        store(1);
        assert_eq!(cache.entries.lock().unwrap().len(), 1);
        for id in 2..=33 {
            store(id)
        }
        // Slot 1 was used. Evict an idle prefetch, without extending slot 1's TTL.
        assert!(cache.get("room", "group", 1, 0, url).is_some());
        assert!(cache.get("room", "group", 2, 0, url).is_none());
        tokio::time::advance(Duration::from_secs(292)).await;
        assert!(cache.get("room", "group", 1, 0, url).is_none());
        assert!(cache.get("room", "group", 33, 0, url).is_some());
        tokio::time::advance(TTL + Duration::from_secs(1)).await;
        tokio::task::yield_now().await;
        assert!(cache.get("room", "group", 33, 0, url).is_none());
        assert!(cache.entries.lock().unwrap().is_empty());
    }
}
