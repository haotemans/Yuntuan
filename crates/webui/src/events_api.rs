//! Decision trace / 事件流：events 表过滤 + 倒序分页。

use crate::AppState;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use yuantuan_core::db::SqliteExt;

#[derive(Deserialize)]
pub struct EventsQuery {
    kind: Option<String>,
    chat_id: Option<String>,
    limit: Option<i64>,
    before_id: Option<i64>,
    from_ts: Option<i64>,
    until_ts: Option<i64>,
}

pub async fn list(
    State(state): State<AppState>,
    Query(q): Query<EventsQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if matches!((q.from_ts, q.until_ts), (Some(start), Some(end)) if start >= end) {
        return Err((StatusCode::BAD_REQUEST, Json(json!({"error":"日期范围无效"}))));
    }
    let mut conn = state
        .open_db()
        .await
        .map_err(|e| err(&format!("数据库打开失败: {e}")))?;
    let limit = q.limit.unwrap_or(50).clamp(1, 500);
    let mut sql = String::from("SELECT id, kind, payload, ts FROM events WHERE 1=1");
    let mut binds: Vec<yuantuan_core::db::Value> = Vec::new();
    if let Some(k) = q.kind.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        binds.push((k.to_string()).into());
        sql += &format!(" AND kind = ?{}", binds.len());
    }
    if let Some(c) = q
        .chat_id
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
    {
        // payload JSON 内联匹配（chat_id 字段）
        binds.push((format!("%\"chat_id\":\"{c}\"%")).into());
        sql += &format!(" AND payload LIKE ?{}", binds.len());
    }
    if let Some(b) = q.before_id {
        binds.push((b).into());
        sql += &format!(" AND id < ?{}", binds.len());
    }
    if let Some(start) = q.from_ts {
        binds.push(start.into());
        sql += &format!(" AND ts >= ?{}", binds.len());
    }
    if let Some(end) = q.until_ts {
        binds.push(end.into());
        sql += &format!(" AND ts < ?{}", binds.len());
    }
    sql += &format!(" ORDER BY id DESC LIMIT ?{}", binds.len() + 1);
    binds.push((limit + 1).into());

    let mut stmt = conn
        .prepare(&sql)
        .await
        .map_err(|e| err(&format!("查询失败: {e}")))?;
    let rows = stmt
        .query_map(yuantuan_core::db::params_from_iter(binds), row_json)
        .await
        .map_err(|e| err(&format!("查询失败: {e}")))?;
    let mut items: Vec<Value> = rows.filter_map(|r| r.ok()).collect();
    drop(stmt);
    let has_more = items.len() > limit as usize;
    items.truncate(limit as usize);
    attach_timing(&mut conn, &mut items)
        .await
        .map_err(|_| err("读取响应耗时失败"))?;
    Ok(Json(json!({ "events": items, "has_more": has_more })))
}

/// Join once for the visible page. Report observed timestamps, not estimates
/// from the model latency: group polling and delivery can add their own delay.
async fn attach_timing(
    conn: &mut sqlx::SqliteConnection,
    events: &mut [Value],
) -> sqlx::Result<()> {
    let ids: Vec<_> = events
        .iter()
        .filter(|e| e["kind"] == "DecisionMade")
        .filter_map(|e| e["payload"]["anchor_msg_id"].as_i64())
        .filter(|id| *id > 0)
        .collect();
    if ids.is_empty() {
        return Ok(());
    }
    let rows = sqlx::query(
        "SELECT a.msg_id,a.ts,a.chat_id,a.chat_type,
            (SELECT MIN(b.ts) FROM messages b WHERE b.reply_anchor_id=a.msg_id AND b.msg_id>a.msg_id
               AND b.chat_id=a.chat_id AND b.chat_type=a.chat_type AND b.sender_pid='self') AS delivered,
            SUM(c.elapsed_ms) FILTER (WHERE c.role='chat') AS chat_ms,
            MAX(c.elapsed_ms) FILTER (WHERE c.role='chat') AS longest_chat_ms,
            SUM(c.elapsed_ms) FILTER (WHERE c.role='router') AS router_ms,
            MAX(c.queue_ms) AS queue_ms,
            EXISTS(SELECT 1 FROM image_reviews r JOIN messages src ON src.msg_id=r.source_msg_id
                JOIN message_images i ON i.msg_id=src.msg_id AND i.image_index=r.image_index
                WHERE r.review_msg_id=a.msg_id AND r.content_hash=i.content_hash
                AND src.chat_id=a.chat_id AND src.chat_type=a.chat_type AND src.msg_id<=a.msg_id) AS review_saved
         FROM messages a LEFT JOIN llm_call_metrics c ON c.anchor_msg_id=a.msg_id
            AND c.chat_id=a.chat_id AND c.role IN ('router','chat')
         WHERE a.msg_id IN (SELECT value FROM json_each(?)) AND a.sender_pid<>'self' GROUP BY a.msg_id"
    ).bind(json!(ids).to_string()).fetch_all(&mut *conn).await?;
    let mut by_id = std::collections::HashMap::new();
    for row in rows {
        by_id.insert(row.try_get::<i64, _>("msg_id")?, row);
    }
    for event in events.iter_mut() {
        if event["kind"] != "DecisionMade" {
            continue;
        }
        let Some(row) = event["payload"]["anchor_msg_id"]
            .as_i64()
            .and_then(|id| by_id.get(&id))
        else {
            continue;
        };
        let decided = event["ts"].as_i64().unwrap_or(0);
        let p = &mut event["payload"];
        if p["chat_id"] != row.try_get::<&str, _>("chat_id")?
            || p["chat_type"] != row.try_get::<&str, _>("chat_type")?
        {
            continue;
        }
        let start: i64 = row.try_get("ts")?;
        if decided < start || start <= 0 {
            continue;
        }
        let reply: Option<i64> = row.try_get("delivered")?;
        let first = reply
            .filter(|ts| *ts >= decided && p["action"] == "reply")
            .map(|ts| ts - start);
        p["timing"] = json!({
            "to_decision_secs":decided-start,
            "first_reply_secs":first,
            "chat_ms":row.try_get::<Option<i64>,_>("chat_ms")?,
            "longest_chat_ms":row.try_get::<Option<i64>,_>("longest_chat_ms")?,
            "router_ms":row.try_get::<Option<i64>,_>("router_ms")?,
            "queue_ms":row.try_get::<Option<i64>,_>("queue_ms")?,
            "review_saved":row.try_get::<bool,_>("review_saved")?
        });
    }
    attach_receipts(conn, events, &ids).await
}

/// A later decision can reuse an anchor, even within the same second. Join
/// each receipt to its most recent preceding decision, including off-page
/// decisions. Return only counters, booleans and known error codes.
async fn attach_receipts(
    conn: &mut sqlx::SqliteConnection,
    events: &mut [Value],
    ids: &[i64],
) -> sqlx::Result<()> {
    let mut visible = std::collections::HashMap::new();
    for e in events.iter_mut() {
        if e["kind"] == "DecisionMade" && e["payload"]["timing"].is_object() {
            if let Some(id) = e["id"].as_i64() {
                visible.insert(id, e);
            }
        }
    }
    let Some(&first) = visible.keys().min() else { return Ok(()) };
    let rows = sqlx::query(
        "WITH f AS (
            SELECT id,ts,kind,CASE WHEN json_valid(payload) THEN payload END AS p
            FROM events WHERE id>?1 AND kind IN ('RuntimeFailure','ChatLengthRecovery','ImageReviewCompleted')
         )
         SELECT f.ts,f.kind,f.p,
           (SELECT d.id FROM events d WHERE d.id BETWEEN ?1 AND f.id-1 AND d.kind='DecisionMade'
              AND CASE WHEN json_valid(d.payload) THEN json_extract(d.payload,'$.anchor_msg_id') END=a.msg_id
              ORDER BY d.id DESC LIMIT 1) AS decision_id
         FROM f JOIN messages a ON a.msg_id=json_extract(f.p,'$.source_msg_id')
           AND a.chat_id=json_extract(f.p,'$.chat_id') AND a.chat_type=json_extract(f.p,'$.chat_type')
         WHERE a.msg_id IN (SELECT value FROM json_each(?2))
           AND (f.kind!='RuntimeFailure' OR json_extract(f.p,'$.stage')='image_review')
         ORDER BY f.id"
    ).bind(first).bind(json!(ids).to_string()).fetch_all(&mut *conn).await?;
    for row in rows {
        let Some(id) = row.try_get::<Option<i64>, _>("decision_id")? else { continue };
        let Some(e) = visible.get_mut(&id) else { continue };
        if row.try_get::<i64, _>("ts")? < e["ts"].as_i64().unwrap_or(0) {
            continue;
        }
        let Ok(data) = serde_json::from_str::<Value>(row.try_get("p")?) else { continue };
        let p = &mut e["payload"];
        let requested = p["policy"]["review_requested"] == true;
        let saved = p["timing"]["review_saved"] == true;
        match row.try_get::<&str, _>("kind")? {
            "ChatLengthRecovery" if p["action"] == "reply" => {
                if let Some(ok) = data["recovered"].as_bool() {
                    p["timing"]["chat_recovery"] = json!(if ok { "recovered" } else { "failed" });
                }
            }
            "ImageReviewCompleted" if requested && saved => {
                if let (Some(attempts @ 0..=2), Some(ms)) =
                    (data["attempts"].as_u64(), data["elapsed_ms"].as_u64())
                {
                    p["timing"]["review_attempts"] = json!(attempts);
                    p["timing"]["review_ms"] = json!(ms);
                }
            }
            "RuntimeFailure" if requested && !saved => {
                if let Some(code @ ("timeout" | "image_provider" | "image_source" | "image_download"
                    | "image_decode" | "image_storage" | "invalid_observation" | "character_count"))
                    = data["code"].as_str()
                {
                    p["timing"]["review_failure"] = json!(code);
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn row_json(r: &sqlx::sqlite::SqliteRow) -> sqlx::Result<Value> {
    let payload_raw: String = r.try_get(2)?;
    let payload: Value = serde_json::from_str(&payload_raw).unwrap_or(Value::Null);
    Ok(json!({
        "id": r.try_get::<i64, _>(0)?,
        "kind": r.try_get::<String, _>(1)?,
        "payload": payload,
        "ts": r.try_get::<i64, _>(3)?,
    }))
}

fn err(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": msg })),
    )
}

#[derive(Deserialize)]
pub struct DecisionQuery {
    chat_id: Option<String>,
    state: Option<String>,
    limit: Option<i64>,
}

/// Current durable state, independent of lossy trace events. Read-only: viewing
/// an uncertain action cannot authorize retrying it.
pub async fn decision_status(
    State(s): State<AppState>,
    Query(q): Query<DecisionQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    use yuantuan_core::{db::params_from_iter, window};
    if q.state
        .as_deref()
        .is_some_and(|v| !["pending", "deciding", "executing", "uncertain", "failed"].contains(&v))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"未知处理状态"})),
        ));
    }
    let self_qq = s.extras.self_qq.load(std::sync::atomic::Ordering::Relaxed);
    let mut binds: Vec<yuantuan_core::db::Value> = vec![format!("p_{self_qq}").into()];
    let mut filter = String::from(
        "m.sender_pid!='self' AND m.sender_pid!=?1 \
         AND m.sender_pid NOT IN (SELECT alias FROM memory_aliases WHERE person_id='self') \
         AND m.sender_bot=0 \
         AND ((m.processed_at IS NULL AND m.decision_state IN ('pending','deciding','executing')) OR m.decision_state IN ('uncertain','failed'))",
    );
    if let Some(chat) = q
        .chat_id
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        binds.push(chat.to_string().into());
        filter += &format!(" AND m.chat_id=?{}", binds.len());
    }
    let mut c = s.open_db().await.map_err(|e| err(&e.to_string()))?;
    let mut tx = c.transaction().await.map_err(|e| err(&e.to_string()))?;
    let mut stmt=tx.prepare(&format!("SELECT m.decision_state,COUNT(*),SUM(CASE WHEN m.decision_state='pending' AND m.decision_retry_at>unixepoch() THEN 1 ELSE 0 END) FROM messages m WHERE {filter} GROUP BY m.decision_state")).await.map_err(|e|err(&e.to_string()))?;
    let rows = stmt
        .query_map(params_from_iter(binds.clone()), |r| {
            Ok((
                r.try_get::<String, _>(0)?,
                r.try_get::<i64, _>(1)?,
                r.try_get::<i64, _>(2)?,
            ))
        })
        .await
        .map_err(|e| err(&e.to_string()))?
        .collect::<sqlx::Result<Vec<_>>>()
        .map_err(|e| err(&e.to_string()))?;
    drop(stmt);
    let mut counts =
        json!({"pending":0,"deciding":0,"executing":0,"uncertain":0,"failed":0,"retry_waiting":0});
    for (state, count, retry) in rows {
        counts[&state] = json!(count);
        if state == "pending" {
            counts["retry_waiting"] = json!(retry);
        }
    }
    if let Some(state) = q.state {
        binds.push(state.into());
        filter += &format!(" AND m.decision_state=?{}", binds.len());
    }
    let limit = q.limit.unwrap_or(30).clamp(0, 100);
    binds.push(limit.into());
    let mut stmt=tx.prepare(&format!("SELECT m.msg_id,m.chat_type,m.chat_id,m.sender_pid,COALESCE(NULLIF(m.nickname,''),NULLIF(p.display_name,''),m.sender_pid),substr(COALESCE(m.text,''),1,180),m.ts,m.decision_state,m.decision_attempts,m.decision_retry_at,m.decision_error FROM messages m LEFT JOIN persons p ON p.person_id=m.sender_pid WHERE {filter} ORDER BY CASE WHEN m.decision_state IN ('uncertain','failed') THEN 1 ELSE 0 END,m.msg_id LIMIT ?{}",binds.len())).await.map_err(|e|err(&e.to_string()))?;
    let items=stmt.query_map(params_from_iter(binds),|r|Ok(json!({
        "msg_id":r.try_get::<i64,_>(0)?,"chat_type":r.try_get::<String,_>(1)?,"chat_id":r.try_get::<String,_>(2)?,"sender_pid":r.try_get::<String,_>(3)?,"sender_name":r.try_get::<String,_>(4)?,"text":r.try_get::<String,_>(5)?,"ts":r.try_get::<i64,_>(6)?,"state":r.try_get::<String,_>(7)?,"attempts":r.try_get::<i64,_>(8)?,"retry_at":r.try_get::<i64,_>(9)?,"error":r.try_get::<Option<String>,_>(10)?,
    }))).await.map_err(|e|err(&e.to_string()))?.collect::<sqlx::Result<Vec<_>>>().map_err(|e|err(&e.to_string()))?;
    drop(stmt);
    tx.commit().await.map_err(|e| err(&e.to_string()))?;
    let blocked = s
        .extras
        .llm_slot
        .read()
        .unwrap()
        .as_ref()
        .and_then(|g| g.decision_blocked_reason());
    Ok(Json(
        json!({"blocked_reason":blocked,"policy":{"max_failures":window::MAX_FAILURES,"max_pending_age_secs":window::MAX_PENDING_AGE_SECS,"group_interval_secs":window::DEFAULT_POLL_SECS,"periodic_concurrency":window::DEFAULT_PERIODIC_CONCURRENCY,"max_batch_messages":window::MAX_MESSAGES,"max_batch_chars":window::MAX_INPUT_CHARS,"direct_mode":"immediate"},"counts":counts,"messages":items}),
    ))
}
