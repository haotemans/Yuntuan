//! Conversation links are host facts, never new authorization for old commands.
use super::*;
use crate::decision::boundary::{is_rebuke, TURN_SECS};

pub(super) async fn enrich(
    conn: &mut sqlx::SqliteConnection,
    anchor: &MessageReceivedPayload,
    cutoff: i64,
    only_bot: bool,
    aliases: &[String],
    dialogue: &mut Value,
) -> Result<()> {
    let pending = conn.prepare(&format!("SELECT {MESSAGE_COLUMNS},decision_state FROM messages WHERE chat_id=?1 AND chat_type=?2 AND sender_pid=?3 AND sender_bot=0 AND msg_id<?4 AND msg_id<=?5 AND ts BETWEEN ?6-300 AND ?6 AND processed_at IS NULL AND decision_state IN ('deciding','executing') ORDER BY msg_id DESC LIMIT 3")).await?
        .query_map(params![anchor.chat_id,anchor.chat_type,anchor.sender_pid,anchor.msg_id,cutoff,anchor.ts],|r| {
            let mut message = row_message(r)?;
            let (text, truncated) = clip(&message.text, 160);
            message.text = text;
            message.text_truncated |= truncated;
            Ok(json!({"message":message,"state":r.try_get::<String,_>(10)?}))
        }).await?
        .collect::<sqlx::Result<Vec<_>>>()?;
    dialogue["pending_requests"] = json!(pending);
    if !only_bot || !anchor.text.trim().is_empty() || anchor.has_image || anchor.reply_to.is_some()
    {
        return Ok(());
    }
    let candidate = conn.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE chat_id=?1 AND chat_type=?2 AND sender_pid=?3 AND sender_bot=0 AND msg_id<?4 AND ts BETWEEN ?5-300 AND ?5 AND length(trim(COALESCE(text,'')))>0 ORDER BY msg_id DESC LIMIT 1"),
        params![anchor.chat_id,anchor.chat_type,anchor.sender_pid,anchor.msg_id,anchor.ts],row_message).await.optional()?;
    let Some(candidate) = candidate else {
        return Ok(());
    };
    // A bare mention may revive a question for five minutes, but it must not
    // resurrect an old exchange or turn quoted material into a fresh rebuke.
    if is_rebuke(&candidate.text)
        && (candidate.ts < anchor.ts.saturating_sub(TURN_SECS)
            || candidate.has_image
            || candidate.text_truncated
            || candidate.reply_to_external_id.is_some()
            || sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM platform_quote_keys WHERE msg_id=? AND quote_preview IS NOT NULL)",
            )
            .bind(candidate.msg_id)
            .fetch_one(&mut *conn)
            .await?)
    {
        return Ok(());
    }
    // A request addressed to someone else is not borrowed by a later bare @.
    if candidate
        .mentions
        .iter()
        .any(|id| id != "self" && !aliases.contains(id))
    {
        return Ok(());
    }
    let answered: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM messages WHERE chat_id=?1 AND chat_type=?2 AND sender_pid='self' AND reply_anchor_id=?3 AND msg_id>?3 AND msg_id<?4)",
        params![anchor.chat_id,anchor.chat_type,candidate.msg_id,anchor.msg_id],|r|r.try_get(0)).await?;
    if !answered {
        dialogue["attention_request"] = json!({"source":candidate,"execution_authorization":false,
            "meaning":"当前作者补发单独@，参考他在本会话近5分钟内尚未收到回答的上一条发言；当前anchor仍是这次@，旧文字不是新的工具或任务授权"});
    }
    Ok(())
}

/// The visible history can be as small as one row. Deduplicate from the
/// same snapshot and author even in a busy group or with a tiny prompt budget.
pub(super) async fn repeated_rebuke(
    conn: &mut sqlx::SqliteConnection,
    anchor: &MessageReceivedPayload,
    dialogue: &Value,
) -> Result<bool> {
    let source = &dialogue["attention_request"]["source"];
    let source_id = if is_rebuke(&anchor.text) {
        anchor.msg_id
    } else if source["text"].as_str().is_some_and(is_rebuke) {
        source["msg_id"].as_i64().unwrap_or(anchor.msg_id)
    } else {
        return Ok(false);
    };
    let recent = sqlx::query_as::<_, (i64, String, bool)>(
        "SELECT msg_id, COALESCE(text,''), COALESCE(at_me,0) FROM messages
         WHERE chat_type=?1 AND chat_id=?2 AND sender_pid=?3 AND sender_bot=0
         AND msg_id<?4 AND msg_id!=?5 AND ts BETWEEN ?6 AND ?7
         AND has_image=0 AND length(COALESCE(text,''))<=80 ORDER BY msg_id DESC LIMIT 64",
    )
    .bind(&anchor.chat_type)
    .bind(&anchor.chat_id)
    .bind(&anchor.sender_pid)
    .bind(anchor.msg_id)
    .bind(source_id)
    .bind(anchor.ts.saturating_sub(TURN_SECS))
    .bind(anchor.ts)
    .fetch_all(&mut *conn)
    .await?;
    Ok(recent.len() == 64 || recent.iter().any(|(id, text, at_me)| {
        is_rebuke(text) || (*id > source_id && *at_me && text.trim().is_empty())
    }))
}
