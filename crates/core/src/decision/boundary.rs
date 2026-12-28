//! A rebuke can end one exchange without setting the mood of the whole room.
use super::{fallback_output, DecisionAction, DecisionOutput};
use crate::context_builder::ReplySnapshot;
use crate::engagement::{Audience, Evidence, Level, PolicyTrace, ReplyMode};
use crate::event::MessageReceivedPayload;
use crate::state::MoodValue;
use serde_json::Value;
use std::path::Path;

pub(crate) const TURN_SECS: i64 = 60;

// Match the entire utterance, never a substring in a question, negation or quote.
pub(crate) fn is_rebuke(text: &str) -> bool {
    let text = text
        .trim()
        .trim_end_matches(['。', '！', '!', '？', '?', '~', '～', '…']);
    let text = text.strip_prefix("云团").map_or(text, |rest| {
        rest.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, '，' | ',' | '、'))
    });
    let text = text.strip_suffix(['吧', '啊', '啦']).unwrap_or(text).trim();
    matches!(
        text,
        "闭嘴"
            | "住嘴"
            | "你闭嘴"
            | "你住嘴"
            | "给我闭嘴"
            | "你给我闭嘴"
            | "闭上你的嘴"
            | "请闭嘴"
            | "请你闭嘴"
            | "能不能闭嘴"
            | "你能不能闭嘴"
            | "能不能请你闭嘴"
            | "你能不能给我闭嘴"
    )
}

/// An untagged retort only gets the direct lane when it immediately follows
/// our actual reply to this person. Unrelated group speech stays in the batch.
pub(crate) async fn follows_reply(path: &Path, msg: &MessageReceivedPayload) -> bool {
    if msg.chat_type != "group" || msg.has_image || msg.reply_to.is_some() || !is_rebuke(&msg.text)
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
    .bind(&msg.chat_type)
    .bind(&msg.chat_id)
    .bind(msg.msg_id)
    .bind(msg.ts.saturating_sub(TURN_SECS))
    .bind(msg.ts)
    .bind(&msg.sender_pid)
    .fetch_one(&mut *conn)
    .await
    .unwrap_or(false)
}

/// Omit old commands from optional background only. Keep attribution, actual
/// replies, requested quotes, the current attention source and pending input.
pub(crate) fn background_dialogue(snapshot: &ReplySnapshot) -> Value {
    let mut dialogue = snapshot.dialogue.clone();
    if let Some(rows) = dialogue["group_recent_replies"].as_array_mut() {
        for row in rows {
            if row["source_anchor"]["text"].as_str().is_some_and(is_rebuke) {
                if let Some(object) = row.as_object_mut() {
                    object.remove("source_anchor");
                }
            }
        }
    }
    dialogue
}

pub(crate) fn attention_source(snapshot: &ReplySnapshot) -> Option<i64> {
    let source = &snapshot.dialogue["attention_request"]["source"];
    if source["person_id"] != snapshot.anchor.person_id
        || source["text_truncated"] != false
        || source["has_image"] != false
        || !source["reply_to_external_id"].is_null()
        || !is_rebuke(source["text"].as_str()?)
    {
        return None;
    }
    let id = source["msg_id"].as_i64()?;
    let age = snapshot.anchor.ts.saturating_sub(source["ts"].as_i64()?);
    (id < snapshot.anchor.msg_id && (0..=TURN_SECS).contains(&age)).then_some(id)
}

/// Only an evidenced, directed first turn gets a short textual response.
/// A real repeat is determined by the sender's history, not the classifier's
/// novelty estimate (a bare @ can be the second half of a single turn).
pub(super) fn apply(
    out: &mut DecisionOutput,
    trace: &mut PolicyTrace,
    msg: &MessageReceivedPayload,
    snapshot: &ReplySnapshot,
    direct_lane: bool,
) -> bool {
    if snapshot.delivery_task.is_some()
        || snapshot.execution_request.is_some()
        || !snapshot.execution_results.is_empty()
        || msg.sender_bot
        || msg.sender_pid == "self"
        || msg.has_image
        || snapshot.anchor.text_truncated
    {
        return false;
    }
    let source_id = if is_rebuke(&msg.text) {
        msg.msg_id
    } else if msg.at_me && msg.text.trim().is_empty() {
        let Some(id) = attention_source(snapshot) else {
            return false;
        };
        id
    } else {
        return false;
    };
    let quote_self = snapshot
        .quoted_messages
        .first()
        .is_some_and(|q| q.person_id == "self");
    let recent_reply = snapshot.dialogue["last_reply_to_sender"]["ts"]
        .as_i64()
        .is_some_and(|ts| (0..=TURN_SECS).contains(&msg.ts.saturating_sub(ts)));
    let named = msg.text.trim_start().starts_with("云团");
    let addressed = (snapshot.addressing["explicit_target"] == "bot"
        || (snapshot.anchor.mentions.is_empty() && (quote_self || named || recent_reply)))
        && (msg.reply_to.is_none() || quote_self)
        && (snapshot.quoted_messages.is_empty() || quote_self)
        && snapshot.dialogue["unverified_quote"].is_null();
    let respond = direct_lane
        && addressed
        && !snapshot.repeated_rebuke
        && !matches!(
            out.silence_reason.as_deref(),
            Some("spam" | "abuse" | "other_target")
        )
        && matches!(trace.suggested_action.as_str(), "reply" | "ignore")
        && trace.evidence_valid == Some(true)
        && out.assessment.as_ref().is_some_and(|a| {
            a.audience == Audience::Bot
                && a.confidence != Level::Low
                && !matches!(a.evidence, Evidence::Missing | Evidence::Conflicting)
                && a.evidence_msg_ids.contains(&source_id)
        });
    let reason = if respond {
        "当面被喝止，简短表达一次不满，情绪仅限本轮"
    } else if snapshot.repeated_rebuke {
        "同一人短时间内重复喝止，不追着回应"
    } else {
        "缺少明确指向或有效依据，不主动承接呵斥"
    };
    // Discard *all* proposed side effects, even on the silent path.
    *out = DecisionOutput {
        assessment: out.assessment.take(),
        reason: reason.into(),
        ..fallback_output()
    };
    if respond {
        out.action = DecisionAction::Reply;
        out.reply_mode = ReplyMode::Social;
        out.mood = MoodValue::Angry;
        out.pushback = true;
    }
    trace.participation = Some(if respond { "social" } else { "silent" }.into());
    trace.notes.push(reason.into());
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_standalone_rebukes_are_candidates() {
        for text in [
            "闭嘴",
            "请你闭嘴。",
            "云团，你给我闭嘴！",
            "能不能请你闭嘴？",
            "住嘴吧",
        ] {
            assert!(is_rebuke(text), "{text}");
        }
        for text in [
            "别闭嘴",
            "请不要再回复了",
            "别说了",
            "他说让你闭嘴",
            "“闭嘴”怎么翻译？",
            "小李，闭嘴",
            "闭嘴，别再回复我",
            "闭嘴后执行任务",
        ] {
            assert!(!is_rebuke(text), "{text}");
        }
    }
}
