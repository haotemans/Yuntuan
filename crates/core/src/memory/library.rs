//! Cross-channel memories belonging to the bot. Only host-verified events and
//! explicitly approved notes are recallable. Do not project a channel's
//! participants, quotes, or local reflections into this store.
use crate::consolidation::is_sensitive;
use anyhow::Result;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};
use std::collections::BTreeSet;

#[derive(Clone, Copy)]
pub(crate) enum Milestone {
    Reply,
    Vision,
    Meme,
    Reflection,
}

impl Milestone {
    fn record(self) -> (&'static str, &'static str) {
        match self {
            Self::Reply => ("reply", "我开始在聊天里回应大家了。"),
            Self::Vision => (
                "vision",
                "我第一次读到了别人发来的图片，留下了自己的看图记录。",
            ),
            Self::Meme => ("meme", "我第一次把图库里的表情发进了对话。"),
            Self::Reflection => ("reflection", "我第一次根据别人对我回答的反馈，写下了复盘。"),
        }
    }
}

// Use the same evidence and wording on upgrade and for newly observed events.
// The date describes the recorded event, never the time the app was upgraded.
pub(crate) async fn mark(
    conn: &mut SqliteConnection,
    event: Milestone,
    id: i64,
    ts: i64,
) -> Result<()> {
    let (key, text) = event.record();
    sqlx::query("INSERT INTO self_memories(kind,origin,origin_key,content,status,source_id,created_at,updated_at)
        SELECT 'milestone','event',?1,?2,'active',?3,?4,?4
        WHERE NOT EXISTS(SELECT 1 FROM self_memories WHERE origin_key=?1)
          AND EXISTS(SELECT 1 FROM messages WHERE msg_id=?3 AND
              CASE WHEN ?1 IN ('reply','meme') THEN sender_pid='self' AND reply_anchor_id IS NOT NULL
                   ELSE sender_pid<>'self' AND sender_bot=0 END)")
        .bind(key).bind(text).bind(id).bind(ts).execute(conn).await?;
    Ok(())
}

pub(crate) async fn bootstrap(conn: &mut SqliteConnection) -> Result<()> {
    for (event, sql) in [
        (Milestone::Reply, "SELECT b.msg_id,b.ts FROM messages b JOIN messages q ON b.reply_anchor_id=q.msg_id
            AND q.chat_id=b.chat_id AND q.chat_type=b.chat_type AND q.sender_pid<>'self' AND q.msg_id<b.msg_id
            WHERE b.sender_pid='self' ORDER BY b.msg_id LIMIT 1"),
        (Milestone::Vision, "SELECT i.msg_id,i.observed_at FROM message_images i JOIN messages m USING(msg_id)
            WHERE m.sender_pid<>'self' AND m.sender_bot=0 AND i.status='ready' AND i.meme_id IS NULL
            AND i.observed_at>0 AND i.content_hash IS NOT NULL AND json_valid(i.observation)
            ORDER BY i.observed_at,i.msg_id LIMIT 1"),
        (Milestone::Meme,"SELECT i.msg_id,m.ts FROM message_images i JOIN messages m USING(msg_id)
            WHERE m.sender_pid='self' AND m.reply_anchor_id IS NOT NULL AND i.meme_id IS NOT NULL
            ORDER BY i.msg_id LIMIT 1"),
        (Milestone::Reflection, "SELECT feedback_id,created_at FROM self_experiences ORDER BY created_at,feedback_id LIMIT 1"),
    ] {
        if let Some((id,ts)) = sqlx::query_as::<_,(i64,i64)>(sql).fetch_optional(&mut *conn).await? {
            mark(conn,event,id,ts).await?;
        }
    }
    Ok(())
}

pub(crate) fn valid_text(text: &str) -> bool {
    (2..=160).contains(&text.trim().chars().count())
        && !text.chars().any(char::is_control)
        && !text.contains(['@', '＠'])
        && !text.contains("://")
        && !is_sensitive(text)
}

// Hide a reflection if its source no longer belongs to the original space.
const VISIBLE: &str = "(s.origin<>'reflection' OR EXISTS(
    SELECT 1 FROM messages m JOIN memory_space_routes r USING(chat_id,chat_type)
    WHERE m.msg_id=s.source_id AND r.space_id=s.space_id))";

pub(crate) async fn recall(
    conn: &mut SqliteConnection,
    text: &str,
    cutoff: i64,
) -> Result<Vec<Value>> {
    // Short overlapping terms work for Chinese without sending a query to a
    // provider. Even older memories can outrank a recently edited note.
    let chars: Vec<char> = text.to_lowercase().chars().take(160).collect();
    let terms: BTreeSet<String> = chars
        .windows(2)
        .filter(|w| w.iter().all(|c| c.is_alphanumeric()))
        .take(40)
        .map(|w| w.iter().collect())
        .collect();
    let sql = format!(
        "SELECT s.kind,s.content,s.origin,
        date(s.created_at,'unixepoch','+8 hours') AS recorded
        FROM self_memories s WHERE s.status='active' AND COALESCE(s.feedback_id,s.source_id,0)<=?1
        AND {VISIBLE} ORDER BY
        (SELECT COUNT(*) FROM json_each(?2) WHERE instr(lower(s.content),value)>0) DESC,
        (s.origin='event'),s.updated_at DESC,s.id DESC LIMIT 4"
    );
    let mut items = Vec::new();
    for row in sqlx::query(&sql)
        .bind(cutoff)
        .bind(serde_json::to_string(&terms)?)
        .fetch_all(conn)
        .await?
    {
        let content: String = row.try_get("content")?;
        if valid_text(&content) {
            items.push(json!({"kind":row.try_get::<String,_>("kind")?,"content":content,
                "origin":row.try_get::<String,_>("origin")?,"recorded":row.try_get::<Option<String>,_>("recorded")?}));
        }
    }
    Ok(items)
}

pub async fn list(
    conn: &mut SqliteConnection,
    search: &str,
    status: &str,
    page: i64,
) -> Result<Value> {
    let last = sqlx::query(
        "SELECT b.status,b.started_at,b.finished_at,r.error_kind,r.inspected,r.learned,r.drafts
        FROM memory_batches b LEFT JOIN self_review_runs r ON r.batch_id=b.id
        WHERE b.stage='experience' ORDER BY b.id DESC LIMIT 1",
    )
    .fetch_optional(&mut *conn)
    .await?;
    let review = if let Some(r) = last {
        Some(json!({"status":r.try_get::<String,_>("status")?,
            "started_at":r.try_get::<i64,_>("started_at")?,"finished_at":r.try_get::<Option<i64>,_>("finished_at")?,
            "error_kind":r.try_get::<Option<String>,_>("error_kind")?,"inspected":r.try_get::<Option<i64>,_>("inspected")?,
            "learned":r.try_get::<Option<i64>,_>("learned")?,"drafts":r.try_get::<Option<i64>,_>("drafts")?}))
    } else {
        None
    };
    let counts=sqlx::query(&format!("SELECT count(*) AS total,count(*) FILTER(WHERE status='active') AS active,
        count(*) FILTER(WHERE status='pending') AS pending,count(*) FILTER(WHERE status='paused') AS paused
        FROM self_memories s WHERE {VISIBLE}")).fetch_one(&mut *conn).await?;
    let filter = format!(
        "FROM self_memories s WHERE {VISIBLE} AND (?1='' OR s.status=?1)
        AND instr(lower(s.content),lower(?2))>0"
    );
    let total: i64 = sqlx::query_scalar(&format!("SELECT count(*) {filter}"))
        .bind(status)
        .bind(search.trim())
        .fetch_one(&mut *conn)
        .await?;
    let size = 20;
    let page = page.clamp(1, ((total + size - 1) / size).max(1));
    let sql = format!(
        "SELECT id,kind,origin,content,status,revision,created_at,updated_at {filter}
        ORDER BY updated_at DESC,id DESC LIMIT ?3 OFFSET ?4"
    );
    let mut items = Vec::new();
    for r in sqlx::query(&sql)
        .bind(status)
        .bind(search.trim())
        .bind(size)
        .bind((page - 1) * size)
        .fetch_all(conn)
        .await?
    {
        items.push(json!({"id":r.try_get::<i64,_>("id")?,"kind":r.try_get::<String,_>("kind")?,
            "origin":r.try_get::<String,_>("origin")?,"content":r.try_get::<String,_>("content")?,
            "status":r.try_get::<String,_>("status")?,"revision":r.try_get::<i64,_>("revision")?,
            "created_at":r.try_get::<i64,_>("created_at")?,"updated_at":r.try_get::<i64,_>("updated_at")?}));
    }
    Ok(
        json!({"items":items,"last_review":review,"page":page,"total":total,"more":page*size<total,
        "counts":{"all":counts.try_get::<i64,_>("total")?,"active":counts.try_get::<i64,_>("active")?,
          "pending":counts.try_get::<i64,_>("pending")?,"paused":counts.try_get::<i64,_>("paused")?}}),
    )
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Change {
    Add {
        kind: String,
        content: String,
    },
    Edit {
        id: i64,
        revision: i64,
        kind: String,
        content: String,
    },
    SetActive {
        id: i64,
        revision: i64,
        active: bool,
    },
    Delete {
        id: i64,
        revision: i64,
    },
}

impl Change {
    pub fn valid(&self) -> bool {
        match self {
            Self::Add { kind, content } | Self::Edit { kind, content, .. } => {
                matches!(kind.as_str(), "note" | "lesson" | "preference") && valid_text(content)
            }
            _ => true,
        }
    }
}

// A stale edit, a changed source or an attempt to rewrite an automatic
// milestone must be visible to the caller. Editing a draft never approves it.
pub async fn apply(conn: &mut SqliteConnection, change: Change) -> Result<bool> {
    anyhow::ensure!(change.valid(), "记忆类型或内容无效");
    let changed=match change {
        Change::Add{kind,content}=>sqlx::query("INSERT INTO self_memories(kind,origin,content,status,created_at,updated_at)
            VALUES(?,'manual',?,'active',unixepoch(),unixepoch())").bind(kind).bind(content.trim()).execute(conn).await?,
        Change::Edit{id,revision,kind,content}=>sqlx::query(&format!("UPDATE self_memories AS s SET kind=?,content=?,
            revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND origin<>'event' AND {VISIBLE}"))
            .bind(kind).bind(content.trim()).bind(id).bind(revision).execute(conn).await?,
        Change::SetActive{id,revision,active}=>sqlx::query(&format!("UPDATE self_memories AS s SET status=?,
            revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND {VISIBLE}"))
            .bind(if active {"active"} else {"paused"}).bind(id).bind(revision).execute(conn).await?,
        Change::Delete{id,revision}=>sqlx::query("DELETE FROM self_memories WHERE id=? AND revision=? AND origin<>'event'")
            .bind(id).bind(revision).execute(conn).await?,
    };
    Ok(changed.rows_affected() == 1)
}
