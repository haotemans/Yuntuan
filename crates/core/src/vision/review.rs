//! One independently grounded second look per directed turn. A crop is
//! additional evidence, never a replacement for the full image or a correction.
use super::*;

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
                    && i["status"] == "ready"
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

async fn read(
    db: &Path,
    llm: &LlmGateway,
    msg: &MessageReceivedPayload,
    q: &Review,
) -> Result<Value> {
    let mut conn = crate::db::connect(db).await?;
    let (url, hash): (String, String) = sqlx::query_as(
        "SELECT i.url,i.content_hash FROM message_images i JOIN messages m USING(msg_id)
         WHERE m.chat_id=? AND m.chat_type=? AND m.msg_id=? AND i.image_index=?
           AND i.status='ready' AND i.content_hash IS NOT NULL AND i.meme_id IS NULL
           AND NOT EXISTS(SELECT 1 FROM image_reviews WHERE review_msg_id=?)",
    )
    .bind(&msg.chat_id)
    .bind(&msg.chat_type)
    .bind(q.source_msg_id)
    .bind(q.image_index)
    .bind(msg.msg_id)
    .fetch_one(&mut *conn)
    .await?;
    drop(conn);
    let bytes = original_bytes(db, llm, msg, q.source_msg_id, q.image_index, &url).await?;
    let (hash_copy, region) = (hash.clone(), q.region.clone());
    let pixels =
        tokio::task::spawn_blocking(move || detail_png(bytes, &hash_copy, &region)).await??;
    let user = json!({"region":q.region,"image_index":q.image_index,"question":q.request_quote});
    let system=format!("{PROMPT}\n本次独立复看。图像只覆盖 region 指定的范围。独立转写实际可见内容，问题中的猜测不是证据。不得把局部描述成整图。");
    let observed = parse_response(
        &llm.inspect_detail(&system, &user.to_string(), &pixels)
            .await?,
    )?;
    let mut conn = crate::db::connect(db).await?;
    let saved=sqlx::query(
        "INSERT INTO image_reviews(source_msg_id,image_index,review_msg_id,content_hash,region,observation)
         SELECT i.msg_id,i.image_index,r.msg_id,i.content_hash,?,? FROM message_images i
         JOIN messages m ON i.msg_id=m.msg_id JOIN messages r ON m.chat_id=r.chat_id AND m.chat_type=r.chat_type
         WHERE i.msg_id=? AND i.image_index=? AND i.content_hash=? AND i.url=? AND i.meme_id IS NULL AND i.status='ready'
           AND r.msg_id=? AND r.sender_pid=? AND r.text=? AND r.chat_id=? AND r.chat_type=? AND r.sender_bot=0
         ON CONFLICT(review_msg_id) DO NOTHING"
    ).bind(&q.region).bind(serde_json::to_string(&observed)?).bind(q.source_msg_id).bind(q.image_index)
     .bind(hash).bind(url).bind(msg.msg_id).bind(&msg.sender_pid).bind(&msg.text)
     .bind(&msg.chat_id).bind(&msg.chat_type).execute(&mut *conn).await?;
    ensure!(saved.rows_affected() == 1, "复看来源已变化");
    Ok(json!({"region":q.region,"status":"ready","observation":observed}))
}

pub(crate) async fn inspect(
    db: &Path,
    llm: &LlmGateway,
    msg: &MessageReceivedPayload,
    s: &mut ReplySnapshot,
    q: &Review,
) {
    if !q.valid(msg, s) {
        return;
    }
    let result = tokio::time::timeout(Duration::from_secs(40), read(db, llm, msg, q)).await;
    let mut detail = match result {
        Ok(Ok(v)) => v,
        _ => {
            tracing::warn!(
                source = q.source_msg_id,
                index = q.image_index,
                "本次局部复看失败，保留原观察"
            );
            json!({"region":q.region,"status":"unavailable"})
        }
    };
    detail["this_turn"] = json!(true);
    if let Some(image) = s
        .visual_context
        .iter_mut()
        .find(|v| v["source_msg_id"] == q.source_msg_id && v["image_index"] == q.image_index)
    {
        image["detail"] = detail;
    }
}
