//! The model judges tone in context. The host checks attribution, evidence and
//! delivery history only. No phrase in a user's message selects a retort.
use super::{fallback_output, DecisionAction, DecisionOutput};
use crate::{
    context_builder::ReplySnapshot,
    engagement::{Audience, Continuity, Evidence, Intent, Level, PolicyTrace, ReplyMode},
    event::MessageReceivedPayload,
    state::MoodValue,
};
use std::path::Path;

const TURN_SECS: i64 = 60;

/// A reply immediately followed by the same person's turn is eligible for
/// immediate *assessment*. It does not grant tool or reply authorization.
pub(crate) async fn follows_reply(path: &Path, msg: &MessageReceivedPayload) -> bool {
    if msg.chat_type != "group"
        || msg.sender_bot
        || msg.reply_to.is_some()
        || (msg.text.trim().is_empty() && !msg.has_image)
    {
        return false;
    }
    let Ok(mut conn) = crate::db::connect(path).await else {
        return false;
    };
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM messages reply JOIN messages source ON source.msg_id=reply.reply_anchor_id
         WHERE reply.msg_id=(SELECT msg_id FROM messages WHERE chat_type=?1 AND chat_id=?2 AND msg_id<?3 ORDER BY msg_id DESC LIMIT 1)
         AND reply.sender_pid='self' AND reply.ts BETWEEN ?4 AND ?5
         AND source.chat_type=?1 AND source.chat_id=?2 AND source.sender_pid=?6)",
    )
    .bind(&msg.chat_type).bind(&msg.chat_id).bind(msg.msg_id)
    .bind(msg.ts.saturating_sub(TURN_SECS)).bind(msg.ts).bind(&msg.sender_pid)
    .fetch_one(&mut *conn).await.unwrap_or(false)
}

fn addressed(msg: &MessageReceivedPayload, s: &ReplySnapshot, ids: &[i64]) -> bool {
    let quoted_self = s
        .quoted_messages
        .first()
        .is_some_and(|q| q.person_id == "self");
    if !s.dialogue["unverified_quote"].is_null()
        || ((msg.reply_to.is_some() || !s.quoted_messages.is_empty()) && !quoted_self)
        || (!s.anchor.mentions.is_empty() && s.addressing["explicit_target"] != "bot")
    {
        return false;
    }
    if let Some(source) = s.dialogue["attention_request"].get("source") {
        return s.addressing["explicit_target"] == "bot"
            && source["person_id"] == msg.sender_pid
            && source["text_truncated"] == false
            && source["reply_to_external_id"].is_null()
            && source["msg_id"]
                .as_i64()
                .is_some_and(|id| id < msg.msg_id && ids.contains(&id))
            && source["ts"]
                .as_i64()
                .is_some_and(|t| (0..=TURN_SECS).contains(&msg.ts.saturating_sub(t)));
    }
    let previous = &s.dialogue["last_reply_to_sender"];
    s.addressing["explicit_target"] == "bot"
        || quoted_self
        || msg.text.trim_start().starts_with("云团")
        || (previous["msg_id"]
            .as_i64()
            .is_some_and(|id| ids.contains(&id))
            && previous["ts"]
                .as_i64()
                .is_some_and(|t| (0..=TURN_SECS).contains(&msg.ts.saturating_sub(t))))
}

// Count only delivered retorts. In particular a superseded first half of a
// split turn never spends the sender's allowance. Independent of prompt size.
async fn already_sent(path: &Path, msg: &MessageReceivedPayload) -> anyhow::Result<bool> {
    let mut conn = crate::db::connect(path).await?;
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM messages b JOIN messages a ON a.msg_id=b.reply_anchor_id
         WHERE b.chat_type=?1 AND b.chat_id=?2 AND b.sender_pid='self' AND b.ts>=?3
           AND a.chat_type=?1 AND a.chat_id=?2 AND a.sender_pid=?4 AND a.msg_id<?5
           AND EXISTS(SELECT 1 FROM events e WHERE e.kind='DecisionMade' AND e.ts>=?3
               AND json_valid(e.payload) AND json_extract(e.payload,'$.anchor_msg_id')=a.msg_id
               AND json_extract(e.payload,'$.reply_mode')='retort' AND json_extract(e.payload,'$.action')='reply'))"
    ).bind(&msg.chat_type).bind(&msg.chat_id).bind(msg.ts.saturating_sub(TURN_SECS))
     .bind(&msg.sender_pid).bind(msg.msg_id).fetch_one(&mut *conn).await?)
}

pub(super) async fn apply(
    path: &Path,
    out: &mut DecisionOutput,
    trace: &mut PolicyTrace,
    msg: &MessageReceivedPayload,
    snapshot: &ReplySnapshot,
) -> bool {
    if out.reply_mode != ReplyMode::Retort {
        if out.action == DecisionAction::Ignore
            && (out.mood == MoodValue::Angry
                || out
                    .assessment
                    .as_ref()
                    .is_some_and(|a| a.intent == Intent::Stop)
                || matches!(
                    out.silence_reason.as_deref(),
                    Some("stop" | "abuse" | "spam")
                ))
        {
            *out = DecisionOutput {
                assessment: out.assessment.take(),
                reason: std::mem::take(&mut out.reason),
                silence_reason: out.silence_reason.take(),
                mood: out.mood,
                ..fallback_output()
            };
            trace.participation = Some("silent".into());
            return true;
        }
        return false;
    }
    let eligible = out.action == DecisionAction::Reply
        && trace.suggested_action == "reply"
        && trace.evidence_valid == Some(true)
        && snapshot.delivery_task.is_none()
        && snapshot.execution_request.is_none()
        && snapshot.execution_results.is_empty()
        && !msg.sender_bot
        && msg.sender_pid != "self"
        && out.silence_reason.is_none()
        && out.assessment.as_ref().is_some_and(|a| {
            a.audience == Audience::Bot
                && a.confidence == Level::High
                && !matches!(a.intent, Intent::Stop | Intent::Acknowledgment)
                && a.continuity != Continuity::Closing
                && !matches!(a.evidence, Evidence::Missing | Evidence::Conflicting)
                && addressed(msg, snapshot, &a.evidence_msg_ids)
        });
    let reason = if !eligible {
        Some("回怼缺少明确指向或有效依据，或对方已经结束交流")
    } else if already_sent(path, msg).await.unwrap_or(true) {
        Some("刚刚已回怼过该成员或无法核实发送记录，不继续争执")
    } else {
        None
    };
    // A retort is text only, never a vehicle for an unrelated model side effect.
    *out = DecisionOutput {
        action: if reason.is_some() {
            DecisionAction::Ignore
        } else {
            DecisionAction::Reply
        },
        reply_mode: ReplyMode::Retort,
        assessment: out.assessment.take(),
        mood: out.mood,
        reason: reason
            .map(str::to_owned)
            .unwrap_or_else(|| std::mem::take(&mut out.reason)),
        ..fallback_output()
    };
    trace.participation = Some(if reason.is_some() { "silent" } else { "social" }.into());
    trace.notes.push(
        reason
            .unwrap_or("模型结合语境选择回怼，限定为本轮一次短答")
            .into(),
    );
    true
}

/// Anger belongs to the current conversation, including a targetless batch.
pub(crate) fn local_only(out: &DecisionOutput) -> bool {
    out.mood == MoodValue::Angry || out.reply_mode == ReplyMode::Retort
}
