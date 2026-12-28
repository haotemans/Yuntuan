//! Immutable task facts, separate from mutable execution history and channel delivery.
//! Terminal transitions insert into SQLite in the caller's transaction. The file is
//! a retryable, hash-checked projection; a file error must never rerun a task.
mod search;
pub use search::{search, Filter, SearchTool};

use super::artifacts::files;
use crate::db::{self, SqliteExt};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{Row, SqliteConnection};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn clean(input: &str, limit: usize) -> String {
    if crate::consolidation::is_sensitive(input) || input.to_lowercase().contains("cookie:") {
        return "敏感内容已隐藏".into();
    }
    input.chars().take(limit).collect()
}

fn channel(actor: &str, chat: &str) -> &'static str {
    if actor == "admin:workspace" {
        "admin"
    } else if chat == "scheduled" {
        "scheduled"
    } else {
        crate::platform::channel(chat).map_or("unknown", |channel| channel.id)
    }
}

pub async fn deliveries(c: &mut SqliteConnection, task: &str) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT o.revision,o.state,o.receipt,o.updated_at,a.attempted_at,t.created_by_pid,t.chat_id
         FROM task_outbox o LEFT JOIN task_send_attempts a USING(task_id,revision)
         JOIN tasks t USING(task_id)
         WHERE o.task_id=? ORDER BY o.revision DESC LIMIT 64",
    )
    .bind(task)
    .fetch_all(c)
    .await?;
    let mut receipts = Vec::with_capacity(rows.len());
    for r in rows {
        let state: String = r.try_get("state")?;
        let receipt: Option<String> = r.try_get("receipt")?;
        let external = receipt.filter(|s| state == "sent" && !s.trim().is_empty());
        let status = match state.as_str() {
            "sent" if external.is_none() => "unknown",
            "sending" => "unknown",
            _ => &state,
        };
        receipts.push(json!({
            "revision":r.try_get::<i64,_>("revision")?, "state":status,
            "channel":channel(r.try_get("created_by_pid")?, r.try_get("chat_id")?),
            "updated_at":r.try_get::<i64,_>("updated_at")?,
            "attempted_at":r.try_get::<Option<i64>,_>("attempted_at")?,
            "message_id":external,
        }));
    }
    Ok(receipts)
}

async fn facts(c: &mut SqliteConnection, id: &str) -> Result<Option<Value>> {
    let row = sqlx::query(
        "SELECT t.goal,t.created_by_pid,t.chat_id,t.used_calls,t.budget_max_calls,t.created_at,
            COALESCE(t.finished_at,r.updated_at) AS finished_at,COALESCE(r.phase,t.state) AS phase,
            r.revision,r.root_id,r.parent_id,
            r.anchor_id,r.chat_type,r.delivery_state,r.spent_tokens,r.max_tokens,r.final_text,r.stop_reason,b.body
         FROM tasks t LEFT JOIN task_runtime r USING(task_id)
         LEFT JOIN task_brief_versions b ON b.task_id=r.task_id AND b.revision=r.revision
         WHERE t.task_id=? AND COALESCE(r.phase,t.state) IN ('finished','failed','cancelled','unknown')"
    ).bind(id).fetch_optional(&mut *c).await?;
    let Some(r) = row else { return Ok(None) };
    let revision: Option<i64> = r.try_get("revision")?;
    let brief: Value = r
        .try_get::<Option<String>, _>("body")?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or(Value::Null);
    let mut requirements = vec![];
    if let Some(text) = brief["request"]["text"].as_str() {
        requirements.push(json!({"kind":"request","text":clean(text,4000),"message_id":brief["request"]["msg_id"]}));
    }
    for change in brief["changes"].as_array().into_iter().flatten() {
        requirements.push(
            json!({"kind":"amend","text":clean(change["text"].as_str().unwrap_or(""),4000),
            "message_id":change["source"]["msg_id"]}),
        );
    }
    for work in brief["working_context"].as_array().into_iter().flatten() {
        for item in work["conditions"].as_array().into_iter().flatten() {
            requirements.push(
                json!({"kind":"condition","text":clean(item["quote"].as_str().unwrap_or(""),4000),
                "message_id":item["source_msg_id"]}),
            );
        }
    }
    // Never copy arguments, tool payloads, session grants or host paths into an archive.
    let tools = sqlx::query(
        "SELECT i.id,i.tool_name,i.revision,COALESCE(m.status,i.state) AS status
         FROM task_invocations i LEFT JOIN tool_invocation_records m ON m.invocation_id=i.id
         WHERE i.task_id=? ORDER BY i.started_at,i.id LIMIT 128",
    )
    .bind(id)
    .fetch_all(&mut *c)
    .await?;
    let mut calls = vec![];
    for tool in tools {
        calls.push(json!({"receipt_id":tool.try_get::<String,_>("id")?,
            "tool":tool.try_get::<String,_>("tool_name")?,"revision":tool.try_get::<i64,_>("revision")?,
            "status":tool.try_get::<String,_>("status")?}));
    }
    let rows = sqlx::query(
        "SELECT artifact_id,original_name,media_type,task_revision,sha256,size_bytes,parent_artifact_id,created_by
         FROM task_artifacts WHERE task_id=? ORDER BY task_revision,rowid"
    ).bind(id).fetch_all(&mut *c).await?;
    let mut outputs = vec![];
    for f in rows {
        outputs.push(json!({"artifact_id":f.try_get::<String,_>("artifact_id")?,
            "name":f.try_get::<String,_>("original_name")?,"media_type":f.try_get::<String,_>("media_type")?,
            "revision":f.try_get::<i64,_>("task_revision")?,"sha256":f.try_get::<String,_>("sha256")?,
            "size_bytes":f.try_get::<i64,_>("size_bytes")?,"created_by":f.try_get::<String,_>("created_by")?,
            "parent_artifact_id":f.try_get::<Option<String>,_>("parent_artifact_id")?}));
    }
    let goal = clean(r.try_get("goal")?, 4000);
    let state: String = r.try_get("phase")?;
    // Only project explicit terminal fields. Never infer the missing chat type
    // from the task ID or recover instructions from raw tool/event history.
    let legacy = if revision.is_none() {
        let payload: Option<String> = sqlx::query_scalar(
            "SELECT substr(payload,1,65536) FROM task_events
             WHERE task_id=? AND kind=? AND payload IS NOT NULL ORDER BY seq DESC LIMIT 1",
        )
        .bind(id)
        .bind(&state)
        .fetch_optional(&mut *c)
        .await?;
        payload
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(Value::Null)
    } else {
        Value::Null
    };
    let final_text = r
        .try_get::<Option<&str>, _>("final_text")?
        .or_else(|| legacy["final_text"].as_str())
        .unwrap_or("");
    let stop_reason = r
        .try_get::<Option<&str>, _>("stop_reason")?
        .or_else(|| legacy["error"].as_str())
        .unwrap_or("");
    let chat: String = r.try_get("chat_id")?;
    let actor: String = r.try_get("created_by_pid")?;
    let channel = if revision.is_none() {
        "unknown"
    } else {
        channel(&actor, &chat)
    };
    let summary = if state == "finished" {
        clean(final_text, 2000)
    } else {
        String::new()
    };
    Ok(Some(json!({
        "schema_version":1,"task_id":id,"revision":revision,"state":state,
        "root_id":r.try_get::<Option<String>,_>("root_id")?,"parent_id":r.try_get::<Option<String>,_>("parent_id")?,
        "scope":{"actor":actor,"chat_id":chat,"chat_type":r.try_get::<Option<String>,_>("chat_type")?,
            "channel":channel,"admin_only":revision.is_none() || actor=="admin:workspace"},
        "anchor_id":r.try_get::<Option<i64>,_>("anchor_id")?,
        "initial_goal":clean(brief["initial_goal"].as_str().unwrap_or(&goal),4000),"goal":goal,
        "requirements":requirements,"summary":summary,
        "summary_source":if summary.is_empty() {"none"} else if actor=="admin:workspace" {"administrator"} else {"task_result"},
        "stop_reason":clean(stop_reason,1000),
        "budget":{"used_calls":r.try_get::<Option<i64>,_>("used_calls")?,"max_calls":r.try_get::<i64,_>("budget_max_calls")?,
            "reserved_tokens":r.try_get::<Option<i64>,_>("spent_tokens")?,"max_tokens":r.try_get::<Option<i64>,_>("max_tokens")?},
        "calls":calls,"artifacts":outputs,"deliveries":deliveries(c,id).await?,
        "delivery_state":r.try_get::<Option<String>,_>("delivery_state")?,
        "created_at":r.try_get::<i64,_>("created_at")?,"finished_at":r.try_get::<Option<i64>,_>("finished_at")?,
    })))
}

/// Always called inside a writer transaction. A second pass with identical facts is a no-op.
pub(crate) async fn capture(c: &mut SqliteConnection, id: &str) -> Result<()> {
    sqlx::query("DELETE FROM task_archive_queue WHERE task_id=?")
        .bind(id)
        .execute(&mut *c)
        .await?;
    let Some(mut value) = facts(c, id).await? else {
        return Ok(());
    };
    let last: Option<(i64,String)> = sqlx::query_as(
        "SELECT archive_version,fingerprint FROM task_archives WHERE task_id=? ORDER BY archive_version DESC LIMIT 1"
    ).bind(id).fetch_optional(&mut *c).await?;
    let fingerprint = digest(&serde_json::to_vec(&value)?);
    if last.as_ref().is_some_and(|(_, hash)| *hash == fingerprint) {
        return Ok(());
    }
    let version = last.map_or(1, |(v, _)| v + 1);
    let now = super::now_secs();
    value["archive_version"] = json!(version);
    value["archived_at"] = json!(now);
    let document = serde_json::to_string_pretty(&value)?;
    let hash = digest(document.as_bytes());
    let names = value["artifacts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v["name"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    sqlx::query(
        "INSERT INTO task_archives(task_id,archive_version,revision,state,actor,chat_type,chat_id,
            finished_at,created_at,goal,summary,filenames,fingerprint,document,sha256)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(id)
    .bind(version)
    .bind(value["revision"].as_i64().unwrap_or(0))
    .bind(value["state"].as_str())
    .bind(value["scope"]["actor"].as_str())
    .bind(value["scope"]["chat_type"].as_str().unwrap_or("unknown"))
    .bind(value["scope"]["chat_id"].as_str())
    .bind(
        value["finished_at"]
            .as_i64()
            .or_else(|| value["created_at"].as_i64()),
    )
    .bind(now)
    .bind(value["goal"].as_str())
    .bind(value["summary"].as_str())
    .bind(names)
    .bind(fingerprint)
    .bind(document)
    .bind(hash)
    .execute(c)
    .await?;
    Ok(())
}

pub async fn versions(c: &mut SqliteConnection, id: &str) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT archive_version,revision,state,created_at,sha256,file_state,summary,
                json_extract(document,'$.summary_source') AS summary_source
         FROM task_archives WHERE task_id=? ORDER BY archive_version DESC LIMIT 64",
    )
    .bind(id)
    .fetch_all(c)
    .await?;
    let mut result = Vec::new();
    for row in rows {
        result.push(json!({"version":row.try_get::<i64,_>("archive_version")?,
            "revision":row.try_get::<i64,_>("revision")?,"state":row.try_get::<String,_>("state")?,
            "created_at":row.try_get::<i64,_>("created_at")?,"sha256":row.try_get::<String,_>("sha256")?,
            "file_state":row.try_get::<String,_>("file_state")?,"summary":row.try_get::<String,_>("summary")?,
            "summary_source":row.try_get::<Option<String>,_>("summary_source")?}));
    }
    Ok(result)
}

pub async fn export(path: &Path, id: &str, version: i64) -> Result<Vec<u8>> {
    let (body, hash): (String, String) = {
        let mut c = db::connect(path).await?;
        sqlx::query_as(
            "SELECT document,sha256 FROM task_archives WHERE task_id=? AND archive_version=?",
        )
        .bind(id)
        .bind(version)
        .fetch_one(&mut *c)
        .await?
    };
    ensure!(digest(body.as_bytes()) == hash, "归档索引校验失败");
    let root = path.parent().context("数据目录不可用")?.to_owned();
    let task = id.to_string();
    let result = tokio::task::spawn_blocking(move || {
        files::archive(&root, &task, version, body.as_bytes(), true)?;
        Ok::<_, anyhow::Error>(body.into_bytes())
    })
    .await?;
    let mut c = db::connect(path).await?;
    let state = if result.is_ok() { "ready" } else { "blocked" };
    sqlx::query(
        "UPDATE task_archives SET file_state=?,retry_at=unixepoch()+300
         WHERE task_id=? AND archive_version=? AND file_state!=?",
    )
    .bind(state)
    .bind(id)
    .bind(version)
    .bind(state)
    .execute(&mut *c)
    .await?;
    result
}

/// Bounded backfill/recovery. No LLM, channel or Docker calls are made here.
pub async fn sync(path: &Path) -> Result<()> {
    let mut c = db::connect(path).await?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT task_id FROM task_archive_queue ORDER BY queued_at,task_id LIMIT 8",
    )
    .fetch_all(&mut *c)
    .await?;
    for id in ids {
        let mut tx = c.begin_immediate().await?;
        capture(&mut tx, &id).await?;
        tx.commit().await?;
    }
    let pending: Vec<(String, i64)> = sqlx::query_as(
        "SELECT task_id,archive_version FROM task_archives
         WHERE file_state!='ready' AND retry_at<=unixepoch() ORDER BY retry_at LIMIT 8",
    )
    .fetch_all(&mut *c)
    .await?;
    drop(c);
    for (id, version) in pending {
        if export(path, &id, version).await.is_err() {
            let mut c = db::connect(path).await?;
            sqlx::query(
                "UPDATE task_archives SET file_state='blocked',retry_at=unixepoch()+300
                WHERE task_id=? AND archive_version=?",
            )
            .bind(&id)
            .bind(version)
            .execute(&mut *c)
            .await?;
            tracing::warn!(task_id=%id, version, "归档写入或校验失败，保留现有文件");
        }
    }
    Ok(())
}

pub fn spawn(path: PathBuf) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            if let Err(e) = sync(&path).await {
                tracing::warn!(error=%e, "任务归档后台同步失败");
            }
        }
    })
}
