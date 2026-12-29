//! Read-only growth journal. Rebuild from live evidence so deleting an exchange,
//! moving its channel or pausing a memory immediately removes the derived text.
use super::{valid_text, VISIBLE};
use crate::memory::experience;
use anyhow::Result;
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};
use std::collections::BTreeMap;

const DAY: i64 = 86_400;
const OFFSET: i64 = 8 * 3600;
const DAYS: i64 = 30;

#[derive(Default, Serialize)]
struct Entry {
    replies: i64,
    retorts: i64,
    pictures: i64,
    learned: i64,
    corrections: i64,
    practices: Vec<String>,
    notes: Vec<String>,
}

impl Entry {
    fn summary(&self) -> String {
        let mut parts = Vec::new();
        if self.replies > 0 {
            parts.push(format!("我回应了 {} 次", self.replies));
        }
        if self.retorts > 0 {
            parts.push(format!("其中有 {} 次回怼", self.retorts));
        }
        if self.pictures > 0 {
            parts.push(format!("看过 {} 张不同的图片", self.pictures));
        }
        if self.learned > 0 {
            parts.push(format!("从反馈里记下 {} 条经验", self.learned));
        }
        if self.corrections > 0 {
            parts.push(format!("其中 {} 条来自纠正", self.corrections));
        }
        if parts.is_empty() {
            return "这一天，我留下了新的记忆。".into();
        }
        format!("{}。", parts.join("，"))
    }
}

/// Administration only. No peer identities, chat text, quotes or private
/// reflections are returned. One reply may span several bubbles.
pub async fn journal(conn: &mut SqliteConnection, page: i64, now: i64) -> Result<Value> {
    let page = page.clamp(1, 120);
    let until = ((now + OFFSET).div_euclid(DAY) + 1 - (page - 1) * DAYS) * DAY - OFFSET;
    let start = until - DAYS * DAY;
    let end = until.min(now + 1);
    let mut days: BTreeMap<String, Entry> = BTreeMap::new();
    let rows = sqlx::query(
        "WITH answered AS (
            SELECT a.msg_id,MIN(b.ts) AS ts
            FROM messages b JOIN messages a ON a.msg_id=b.reply_anchor_id AND a.msg_id<b.msg_id
              AND a.chat_id=b.chat_id AND a.chat_type=b.chat_type
            WHERE b.sender_pid='self' AND a.sender_pid<>'self' AND b.ts>=?1 AND b.ts<?2
            GROUP BY a.msg_id
        ), retorts AS (
            SELECT DISTINCT json_extract(payload,'$.anchor_msg_id') AS msg_id FROM events
            WHERE kind='DecisionMade' AND ts>=?1-180 AND ts<?2 AND json_valid(payload)
              AND json_extract(payload,'$.reply_mode')='retort' AND json_extract(payload,'$.action')='reply'
        )
        SELECT date(a.ts,'unixepoch','+8 hours') AS day,COUNT(*) AS replies,COUNT(r.msg_id) AS retorts
        FROM answered a LEFT JOIN retorts r USING(msg_id) GROUP BY day",
    ).bind(start).bind(end).fetch_all(&mut *conn).await?;
    for r in rows {
        let entry = days.entry(r.try_get("day")?).or_default();
        entry.replies = r.try_get("replies")?;
        entry.retorts = r.try_get("retorts")?;
    }
    for r in sqlx::query(
        "SELECT date(i.observed_at,'unixepoch','+8 hours') AS day,COUNT(DISTINCT i.content_hash) AS pictures
         FROM message_images i JOIN messages m USING(msg_id) WHERE i.observed_at>=? AND i.observed_at<?
         AND i.status='ready' AND i.meme_id IS NULL AND i.content_hash IS NOT NULL AND json_valid(i.observation)
         AND m.sender_pid<>'self' AND m.sender_bot=0 GROUP BY day",
    ).bind(start).bind(end).fetch_all(&mut *conn).await? {
        days.entry(r.try_get("day")?).or_default().pictures = r.try_get("pictures")?;
    }
    for r in sqlx::query(
        "SELECT date(e.created_at,'unixepoch','+8 hours') AS day,e.practice,COUNT(*) AS learned,SUM(e.outcome='correction') AS corrections
         FROM self_experiences e JOIN memory_space_routes r USING(chat_id,chat_type,space_id)
         WHERE e.created_at>=? AND e.created_at<? AND NOT EXISTS(
             SELECT 1 FROM self_experience_paused p WHERE p.practice=e.practice) GROUP BY day,e.practice ORDER BY learned DESC,MAX(e.feedback_id) DESC",
    ).bind(start).bind(end).fetch_all(&mut *conn).await? {
        let entry = days.entry(r.try_get("day")?).or_default();
        entry.learned += r.try_get::<i64,_>("learned")?;
        entry.corrections += r.try_get::<i64,_>("corrections")?;
        let key: String = r.try_get("practice")?;
        if key != "specific" && entry.practices.len()<3 {
            if let Some(text) = experience::practice(&key) { entry.practices.push(text.to_owned()); }
        }
    }
    for r in sqlx::query(&format!(
        "SELECT date(created_at,'unixepoch','+8 hours') AS day,content FROM self_memories s
         WHERE status='active' AND created_at>=? AND created_at<? AND {VISIBLE}
         ORDER BY important DESC,created_at DESC,id DESC"
    ))
    .bind(start)
    .bind(end)
    .fetch_all(&mut *conn)
    .await?
    {
        let text: String = r.try_get("content")?;
        if valid_text(&text) {
            let notes = &mut days.entry(r.try_get("day")?).or_default().notes;
            if notes.len() < 4 {
                notes.push(text);
            }
        }
    }
    let entries: Vec<_> = days
        .into_iter()
        .rev()
        .map(|(date, entry)| json!({"date":date,"summary":entry.summary(),"metrics":entry}))
        .collect();
    let older:bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM messages WHERE sender_pid='self' AND ts<?1)
             OR EXISTS(SELECT 1 FROM self_memories WHERE created_at<?1 AND status='active')
             OR EXISTS(SELECT 1 FROM message_images WHERE observed_at>0 AND observed_at<?1 AND status='ready')",
    ).bind(start).fetch_one(&mut *conn).await?;
    let habits: Vec<_> = experience::overview(conn)
        .await?
        .into_iter()
        .filter(|v| v["enabled"] == true && v["key"] != "specific")
        .collect();
    Ok(
        json!({"page":page,"more":older && page<120,"start":start,"end":end-1,"days":entries,"habits":habits}),
    )
}
