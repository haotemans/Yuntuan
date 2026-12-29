//! Read-only administrative projection. A capability's owner, its protocol
//! requirements, execution outcome and transport receipt are separate facts.
use crate::{
    platform::{self, Capability, PlatformStatus},
    skills::SkillRegistry,
    tools::Registry,
};
use anyhow::{ensure, Result};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::{Connection, Row, SqliteConnection};
use std::collections::BTreeMap;
use yuantuan_plugin_api::PluginCategory;

mod activity;

#[derive(Default, Serialize)]
struct Counts {
    succeeded: i64,
    failed: i64,
    pending: i64,
    unknown: i64,
}

impl Counts {
    fn add(&mut self, state: &str, count: i64) {
        match state {
            "succeeded" => self.succeeded += count,
            "failed" | "rejected" => self.failed += count,
            "started" | "ready" | "queued" | "sending" => self.pending += count,
            _ => self.unknown += count,
        }
    }
}

#[derive(Serialize)]
struct Channel {
    id: &'static str,
    state: &'static str,
    declared: Option<&'static [Capability]>,
    incoming: i64,
    replies: i64,
    turns: i64,
    response: activity::Response,
    calls: Counts,
    deliveries: Counts,
}

impl Channel {
    fn new(id: &'static str) -> Self {
        Self {
            id,
            state: "unknown",
            declared: platform::declared(id).map(|spec| spec.capabilities),
            incoming: 0,
            replies: 0,
            turns: 0,
            response: activity::Response::default(),
            calls: Counts::default(),
            deliveries: Counts::default(),
        }
    }
}

fn route(chat: &str) -> &'static str {
    platform::channel(chat).map_or("unassigned", |spec| spec.id)
}

fn book<'a>(books: &'a mut BTreeMap<&'static str, Channel>, chat: &str) -> &'a mut Channel {
    let id = route(chat);
    books.entry(id).or_insert_with(|| Channel::new(id))
}

// Only registered implementations are inventory. A stale catalog row cannot
// resurrect an uninstalled plugin. Never project scope IDs or a fake actor.
async fn inventory(
    c: &mut SqliteConnection,
    tools: &Registry,
    skills: &SkillRegistry,
) -> Result<Vec<Value>> {
    let mut switches = BTreeMap::new();
    for r in sqlx::query("SELECT name,kind,enabled,scopes FROM capability_catalog")
        .fetch_all(&mut *c)
        .await?
    {
        let scopes: String = r.try_get("scopes")?;
        let enabled: bool = r.try_get("enabled")?;
        let active = serde_json::from_str::<Vec<String>>(&scopes)
            .map(|s| (enabled, !s.is_empty()))
            .unwrap_or((false, true));
        switches.insert(
            (
                r.try_get::<String, _>("kind")?,
                r.try_get::<String, _>("name")?,
            ),
            active,
        );
    }
    let mut items = Vec::new();
    let mut add = |kind: &str, name: &str, category: PluginCategory, required: &[Capability]| {
        let (enabled, scoped) = switches
            .get(&(kind.to_owned(), name.to_owned()))
            .copied()
            .unwrap_or((true, false));
        items.push(json!({"kind":kind,"name":name,"category":category,
            "requires":required,"enabled":enabled,"scoped":scoped}));
    };
    let mut names = tools.names();
    names.sort_unstable();
    for name in names {
        if let Some(t) = tools.get(name) {
            add("tool", name, t.category(), t.required_capabilities());
        }
    }
    let mut names = skills.names();
    names.sort_unstable();
    for name in names {
        if let Some(s) = skills.get(name) {
            add("skill", name, s.category(), s.required_capabilities());
        }
    }
    Ok(items)
}

// Both halves of a handoff must refer to the same task revision. Files can
// exist without a send request. Empty receipts are not confirmations.
const HANDOFFS: &str = "
WITH touched AS (
    SELECT task_id, revision FROM task_outbox WHERE updated_at BETWEEN ?1 AND ?2
    UNION
    SELECT task_id, task_revision FROM task_artifacts WHERE created_at BETWEEN ?1 AND ?2
)
SELECT k.task_id, k.revision, t.chat_id, count(a.artifact_id) AS files,
       max(coalesce(o.updated_at,0),coalesce(max(a.created_at),0)) AS ts,
       CASE WHEN o.state IS NULL THEN 'none'
            WHEN o.state='sent' AND length(trim(o.receipt))>0 THEN 'succeeded'
            WHEN o.state='failed' THEN 'failed'
            WHEN o.state IN ('queued','ready','sending') THEN 'pending'
            ELSE 'unknown' END AS delivery
FROM touched k JOIN tasks t USING(task_id)
LEFT JOIN task_outbox o ON o.task_id=k.task_id AND o.revision=k.revision
LEFT JOIN task_artifacts a ON a.task_id=k.task_id AND a.task_revision=k.revision
GROUP BY k.task_id,k.revision ORDER BY ts DESC,k.task_id,k.revision DESC LIMIT 12";

/// No chat IDs, actor IDs, generated text, model inputs, plugin arguments,
/// account names, raw receipts or file paths leave this boundary.
pub async fn snapshot(
    conn: &mut SqliteConnection,
    tools: &Registry,
    skills: &SkillRegistry,
    statuses: Vec<PlatformStatus>,
    days: i64,
    now: i64,
) -> Result<Value> {
    ensure!(matches!(days, 1 | 7 | 30), "账本仅支持 1、7 或 30 天");
    let start = now.saturating_sub(days * 86_400).saturating_add(1);
    let mut tx = conn.begin().await?;
    let items = inventory(&mut tx, tools, skills).await?;
    let mut books = BTreeMap::new();
    for status in statuses {
        let mut entry = Channel::new(status.id);
        entry.state = status.state;
        books.insert(status.id, entry);
    }
    let mut own = Counts::default();
    let mut unclassified = Counts::default();
    // Join the original contract, never the current registration of the same name.
    let calls=sqlx::query(
        "WITH calls AS (
            SELECT category, chat_id, state FROM capability_invocations
             WHERE kind='skill' AND started_at BETWEEN ?1 AND ?2
            UNION ALL
            SELECT json_extract(d.definition_json,'$.category'), t.chat_id, coalesce(nullif(d.status,'started'),i.state)
            FROM task_invocations i JOIN tasks t ON t.task_id=i.task_id
            LEFT JOIN tool_invocation_records d ON d.invocation_id=i.id AND d.task_id=i.task_id AND d.revision=i.revision
              AND json_extract(d.definition_json,'$.name')=i.tool_name
            WHERE i.started_at BETWEEN ?1 AND ?2
        ) SELECT category,chat_id,state,count(*) AS n FROM calls GROUP BY category,chat_id,state"
    ).bind(start).bind(now).fetch_all(&mut *tx).await?;
    for row in calls {
        let counts = match row.try_get::<Option<&str>, _>("category")? {
            Some("core") => &mut own,
            Some("channel") => &mut book(&mut books, row.try_get("chat_id")?).calls,
            _ => &mut unclassified,
        };
        counts.add(row.try_get("state")?, row.try_get("n")?);
    }
    for row in sqlx::query(
        "SELECT m.chat_id,
            count(*) FILTER (WHERE m.sender_pid!='self' AND m.sender_bot=0) AS incoming,
            count(*) FILTER (WHERE m.sender_pid='self' AND m.reply_anchor_id IS NOT NULL) AS replies
         FROM messages m WHERE m.ts BETWEEN ?1 AND ?2 GROUP BY m.chat_id",
    )
    .bind(start)
    .bind(now)
    .fetch_all(&mut *tx)
    .await?
    {
        let channel = book(&mut books, row.try_get("chat_id")?);
        channel.incoming += row.try_get::<i64, _>("incoming")?;
        channel.replies += row.try_get::<i64, _>("replies")?;
    }
    activity::first_replies(&mut tx, &mut books, start, now).await?;
    for row in sqlx::query(
        "SELECT t.chat_id, CASE
            WHEN o.state='sent' AND length(trim(o.receipt))>0 THEN 'succeeded'
            WHEN o.state IN ('ready','queued','sending','failed') THEN o.state ELSE 'unknown' END AS outcome,
            COUNT(*) AS n FROM task_outbox o JOIN tasks t USING(task_id)
            WHERE o.updated_at BETWEEN ?1 AND ?2 GROUP BY t.chat_id, outcome"
    ).bind(start).bind(now).fetch_all(&mut *tx).await? {
        book(&mut books, row.try_get("chat_id")?).deliveries.add(row.try_get("outcome")?,row.try_get("n")?);
    }
    let usage = activity::usage(&mut tx, start, now).await?;
    // A full token budget alone does not establish a provider length stop.
    let (recovered, unresolved, chat_ok, chat_failed): (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE decision='recovered'), count(*) FILTER (WHERE decision='failed'),
                count(*) FILTER (WHERE chat='true'), count(*) FILTER (WHERE chat='false')
         FROM (SELECT CASE WHEN kind='DecisionMade' AND json_valid(payload)
                        THEN json_extract(payload,'$.policy.length_recovery') END AS decision,
                      CASE WHEN kind='ChatLengthRecovery' AND json_valid(payload)
                        THEN json_type(payload,'$.recovered') END AS chat
               FROM events WHERE ts BETWEEN ?1 AND ?2 AND (kind='ChatLengthRecovery'
                     OR (kind='DecisionMade' AND instr(payload,'length_recovery')>0)))"
    ).bind(start).bind(now).fetch_one(&mut *tx).await?;
    let metrics = sqlx::query(&format!(
        "SELECT (SELECT count(*) FROM llm_call_metrics WHERE created_at BETWEEN ?1 AND ?2) AS timed,
            (SELECT count(*) FROM self_memories s WHERE s.status='active' AND {}) AS memories,
            (SELECT count(*) FROM self_memories s WHERE s.status='pending' AND {}) AS pending_memories,
            (SELECT count(*) FROM task_artifacts WHERE state='ready' AND created_at BETWEEN ?1 AND ?2) AS files,
            (SELECT count(*) FROM message_images i JOIN messages m USING(msg_id)
              WHERE i.status='ready' AND i.content_hash IS NOT NULL AND i.meme_id IS NULL AND json_valid(i.observation)
                AND m.sender_pid!='self' AND m.sender_bot=0 AND i.observed_at BETWEEN ?1 AND ?2) AS images,
            (SELECT count(*) FROM message_images i JOIN messages m USING(msg_id)
              WHERE i.status='failed' AND i.meme_id IS NULL AND m.sender_pid!='self' AND m.sender_bot=0
                AND i.observed_at BETWEEN ?1 AND ?2) AS failed_images,
            (SELECT count(*) FROM events WHERE kind='RuntimeFailure' AND ts BETWEEN ?1 AND ?2
              AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$.stage') END='image_review') AS failed_reviews,
            (SELECT count(*) FROM image_reviews i JOIN messages m ON m.msg_id=i.review_msg_id
              WHERE m.ts BETWEEN ?1 AND ?2) AS reviews",
        crate::memory::library::VISIBLE,
        crate::memory::library::VISIBLE
    )).bind(start).bind(now).fetch_one(&mut *tx).await?;
    let mut handoffs = Vec::new();
    for r in sqlx::query(HANDOFFS)
        .bind(start)
        .bind(now)
        .fetch_all(&mut *tx)
        .await?
    {
        handoffs.push(json!({"task_id":r.try_get::<&str,_>("task_id")?,
            "revision":r.try_get::<i64,_>("revision")?, "ts":r.try_get::<i64,_>("ts")?,
            "channel":route(r.try_get("chat_id")?),"files":r.try_get::<i64,_>("files")?,
            "delivery":r.try_get::<&str,_>("delivery")?}));
    }
    tx.commit().await?;
    Ok(json!({"from":start,"to":now,"days":days,"inventory":items,
        "self":{"calls":own,"models":usage.total(),"usage":usage,"timed":metrics.try_get::<i64,_>("timed")?,
          "truncation":{"recovered":recovered,"failed":unresolved},
          "chat_truncation":{"recovered":chat_ok,"failed":chat_failed},
          "memories":metrics.try_get::<i64,_>("memories")?,"pending_memories":metrics.try_get::<i64,_>("pending_memories")?,
          "files":metrics.try_get::<i64,_>("files")?,"images":metrics.try_get::<i64,_>("images")?,
          "failed_images":metrics.try_get::<i64,_>("failed_images")?,"failed_reviews":metrics.try_get::<i64,_>("failed_reviews")?,
          "reviews":metrics.try_get::<i64,_>("reviews")?},
        "channels":books.into_values().collect::<Vec<_>>(),
        "unclassified":unclassified,"handoffs":handoffs}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, SqliteExt};

    #[tokio::test]
    async fn usage_and_first_replies_have_separate_clocks_and_no_double_counts() -> Result<()> {
        let mut c = db::Connection::open_in_memory().await?;
        db::migrate(&mut c).await?;
        c.execute_batch(r#"
            INSERT INTO llm_usage(ts,role,model,total_tokens) VALUES
              (13600,'decision','private-model',900),(13601,'decision','private-model',50),
              (99900,'bot_chat','private-model',10),(99901,'agent_exec','private-model',30),
              (100000,'old-role','private-model',20),(100001,'bot_chat','private-model',900);
            INSERT INTO llm_call_metrics(chat_id,anchor_msg_id,role,provider,model,elapsed_ms,queue_ms,created_at)
            VALUES ('42',10,'chat','private-host','private-model',5,1,99900);
            INSERT OR IGNORE INTO persons(person_id,first_seen,last_seen) VALUES ('p',1,1),('self',1,1);
            INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,ts,at_me,reply_anchor_id) VALUES
              (1,'42','group','p',13550,0,NULL),(2,'42','group','self',13600,0,1),
              (3,'42','group','self',13601,0,1),
              (4,'42','group','p',13600,1,NULL),(5,'42','group','self',13603,0,4),
              (6,'42','group','self',13605,0,4),
              (7,'42','group','p',90000,1,NULL),(8,'42','group','self',90008,0,7),
              (9,'42','group','p',99900,0,NULL),(10,'42','group','self',99920,0,9),
              (11,'42','group','p',99990,1,NULL),(12,'42','private','self',99993,0,11),
              (13,'43','group','self',99994,0,11),(14,'42','group','self',100001,0,11);
            INSERT INTO events(kind,payload,ts) VALUES
              ('RuntimeFailure','{"stage":"image_review","code":"timeout"}',99999),
              ('DecisionMade','{"policy":{"length_recovery":"recovered"}}',99999),
              ('DecisionMade','{"policy":{"length_recovery":"failed"}}',99999),
              ('DecisionMade','{"policy":{"length_recovery":"failed"}}',13600),
              ('DecisionMade','{"policy":{"length_recovery":"other"}}',99999),
              ('DecisionMade','{"retries":1}',99999),
              ('ChatLengthRecovery','{"recovered":true}',13601),
              ('ChatLengthRecovery','{"recovered":true}',99995),
              ('ChatLengthRecovery','{"recovered":false}',100000),
              ('ChatLengthRecovery','{"recovered":false}',13600),
              ('ChatLengthRecovery','{"recovered":"false"}',99994),
              ('ChatLengthRecovery','{"recovered":0}',99994),
              ('ChatLengthRecovery','{',99994),
              ('RuntimeFailure','{"stage":"chat"}',99998);
            PRAGMA query_only=ON;
        "#).await?;
        let view = snapshot(&mut c, &Registry::new(), &SkillRegistry::new(), vec![], 1, 100000).await?;
        let own = &view["self"];
        assert_eq!(own["models"], 4);
        assert_eq!(own["usage"], json!({"decision":1,"chat":1,"agent":1,"other":1,"tokens":110}));
        assert_eq!(own["timed"], 1);
        assert_eq!(own["truncation"], json!({"recovered":1,"failed":1}));
        assert_eq!(own["chat_truncation"], json!({"recovered":2,"failed":1}));
        assert_eq!(own["failed_reviews"], 1);
        assert!(!view.to_string().contains("private-"));
        let channel = view["channels"].as_array().unwrap().iter().find(|r| r["id"]=="onebot").unwrap();
        assert_eq!(channel["turns"], 3);
        assert_eq!(channel["replies"], 7);
        assert_eq!(channel["response"]["addressed"], json!({"count":2,"median_secs":5.5,"p90_secs":8}));
        assert_eq!(channel["response"]["other"]["count"], 1);
        assert_eq!(channel["response"]["other"]["p90_secs"], 20);
        Ok(())
    }

    #[tokio::test]
    async fn upgrade_and_projection_keep_owners_destinations_and_receipts_independent() -> Result<()>
    {
        let mut c = db::Connection::open_in_memory().await?;
        db::migrate(&mut c).await?;
        c.execute_batch(
            r#"
            ALTER TABLE capability_invocations DROP COLUMN category;
            PRAGMA user_version=35;
            INSERT INTO capability_invocations(name,kind,actor,chat_type,chat_id,state,started_at)
            VALUES ('swap','skill','secret','group','42','succeeded',99001);
        "#,
        )
        .await?;
        db::migrate(&mut c).await?;
        db::migrate(&mut c).await?;
        c.execute_batch(r#"
            INSERT INTO capability_invocations(name,kind,actor,chat_type,chat_id,state,started_at,category) VALUES
              ('swap','skill','secret','group','42','failed',99992,'channel'),
              ('swap','skill','secret','group','42','succeeded',99993,'core'),
              ('swap','skill','secret','group','42','started',13600,'core'),
              ('swap','skill','secret','group','42','unknown',100001,'core'),
              ('swap','skill','secret','group','no_route_secret','unknown',13601,'channel');
            INSERT INTO capability_catalog(name,kind,description,schema_json,scopes,updated_at)
              VALUES ('removed','skill','secret','{}','["group:secret"]',100000);
            INSERT INTO tasks(task_id,goal,state,budget_max_calls,created_by_pid,chat_id,created_at)
              VALUES ('t','secret','finished',4,'secret','qq-official_group_123_secret',98100);
            INSERT INTO task_invocations(id,task_id,revision,tool_name,args,state,started_at) VALUES
              ('a','t',1,'same','{}','succeeded',98200),
              ('b','t',2,'same','{}','succeeded',98300),
              ('c','t',3,'same','{}','succeeded',98400);
            INSERT INTO tool_invocation_records(invocation_id,task_id,revision,call_id,protocol,definition_json,status)
              VALUES ('a','t',1,'id1','native','{"name":"same","category":"core"}','succeeded'),
                ('b','t',2,'id2','json','{"name":"same","category":"channel"}','unknown'),
                ('c','t',3,'id3','json','{"name":"different","category":"core"}','succeeded');
            INSERT INTO task_artifacts(artifact_id,task_id,task_revision,source_key,storage_key,original_name,
                media_type,size_bytes,sha256,created_by,created_at) VALUES
              ('file','t',1,'secret','secret','secret','text/plain',10,hex(zeroblob(32)),'secret',98400);
            INSERT INTO task_outbox(task_id,revision,text,state,receipt,updated_at) VALUES
              ('t',2,'secret','sent','secret',98500),('t',3,'secret','sent','  ',98600),
              ('t',4,'secret','sending',NULL,98700);
            INSERT OR IGNORE INTO persons(person_id,first_seen,last_seen) VALUES ('p',1,1),('self',1,1);
            INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,ts,sender_bot,reply_anchor_id) VALUES
              (90,'42','group','p',99900,0,NULL),(91,'42','group','self',99910,1,90),
              (92,'42','group','p',99911,1,NULL),(93,'42','group','self',99912,1,NULL);
            PRAGMA query_only=ON;
        "#).await?;
        let tools = Registry::new();
        let skills = SkillRegistry::new();
        let status = PlatformStatus {
            id: "onebot",
            state: "offline",
            account: Some("secret".into()),
            detail: Some("secret".into()),
        };
        let view = snapshot(&mut c, &tools, &skills, vec![status], 1, 100000).await?;
        assert!(!view.to_string().contains("secret"));
        assert_eq!(view["inventory"], json!([]));
        assert_eq!(
            view["self"]["calls"],
            json!({"succeeded":2,"failed":0,"pending":0,"unknown":0})
        );
        assert_eq!(view["unclassified"]["succeeded"], 2);
        let channels = view["channels"].as_array().unwrap();
        let channel = |id: &str| channels.iter().find(|x| x["id"] == id).unwrap();
        let one = channel("onebot");
        assert_eq!(one["calls"]["failed"], 1);
        assert_eq!(one["incoming"], 1);
        assert_eq!(one["replies"], 1);
        assert_eq!(one["state"], "offline");
        assert!(one["declared"]
            .as_array()
            .unwrap()
            .contains(&json!("group_moderation")));
        assert!(channel("unassigned")["declared"].is_null());
        assert_eq!(channel("unassigned")["calls"]["unknown"], 1);
        let qq = channel("qq_official");
        assert_eq!(qq["calls"]["unknown"], 1);
        assert_eq!(
            qq["deliveries"],
            json!({"succeeded":1,"failed":0,"pending":1,"unknown":1})
        );
        assert_eq!(view["self"]["files"], 1);
        let rows = &view["handoffs"];
        assert_eq!(rows[0]["delivery"], "pending");
        assert_eq!(rows[1]["delivery"], "unknown");
        assert_eq!(rows[2]["delivery"], "succeeded");
        assert_eq!(rows[2]["files"], 0);
        assert_eq!(rows[3]["delivery"], "none");
        assert_eq!(rows[3]["files"], 1);
        assert_eq!(
            snapshot(&mut c, &tools, &skills, vec![], 7, 100000).await?["self"]["calls"]["pending"],
            1
        );
        assert!(snapshot(&mut c, &tools, &skills, vec![], 0, 100000)
            .await
            .is_err());
        Ok(())
    }
}
