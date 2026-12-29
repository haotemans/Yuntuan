//! One independently grounded second look per directed turn. A crop is
//! additional evidence, never a replacement for the full image or a correction.
use super::*;
mod target;
pub(crate) use target::requested;
pub(super) use target::transcription_requested;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Review {
    pub source_msg_id: i64,
    pub image_index: i64,
    pub region: String,
    pub request_quote: String,
}

fn region_box(name: &str) -> Option<(u32, u32, u32, u32)> {
    // Percentages overlap the centre so a character on the seam stays legible.
    Some(match name {
        "full" => (0, 0, 100, 100),
        "left" => (0, 0, 60, 100),
        "right" => (40, 0, 60, 100),
        "top" => (0, 0, 100, 60),
        "bottom" => (0, 40, 100, 60),
        "center" => (20, 20, 60, 60),
        "top_left" => (0, 0, 60, 60),
        "top_right" => (40, 0, 60, 60),
        "bottom_left" => (0, 40, 60, 60),
        "bottom_right" => (40, 40, 60, 60),
        _ => return None,
    })
}

impl Review {
    pub(crate) fn valid(&self, msg: &MessageReceivedPayload, s: &ReplySnapshot) -> bool {
        let quote = self.request_quote.trim();
        !msg.sender_bot
            && msg.sender_pid != "self"
            && msg.chat_id == s.chat_id
            && msg.chat_type == s.chat_type
            && msg.msg_id == s.anchor.msg_id
            && msg.sender_pid == s.anchor.person_id
            && (s.anchor.text_truncated || msg.text == s.anchor.text)
            && msg.msg_id <= s.cutoff
            && crate::decision::is_directed(msg, s)
            && (2..=160).contains(&quote.chars().count())
            && msg.text.contains(quote)
            && !crate::consolidation::is_sensitive(quote)
            && self.source_msg_id <= msg.msg_id
            && (0..3).contains(&self.image_index)
            && region_box(&self.region).is_some()
            && (self.source_msg_id != msg.msg_id || self.region != "full")
            && s.visual_context.iter().take(3).any(|i| {
                i["source_msg_id"] == self.source_msg_id
                    && i["image_index"] == self.image_index
                    && (i["status"] == "ready"
                        || (self.source_msg_id < msg.msg_id
                            && i["status"] == "failed"
                            && i["can_review"] == true
                            && requested(&msg.text)))
                    && i["registered_asset"].is_null()
                    && matches!(
                        i["reference_kind"].as_str(),
                        Some("attached" | "quoted" | "same_sender_followup")
                    )
            })
    }
}

#[cfg(test)]
mod tests;

fn detail_png(bytes: Vec<u8>, hash: &str, region: &str) -> Result<Vec<u8>> {
    let (x, y, w, h) = region_box(region).ok_or_else(|| anyhow::anyhow!("无效区域"))?;
    let source = LlmGateway::decode_pixels(bytes)?;
    let (width, height) = (source.width(), source.height());
    let crop = (region != "full").then(|| {
        source.crop_imm(
            width * x / 100,
            height * y / 100,
            (width * w).div_ceil(100),
            (height * h).div_ceil(100),
        )
    });
    let full = LlmGateway::normalized_png(source)?;
    ensure!(crate::meme::compute_md5(&full) == hash, "图片来源已变化");
    match crop {
        Some(pixels) => LlmGateway::normalized_png(pixels),
        None => Ok(full),
    }
}

pub(super) async fn latest(
    c: &mut sqlx::SqliteConnection,
    chat: &str,
    kind: &str,
    cutoff: i64,
    source: i64,
    index: i64,
    hash: Option<&str>,
) -> Result<Option<Value>> {
    let Some(hash) = hash else { return Ok(None) };
    let row:Option<(String,String)>=sqlx::query_as(
        "SELECT r.region,r.observation FROM image_reviews r JOIN messages m ON m.msg_id=r.review_msg_id
         WHERE r.source_msg_id=? AND r.image_index=? AND r.content_hash=? AND m.chat_id=? AND m.chat_type=?
           AND r.review_msg_id<=? AND m.sender_pid<>'self' AND m.sender_bot=0 ORDER BY r.review_msg_id DESC LIMIT 1"
    ).bind(source).bind(index).bind(hash).bind(chat).bind(kind).bind(cutoff).fetch_optional(c).await?;
    Ok(row.and_then(|(region, raw)| {
        parse(&raw)
            .ok()
            .map(|observation| json!({"region":region,"status":"ready","observation":observation}))
    }))
}

async fn recognize(
    llm: &LlmGateway,
    q: &Review,
    pixels: &[u8],
    copy: bool,
    focus: Option<&[u8]>,
    attempts: &mut u8,
) -> Result<Observation, &'static str> {
    let user = json!({"region":q.region,"image_index":q.image_index,"question":q.request_quote})
        .to_string();
    inference::recognize(
        llm,
        &user,
        pixels,
        if copy || q.direct_copy() {
            inference::View::Copy(q.expected_chars())
        } else {
            inference::View::Detail
        },
        focus,
        attempts,
    )
    .await
}

async fn read(
    db: &Path,
    llm: &LlmGateway,
    msg: &MessageReceivedPayload,
    q: &Review,
    copy: bool,
    attempts: &mut u8,
) -> Result<Value, &'static str> {
    let mut conn = crate::db::connect(db).await.map_err(|_| "image_storage")?;
    let (url, hash): (String, String) = sqlx::query_as(
        "SELECT i.url,i.content_hash FROM message_images i JOIN messages m USING(msg_id)
         JOIN messages r ON r.chat_id=m.chat_id AND r.chat_type=m.chat_type
         WHERE m.chat_id=? AND m.chat_type=? AND m.msg_id=? AND i.image_index=?
           AND (i.status='ready' OR (i.status='failed' AND i.msg_id<r.msg_id))
           AND i.content_hash IS NOT NULL AND i.meme_id IS NULL
           AND r.msg_id=? AND r.sender_pid=? AND r.text=? AND r.sender_bot=0
           AND NOT EXISTS(SELECT 1 FROM image_reviews WHERE review_msg_id=r.msg_id)",
    )
    .bind(&msg.chat_id)
    .bind(&msg.chat_type)
    .bind(q.source_msg_id)
    .bind(q.image_index)
    .bind(msg.msg_id)
    .bind(&msg.sender_pid)
    .bind(&msg.text)
    .fetch_one(&mut *conn)
    .await
    .map_err(|_| "image_source")?;
    drop(conn);
    let bytes = original_bytes(db, llm, msg, q.source_msg_id, q.image_index, &url)
        .await
        .map_err(|_| "image_download")?;
    let (hash_copy, region) = (hash.clone(), q.region.clone());
    let pixels = tokio::task::spawn_blocking(move || detail_png(bytes, &hash_copy, &region))
        .await
        .map_err(|_| "image_decode")?
        .map_err(|_| "image_source")?;
    // Always verify the original before either reader sees the crop. Both
    // readers must pass the same transactional checks before we can reply.
    let local = match q.expected_chars().filter(|_| copy) {
        Some(count) => ocr::label(&pixels, count).await,
        None => None,
    };
    let observed = match local {
        Some(ocr::Label::Verified(observation)) => observation,
        Some(ocr::Label::Focus(strip)) => {
            recognize(llm, q, &pixels, copy, Some(&strip), attempts).await?
        }
        None => recognize(llm, q, &pixels, copy, None, attempts).await?,
    };
    let failure = "image_storage";
    let mut conn = crate::db::connect(db).await.map_err(|_| failure)?;
    let saved=sqlx::query(
        "INSERT INTO image_reviews(source_msg_id,image_index,review_msg_id,content_hash,region,observation)
         SELECT i.msg_id,i.image_index,r.msg_id,i.content_hash,?,? FROM message_images i
         JOIN messages m ON i.msg_id=m.msg_id JOIN messages r ON m.chat_id=r.chat_id AND m.chat_type=r.chat_type
         WHERE i.msg_id=? AND i.image_index=? AND i.content_hash=? AND i.url=? AND i.meme_id IS NULL
           AND (i.status='ready' OR (i.status='failed' AND i.msg_id<r.msg_id))
           AND r.msg_id=? AND r.sender_pid=? AND r.text=? AND r.chat_id=? AND r.chat_type=? AND r.sender_bot=0
         ON CONFLICT(review_msg_id) DO NOTHING"
    ).bind(&q.region).bind(serde_json::to_string(&observed).map_err(|_|failure)?).bind(q.source_msg_id).bind(q.image_index)
     .bind(hash).bind(url).bind(msg.msg_id).bind(&msg.sender_pid).bind(&msg.text)
     .bind(&msg.chat_id).bind(&msg.chat_type).execute(&mut *conn).await.map_err(|_|failure)?;
    if saved.rows_affected() != 1 {
        return Err("image_source");
    }
    Ok(json!({"region":q.region,"status":"ready","observation":observed}))
}

pub(crate) async fn inspect(
    db: &Path,
    llm: &LlmGateway,
    msg: &MessageReceivedPayload,
    s: &mut ReplySnapshot,
    q: &Review,
    copy: bool,
) -> Result<(u8, u64), &'static str> {
    if !q.valid(msg, s) {
        return Err("image_source");
    }
    let started = std::time::Instant::now();
    let mut attempts = 0;
    let copy = copy
        && q.request_quote.trim() == msg.text.trim()
        && s.visual_context.iter().any(|v| {
            v["source_msg_id"] == q.source_msg_id
                && v["image_index"] == q.image_index
                && v["correction"].is_null()
        });
    let result = tokio::time::timeout(
        Duration::from_secs(38),
        read(db, llm, msg, q, copy, &mut attempts),
    )
    .await;
    let result = result.unwrap_or(Err("timeout"));
    let failure_code = result.as_ref().err().copied();
    let mut detail = match result {
        Ok(v) => v,
        Err(failure) => {
            tracing::warn!(
                source = q.source_msg_id,
                index = q.image_index,
                failure,
                attempts,
                "本次局部复看失败，保留原观察"
            );
            json!({"region":q.region,"status":"unavailable","failure":failure})
        }
    };
    detail["attempts"] = json!(attempts);
    detail["this_turn"] = json!(true);
    let elapsed_ms = started.elapsed().as_millis() as u64;
    tracing::info!(
        source = q.source_msg_id,
        index = q.image_index,
        attempts,
        local_ocr = attempts == 0 && detail["status"] == "ready",
        elapsed_ms,
        "局部复看计时"
    );
    if let Some(image) = s
        .visual_context
        .iter_mut()
        .find(|v| v["source_msg_id"] == q.source_msg_id && v["image_index"] == q.image_index)
    {
        image["detail"] = detail;
    }
    failure_code.map_or(Ok((attempts, elapsed_ms)), Err)
}
