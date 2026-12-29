//! Cross-channel memories belonging to the bot. Only host-verified events and
//! explicitly approved notes are recallable. Do not project a channel's
//! participants, quotes, or local reflections into this store.
use crate::consolidation::is_sensitive;
use anyhow::Result;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};
pub mod growth;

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
pub(crate) const VISIBLE: &str = "(s.origin<>'reflection' OR EXISTS(
    SELECT 1 FROM messages m JOIN memory_space_routes r USING(chat_id,chat_type)
    WHERE m.msg_id=s.source_id AND r.space_id=s.space_id))";

/// Associations are short search terms. Never include them in the model's memory text.
pub fn valid_cues(cues: &[String]) -> bool {
    cues.len() <= 5
        && cues.iter().all(|cue| {
            valid_text(cue)
                && cue == cue.trim()
                && cue.chars().count() <= 20
                && cue
                    .chars()
                    .all(|c| c.is_alphanumeric() || " -_".contains(c))
                && cue.chars().any(char::is_alphabetic)
        })
}

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Lookup {
    pub kind: String,
    #[serde(default)]
    pub terms: Vec<String>,
}

impl Lookup {
    pub fn valid(&self) -> bool {
        matches!(
            self.kind.as_str(),
            "preference" | "lesson" | "milestone" | "note" | "any"
        ) && (self.kind != "any" || !self.terms.is_empty())
            && valid_cues(&self.terms)
    }
}

/// Index for the participation model only. A lexical miss must not make the
/// model assume the whole library is empty. Do not include counts or excerpts.
pub(crate) async fn available_kinds(
    conn: &mut SqliteConnection,
    cutoff: i64,
) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar::<_, String>(&format!(
        "SELECT DISTINCT s.kind FROM self_memories s
         WHERE s.status='active' AND COALESCE(s.feedback_id,s.source_id,0)<=?1
           AND {VISIBLE} ORDER BY s.kind"
    ))
    .bind(cutoff)
    .fetch_all(conn)
    .await?)
}

pub(crate) async fn recall(
    conn: &mut SqliteConnection,
    text: &str,
    cutoff: i64,
) -> Result<Vec<Value>> {
    retrieve(conn, text, cutoff, None).await
}

/// An explicit recall request can supply a category or paraphrases from the existing
/// decision call. In either case the host still restricts visibility and evidence.
pub async fn retrieve(
    conn: &mut SqliteConnection,
    text: &str,
    cutoff: i64,
    lookup: Option<&Lookup>,
) -> Result<Vec<Value>> {
    let lookup = lookup.filter(|q| q.valid());
    let kind = lookup.map_or("any", |q| q.kind.as_str());
    let mut terms = crate::memory::query_terms(text);
    if let Some(q) = lookup {
        terms.extend(q.terms.iter().map(|s| s.to_lowercase()));
    }
    terms.sort();
    terms.dedup();
    let browse = lookup.is_some_and(|q| q.terms.is_empty() && q.kind != "any");
    if terms.is_empty() && !browse {
        return Ok(Vec::new());
    }
    // Recency breaks ties. Age only retires weak matches, never deletes a memory
    // or lets even an important note into an unrelated conversation.
    let sql = format!(
        "WITH matches AS (
            SELECT s.id,s.kind,s.content,s.origin,s.important,s.updated_at,
              date(s.created_at,'unixepoch','+8 hours') AS recorded,
              MAX(0,unixepoch()-s.updated_at)/86400 AS days,
              (SELECT COUNT(*) FROM json_each(?2) t WHERE instr(lower(s.content),t.value)>0) AS hits,
              EXISTS(SELECT 1 FROM json_each(s.cues) c WHERE
                instr(lower(?3),lower(c.value))>0 OR lower(c.value) IN (SELECT value FROM json_each(?2))) AS associated
            FROM self_memories s WHERE s.status='active' AND COALESCE(s.feedback_id,s.source_id,0)<=?1
              AND {VISIBLE} AND (?4='any' OR s.kind=?4)
        )
        SELECT kind,content,origin,recorded FROM matches
        WHERE associated OR ?5 OR (hits>0 AND (days<=90 OR hits>=2 OR important OR kind IN ('preference','milestone')))
        ORDER BY (8*associated+3*MIN(hits,6)+3*important+CASE WHEN days<=14 THEN 2 WHEN days<=90 THEN 1 ELSE 0 END) DESC,
                 updated_at DESC,id DESC LIMIT 4"
    );
    let mut items = Vec::new();
    for row in sqlx::query(&sql)
        .bind(cutoff)
        .bind(serde_json::to_string(&terms)?)
        .bind(text.chars().take(800).collect::<String>())
        .bind(kind)
        .bind(browse)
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
        AND (instr(lower(s.content),lower(?2))>0 OR EXISTS(SELECT 1 FROM json_each(s.cues) WHERE instr(lower(value),lower(?2))>0))"
    );
    let total: i64 = sqlx::query_scalar(&format!("SELECT count(*) {filter}"))
        .bind(status)
        .bind(search.trim())
        .fetch_one(&mut *conn)
        .await?;
    let size = 20;
    let page = page.clamp(1, ((total + size - 1) / size).max(1));
    let sql = format!(
        "SELECT id,kind,origin,content,status,revision,created_at,updated_at,important,cues {filter}
        ORDER BY important DESC,updated_at DESC,id DESC LIMIT ?3 OFFSET ?4"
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
            "important":r.try_get::<bool,_>("important")?,"cues":serde_json::from_str::<Vec<String>>(r.try_get::<&str,_>("cues")?)?,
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
        #[serde(default)]
        important: Option<bool>,
        #[serde(default)]
        cues: Option<Vec<String>>,
    },
    Edit {
        id: i64,
        revision: i64,
        kind: String,
        content: String,
        #[serde(default)]
        important: Option<bool>,
        #[serde(default)]
        cues: Option<Vec<String>>,
    },
    SetImportant {
        id: i64,
        revision: i64,
        important: bool,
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
            Self::Add {
                kind,
                content,
                cues,
                ..
            }
            | Self::Edit {
                kind,
                content,
                cues,
                ..
            } => {
                matches!(kind.as_str(), "note" | "lesson" | "preference")
                    && valid_text(content)
                    && cues.as_deref().is_none_or(valid_cues)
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
        Change::Add{kind,content,important,cues}=>sqlx::query("INSERT INTO self_memories(kind,origin,content,status,important,cues,created_at,updated_at)
            VALUES(?,'manual',?,'active',?,?,unixepoch(),unixepoch())")
            .bind(kind).bind(content.trim()).bind(important.unwrap_or(false)).bind(serde_json::to_string(&cues.unwrap_or_default())?).execute(conn).await?,
        Change::Edit{id,revision,kind,content,important,cues}=>sqlx::query(&format!("UPDATE self_memories AS s SET kind=?,content=?,
            important=COALESCE(?,important),cues=COALESCE(?,cues),revision=revision+1,updated_at=unixepoch()
            WHERE id=? AND revision=? AND origin<>'event' AND {VISIBLE}"))
            .bind(kind).bind(content.trim()).bind(important).bind(cues.map(|v|serde_json::to_string(&v)).transpose()?)
            .bind(id).bind(revision).execute(conn).await?,
        Change::SetImportant{id,revision,important}=>sqlx::query(&format!("UPDATE self_memories AS s SET important=?,
            revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND {VISIBLE}"))
            .bind(important).bind(id).bind(revision).execute(conn).await?,
        Change::SetActive{id,revision,active}=>sqlx::query(&format!("UPDATE self_memories AS s SET status=?,
            revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND {VISIBLE}"))
            .bind(if active {"active"} else {"paused"}).bind(id).bind(revision).execute(conn).await?,
        Change::Delete{id,revision}=>sqlx::query("DELETE FROM self_memories WHERE id=? AND revision=? AND origin<>'event'")
            .bind(id).bind(revision).execute(conn).await?,
    };
    Ok(changed.rows_affected() == 1)
}
