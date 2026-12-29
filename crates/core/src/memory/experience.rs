//! YunTuan's own experience. Only a fixed, host-written practice can cross
//! conversations. Free-form reflection and its evidence stay with the source.
use crate::db::SqliteExt;
use anyhow::Result;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};

mod review;
pub use review::{review_next, ReviewResult};
pub(crate) use review::failure_kind;

pub(crate) const DAILY_LIMIT: i64 = 3;

// The model chooses a practice for NEXT time, including after a correction.
// These are compatible, conditional suggestions, never tool or identity rules.
const PRACTICES: &[(&str, &str)] = &[
    ("short_answer", "遇到明确的小问题，我先用一句话说清结论。"),
    (
        "steps",
        "遇到多步操作，我把动作和每一步该看到的结果放在一起。",
    ),
    ("example", "解释抽象概念时，我用一个贴近问题的小例子。"),
    ("diagnose", "排查故障时，我先找能区分不同原因的最小检查。"),
    ("verify", "给出解决办法后，我会说明怎样验证是否奏效。"),
    ("sources", "回答时效性强的问题时，我注明依据和适用的时间。"),
    ("clarify", "关键信息不足时，我先确认最影响答案的那个条件。"),
    ("compare", "帮人做选择时，我围绕对方最在意的条件说清取舍。"),
    (
        "correction",
        "发现理解有误时，我先说清哪里弄错，再给出修正。",
    ),
    (
        "continuity",
        "接着做一件事时，我从已确认的进展往下走，少重复前文。",
    ),
    (
        "empathy",
        "对方在倾诉时，我先接住情绪，等对方需要再给建议。",
    ),
    ("humor", "轻松闲聊时，我顺着当下的梗接一句，适时收住。"),
    (
        "tone",
        "对方认真讨论或不想玩梗时，我收起玩笑，用平实的语气回应。",
    ),
    (
        "boundaries",
        "被刻意冒犯时，我可以直接指出越界之处，回击对方的做法，见好就收。",
    ),
    (
        "repair",
        "对方澄清或道歉后，我愿意接住台阶，回到眼前的话题。",
    ),
    (
        "independence",
        "对方想听我的判断时，我说清自己的理由，保留有依据的不同意见。",
    ),
    (
        "picture",
        "看图遇到难辨的小字时，我会把确认过的内容和猜测分开。",
    ),
    (
        "specific",
        "遇到有特殊条件的问题，我先考虑这次情境与以往的区别。",
    ),
];

pub(super) fn practice(key: &str) -> Option<&'static str> {
    PRACTICES
        .iter()
        .find(|(id, _)| *id == key)
        .map(|(_, text)| *text)
}

// A route reassignment must never carry observations into the new space.
// Count *days* on which a next step actually helped, starting over after a
// correction. Use the feedback timestamp, not the date of a nightly replay.
// Recomputing from evidence also handles pauses, removals and space changes.
fn progress(scope: &str) -> String {
    format!("WITH evidence AS (
        SELECT e.*,p.practice IS NULL AS enabled,date(f.ts,'unixepoch','+8 hours') AS day,
            MAX(CASE WHEN e.outcome='correction' THEN e.feedback_id ELSE 0 END)
                OVER (PARTITION BY e.practice) AS reset_id
        FROM self_experiences e
        JOIN memory_space_routes r USING(chat_id,chat_type,space_id)
        LEFT JOIN self_experience_paused p USING(practice)
        JOIN messages f ON f.msg_id=e.feedback_id
        WHERE {scope}
    ), habits AS (
        SELECT practice,COUNT(*) AS observations,COUNT(DISTINCT space_id) AS channels,
            SUM(outcome='correction') AS corrections,MAX(created_at) AS updated_at,
            COUNT(DISTINCT CASE WHEN feedback_id>reset_id AND outcome='helpful' THEN day END) AS confirmed_days,
            MAX(feedback_id) AS latest
        FROM evidence GROUP BY practice
    )")
}

fn phase(days: i64) -> &'static str {
    match days {
        0 => "adjusting",
        1 => "trying",
        2 => "reinforcing",
        _ => "established",
    }
}

/// Called inside the reply snapshot. No IDs, counts, people, or source names
/// enter the model context. Local observations outrank shared practices.
pub(crate) async fn recall(
    conn: &mut SqliteConnection,
    chat: &str,
    kind: &str,
    cutoff: i64,
) -> Result<Vec<Value>> {
    let local = sqlx::query(&format!(
        "{} SELECT h.practice,h.confirmed_days,e.reflection,e.outcome FROM habits h
            JOIN evidence e ON e.feedback_id=h.latest
            ORDER BY latest DESC LIMIT 3",
        progress("e.chat_id=?1 AND e.chat_type=?2 AND e.feedback_id<=?3 AND p.practice IS NULL")
    ))
    .bind(chat)
    .bind(kind)
    .bind(cutoff)
    .fetch_all(&mut *conn)
    .await?;
    let mut seen = Vec::new();
    let mut items = Vec::new();
    for row in local {
        let key: String = row.try_get("practice")?;
        let reflection: String = row.try_get("reflection")?;
        if let Some(text) = practice(&key) {
            if !crate::consolidation::is_sensitive(&reflection) {
                items.push(
                    json!({"scope":"this_chat","practice":text,"reflection":reflection,
                    "phase":phase(row.try_get("confirmed_days")?),
                    "outcome":row.try_get::<String,_>("outcome")?}),
                );
                seen.push(key);
            }
        }
    }
    // Count distinct channels, not votes from a single busy conversation.
    let shared = sqlx::query(&format!(
        "{} SELECT practice,confirmed_days FROM habits WHERE channels>=2
            ORDER BY MIN(confirmed_days,3) DESC,channels DESC,latest DESC LIMIT 6",
        progress("e.feedback_id<=? AND p.practice IS NULL AND e.practice<>'specific'")
    ))
    .bind(cutoff)
    .fetch_all(conn)
    .await?;
    for row in shared {
        let key: String = row.try_get("practice")?;
        if !seen.contains(&key) {
            if let Some(text) = practice(&key) {
                items.push(json!({"scope":"shared","practice":text,"phase":phase(row.try_get("confirmed_days")?)}));
            }
        }
        if items.len() >= 6 {
            break;
        }
    }
    Ok(items)
}

/// Administrator overview. Do not expose feedback, names, chat IDs or private
/// reflections in the cross-channel view.
pub async fn overview(conn: &mut SqliteConnection) -> Result<Vec<Value>> {
    let rows = sqlx::query(&format!(
        "{} SELECT h.*,e.enabled FROM habits h JOIN evidence e ON e.feedback_id=h.latest
            ORDER BY h.channels DESC,h.latest DESC",
        progress("1")
    ))
    .fetch_all(conn)
    .await?;
    let mut items = Vec::new();
    for row in rows {
        let key: String = row.try_get("practice")?;
        let channels: i64 = row.try_get("channels")?;
        let confirmed: i64 = row.try_get("confirmed_days")?;
        if let Some(text) = practice(&key) {
            items.push(json!({
                "phase":phase(confirmed),"confirmed_days":confirmed,
                "key":key,"text":text,"channels":channels,"shared":channels>=2 && key!="specific",
                "observations":row.try_get::<i64,_>("observations")?,
                "corrections":row.try_get::<i64,_>("corrections")?,
                "enabled":row.try_get::<bool,_>("enabled")?,
                "updated_at":row.try_get::<i64,_>("updated_at")?
            }));
        }
    }
    Ok(items)
}

pub async fn set_enabled(conn: &mut SqliteConnection, key: &str, enabled: bool) -> Result<bool> {
    if practice(key).is_none() {
        return Ok(false);
    }
    let sql = if enabled {
        "DELETE FROM self_experience_paused WHERE practice=?"
    } else {
        "INSERT OR IGNORE INTO self_experience_paused(practice,paused_at) VALUES(?,unixepoch())"
    };
    conn.execute(sql, crate::db::params![key]).await?;
    Ok(true)
}
