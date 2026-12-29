//! Conversation links are host facts, never new authorization for old commands.
use super::*;

// Only actually delivered, angry retorts to this person count. A normal
// answer ends the run. No mood is written back to the person or the group.
async fn recent_tone(
    conn: &mut sqlx::SqliteConnection,
    anchor: &MessageReceivedPayload,
    cutoff: i64,
) -> Result<Option<Value>> {
    let rows = sqlx::query(
        "WITH turns AS (
          SELECT a.msg_id,MIN(b.ts) AS delivered FROM messages b
          JOIN messages a ON a.msg_id=b.reply_anchor_id AND a.msg_id<b.msg_id
            AND a.chat_id=b.chat_id AND a.chat_type=b.chat_type
          WHERE b.sender_pid='self' AND b.chat_id=?1 AND b.chat_type=?2
            AND a.sender_pid=?3 AND a.sender_bot=0 AND b.msg_id<?4 AND b.msg_id<=?5
            AND b.ts BETWEEN ?6-900 AND ?6
          GROUP BY a.msg_id ORDER BY delivered DESC,a.msg_id DESC LIMIT 4
        )
        SELECT t.delivered,EXISTS(SELECT 1 FROM events e WHERE e.kind='DecisionMade'
              AND e.ts BETWEEN t.delivered-180 AND t.delivered AND json_valid(e.payload)
              AND json_extract(e.payload,'$.anchor_msg_id')=t.msg_id
              AND json_extract(e.payload,'$.reply_mode')='retort'
              AND json_extract(e.payload,'$.action')='reply'
              AND json_extract(e.payload,'$.mood')='angry') AS angry
        FROM turns t ORDER BY delivered DESC,msg_id DESC",
    )
    .bind(&anchor.chat_id)
    .bind(&anchor.chat_type)
    .bind(&anchor.sender_pid)
    .bind(anchor.msg_id)
    .bind(cutoff)
    .bind(anchor.ts)
    .fetch_all(conn)
    .await?;
    let mut heat = 0;
    let mut count = 0;
    let mut elapsed = 0;
    for row in rows {
        if !row.try_get::<bool, _>("angry")? {
            break;
        }
        let age = anchor.ts.saturating_sub(row.try_get("delivered")?);
        if count == 0 {
            elapsed = age;
        }
        heat += (900 - age) * 60 / 900;
        count += 1;
    }
    Ok((heat>0).then(||json!({
        "person_id":anchor.sender_pid, "retorts":count, "seconds_since":elapsed, "tension":heat.min(100)
    })))
}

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
    if let Some(tone) = recent_tone(conn, anchor, cutoff).await? {
        dialogue["recent_tone"] = tone;
    }
    if !only_bot || !anchor.text.trim().is_empty() || anchor.has_image || anchor.reply_to.is_some()
    {
        return Ok(());
    }
    let candidate = conn.query_row(&format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE chat_id=?1 AND chat_type=?2 AND sender_pid=?3 AND sender_bot=0 AND msg_id<?4 AND ts BETWEEN ?5-300 AND ?5 AND (has_image=1 OR length(trim(COALESCE(text,'')))>0) ORDER BY msg_id DESC LIMIT 1"),
        params![anchor.chat_id,anchor.chat_type,anchor.sender_pid,anchor.msg_id,anchor.ts],row_message).await.optional()?;
    let Some(candidate) = candidate else {
        return Ok(());
    };
    if (candidate.has_image && anchor.ts.saturating_sub(candidate.ts) > 180)
        || sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM platform_quote_keys WHERE msg_id=? AND quote_preview IS NOT NULL)",
        )
        .bind(candidate.msg_id)
        .fetch_one(&mut *conn)
        .await?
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
            "meaning":"当前作者补发单独@，参考他在本会话尚未收到回答的上一条发言（文字5分钟内，图片3分钟内）；当前anchor仍是这次@，旧文字不是新的工具或任务授权"});
    }
    Ok(())
}
