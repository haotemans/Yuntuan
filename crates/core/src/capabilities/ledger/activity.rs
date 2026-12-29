//! The dashboard counts usage rows. Request timings are optional evidence
//! about an individual turn, never a second source to add to this total.
use super::{route, Channel};
use crate::llm::Role;
use anyhow::Result;
use serde::Serialize;
use sqlx::{Row, SqliteConnection};
use std::collections::BTreeMap;

#[derive(Default, Serialize)]
pub(super) struct Usage {
    decision: i64,
    chat: i64,
    agent: i64,
    other: i64,
    tokens: i64,
}

impl Usage {
    pub(super) fn total(&self) -> i64 {
        self.decision + self.chat + self.agent + self.other
    }
}

pub(super) async fn usage(c: &mut SqliteConnection, start: i64, end: i64) -> Result<Usage> {
    let mut usage = Usage::default();
    for row in sqlx::query(
        "SELECT role, count(*) AS calls, sum(total_tokens) AS tokens
         FROM llm_usage WHERE ts BETWEEN ? AND ? GROUP BY role",
    )
    .bind(start)
    .bind(end)
    .fetch_all(c)
    .await?
    {
        let calls: i64 = row.try_get("calls")?;
        match Role::parse(row.try_get("role")?) {
            Some(Role::Decision) => usage.decision += calls,
            Some(Role::BotChat) => usage.chat += calls,
            Some(Role::AgentExec) => usage.agent += calls,
            None => usage.other += calls,
        }
        usage.tokens += row.try_get::<i64, _>("tokens")?;
    }
    Ok(usage)
}

#[derive(Default, Serialize)]
pub(super) struct Response {
    addressed: Option<Delay>,
    other: Option<Delay>,
}

#[derive(Serialize)]
struct Delay {
    count: usize,
    median_secs: f64,
    p90_secs: i64,
}

fn delay(mut seconds: Vec<i64>) -> Option<Delay> {
    let count = seconds.len();
    if count == 0 {
        return None;
    }
    seconds.sort_unstable();
    Some(Delay {
        count,
        median_secs: (seconds[(count - 1) / 2] as f64 + seconds[count / 2] as f64) / 2.0,
        p90_secs: seconds[(count * 9).div_ceil(10) - 1],
    })
}

// Count a turn only in the window containing its first saved reply. A later
// bubble is still a message, but never restarts the clock. Match the anchor in
// the same chat and type, without assuming all group messages were directed.
pub(super) async fn first_replies(
    c: &mut SqliteConnection,
    books: &mut BTreeMap<&'static str, Channel>,
    start: i64,
    end: i64,
) -> Result<()> {
    let rows = sqlx::query(
        "SELECT a.chat_id, (a.chat_type='private' OR coalesce(a.at_me,0)=1) AS addressed,
                min(b.ts)-a.ts AS seconds
         FROM messages b JOIN messages a ON a.msg_id=b.reply_anchor_id
            AND a.chat_id=b.chat_id AND a.chat_type=b.chat_type
         WHERE b.ts BETWEEN ?1 AND ?2 AND b.sender_pid='self' AND b.msg_id>a.msg_id
           AND a.sender_pid!='self' AND a.sender_bot=0 AND a.ts>0 AND b.ts>=a.ts
           AND (a.ts>=?1 OR NOT EXISTS (
             SELECT 1 FROM messages p WHERE p.reply_anchor_id=a.msg_id AND p.msg_id>a.msg_id
               AND p.sender_pid='self' AND p.chat_id=a.chat_id AND p.chat_type=a.chat_type
               AND p.ts>=a.ts AND p.ts<?1))
         GROUP BY a.msg_id",
    )
    .bind(start)
    .bind(end)
    .fetch_all(c)
    .await?;
    let mut samples = BTreeMap::<_, [Vec<i64>; 2]>::new();
    for row in rows {
        let id = route(row.try_get("chat_id")?);
        let addressed: bool = row.try_get("addressed")?;
        samples.entry(id).or_default()[addressed as usize].push(row.try_get("seconds")?);
    }
    for (id, [other, addressed]) in samples {
        let channel = books.entry(id).or_insert_with(|| Channel::new(id));
        channel.turns = (other.len() + addressed.len()) as i64;
        channel.response = Response {
            addressed: delay(addressed),
            other: delay(other),
        };
    }
    Ok(())
}
