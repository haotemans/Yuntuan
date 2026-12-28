//! 任务列表与任务流水（tasks / task_events 时序）。

use crate::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use yuantuan_core::agent::artifacts;
use yuantuan_core::db::params;
use yuantuan_core::db::SqliteExt;

#[derive(Deserialize)]
pub struct TasksQuery {
    state: Option<String>,
    limit: Option<i64>,
    task_id: Option<String>,
    kind: Option<String>,
    page: Option<i64>,
}

pub async fn list(
    State(state): State<AppState>,
    Query(q): Query<TasksQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let kind = q.kind.as_deref().unwrap_or("agent");
    if !["all", "agent", "skill", "workspace"].contains(&kind) || q.page.is_some_and(|p| p < 1) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"执行类型或页码无效"})),
        ));
    }
    let filter = q.state.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let mut conn = state.open_db().await.map_err(|_| err("数据库打开失败"))?;
    let mut tx = conn
        .transaction()
        .await
        .map_err(|_| err("读取执行记录失败"))?;
    let predicate=" WHERE (?1 IS NULL OR state=?1) AND (?2 IS NULL OR task_id=?2) AND (?3='all' OR execution_kind=?3)";
    let total: i64 = sqlx::query_scalar(&format!(
        "{EXECUTIONS} SELECT COUNT(*) FROM executions{predicate}"
    ))
    .bind(filter)
    .bind(&q.task_id)
    .bind(kind)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| err("读取执行数量失败"))?;
    let limit = q.limit.unwrap_or(50).clamp(1, 500);
    let page = q.page.unwrap_or(1).min((total - 1).max(0) / limit + 1);
    let rows=sqlx::query(&format!("{EXECUTIONS} SELECT * FROM executions{predicate} ORDER BY created_at DESC,task_id DESC LIMIT ?4 OFFSET ?5"))
        .bind(filter).bind(&q.task_id).bind(kind).bind(limit).bind((page-1)*limit)
        .fetch_all(&mut *tx).await.map_err(|_|err("读取执行列表失败"))?;
    let rows = rows
        .iter()
        .map(task_row)
        .collect::<sqlx::Result<Vec<_>>>()
        .map_err(|_| err("执行记录格式无效"))?;
    tx.commit().await.map_err(|_| err("读取执行记录失败"))?;
    Ok(Json(
        json!({"tasks":rows,"total":total,"page":page,"page_size":limit,"has_more":page*limit<total,
            "workspace":crate::workbench_api::availability(&state)}),
    ))
}

// Read-only projection: existing skill receipts are never rewritten as Agent tasks.
const EXECUTIONS:&str="WITH executions AS (
 SELECT task_id,goal,state,budget_max_calls,used_calls,created_by_pid,chat_id,created_at,finished_at,
 CASE WHEN created_by_pid='admin:workspace' THEN 'workspace' ELSE 'agent' END AS execution_kind,
 NULL AS skill_name,NULL AS skill_state FROM tasks
 UNION ALL
 SELECT 'skill_'||id,name,
 CASE WHEN state='succeeded' THEN 'finished' WHEN state IN ('failed','rejected') THEN 'failed'
      WHEN state='cancelled' THEN 'archived'
      WHEN state='started' AND finished_at IS NULL AND started_at>unixepoch()-600 THEN 'running' ELSE 'unknown' END,
 1,1,actor,chat_id,started_at,finished_at,'skill',name,state
 FROM capability_invocations WHERE kind='skill')";

fn task_row(r: &sqlx::sqlite::SqliteRow) -> sqlx::Result<Value> {
    Ok(json!({
        "task_id": r.try_get::<String, _>(0)?,
        "goal": r.try_get::<String, _>(1)?,
        "state": r.try_get::<String, _>(2)?,
        "budget_max_calls": r.try_get::<i64, _>(3)?,
        "used_calls": r.try_get::<i64, _>(4)?,
        "created_by_pid": r.try_get::<String, _>(5)?,
        "chat_id": r.try_get::<String, _>(6)?,
        "created_at": r.try_get::<i64, _>(7)?,
        "finished_at": r.try_get::<Option<i64>, _>(8)?,
        "execution_kind":r.try_get::<String,_>("execution_kind")?,
        "skill_name":r.try_get::<Option<String>,_>("skill_name")?,
        "skill_state":r.try_get::<Option<String>,_>("skill_state")?,
    }))
}

pub async fn events(
    State(state): State<AppState>,
    Path(task_id): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mut conn = state
        .open_db()
        .await
        .map_err(|e| err(&format!("数据库打开失败: {e}")))?;
    if let Some(id) = skill_id(&task_id) {
        let row = skill_receipt(&mut conn, id).await?.ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({"error":"技能执行记录不存在"})),
            )
        })?;
        let mut items = vec![
            json!({"id":format!("skill_{id}_start"),"seq":1,"kind":"skill_started","ts":row["started_at"],"payload":{"skill":row["name"],"actor":row["actor"],"chat_id":row["chat_id"],"chat_type":row["chat_type"],"anchor_id":row["anchor_id"]}}),
        ];
        if row["finished_at"].is_number() {
            items.push(json!({"id":format!("skill_{id}_end"),"seq":2,"kind":"skill_receipt","ts":row["finished_at"],"payload":{"skill":row["name"],"state":row["state"],"summary":row["summary"]}}));
        }
        return Ok(Json(
            json!({"events":items,"execution_kind":"skill","receipt_projection":true}),
        ));
    }
    let exists: Option<i64> = conn
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE task_id = ?1",
            params![task_id],
            |r| r.try_get(0),
        )
        .await
        .ok();
    if exists.unwrap_or(0) == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("任务 {task_id} 不存在") })),
        ));
    }
    let mut stmt = conn
        .prepare("SELECT id, seq, kind, payload, ts FROM task_events WHERE task_id = ?1 ORDER BY seq ASC").await
        .map_err(|e| err(&format!("查询失败: {e}")))?;
    let rows = stmt
        .query_map(params![task_id], |r| {
            let payload_raw: Option<String> = r.try_get(3)?;
            let mut payload = payload_raw.and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .unwrap_or(Value::Null);
            if let Some(fields) = payload.as_object_mut() {
                // Old tool events contain host paths. Show only the count in the timeline.
                if let Some(Value::Array(paths)) = fields.remove("artifacts") {
                    fields.insert("artifact_count".into(), json!(paths.len()));
                }
            }
            Ok(json!({
                "id": r.try_get::<i64, _>(0)?,
                "seq": r.try_get::<i64, _>(1)?,
                "kind": r.try_get::<String, _>(2)?,
                "payload": payload,
                "ts": r.try_get::<i64, _>(4)?,
            }))
        }).await
        .map_err(|e| err(&format!("查询失败: {e}")))?;
    let items: Vec<Value> = rows.filter_map(|r| r.ok()).collect();
    Ok(Json(json!({ "events": items })))
}

// Limit simultaneous hashing and file reads, including during slow imports.
static FILE_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

fn file_slot() -> Result<tokio::sync::SemaphorePermit<'static>, (StatusCode, Json<Value>)> {
    FILE_SLOTS.try_acquire().map_err(|_| (
        StatusCode::TOO_MANY_REQUESTS, Json(json!({"error":"正在处理其他附件，请稍后再试"}))
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SaveArtifact {
    revision: i64,
    source_index: usize,
}

pub async fn save_artifact(
    State(state): State<AppState>, Path(task): Path<String>, Json(input): Json<SaveArtifact>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let permit = file_slot()?;
    // Finish publishing or cleaning up even if the browser disconnects during commit.
    let id = tokio::spawn(async move {
        let _permit = permit;
        artifacts::import(&state.db_path, &task, input.revision, input.source_index).await
    }).await.map_err(|_| err("保存任务附件失败"))?.map_err(|_| (
        StatusCode::CONFLICT,
        Json(json!({"error":"无法保存。请刷新任务，检查原附件是否仍可用、总大小是否超过 30 MiB。"}))
    ))?;
    Ok(Json(json!({"artifact_id":id})))
}

pub async fn download_artifact(
    State(state): State<AppState>, Path((task, id)): Path<(String, String)>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<Value>)> {
    let _permit = file_slot()?;
    let (name, bytes) = artifacts::download(&state.db_path, &task, &id).await.map_err(|_| (
        StatusCode::NOT_FOUND, Json(json!({"error":"成果不存在或未通过完整性校验"}))
    ))?;
    // Serve as an attachment. Keep unfamiliar extensions out of the suggested name.
    let safe_name = match name.rsplit_once('.') {
        Some((_, "png" | "gif" | "jpg" | "jpeg" | "webp" | "mp4" | "pdf" | "txt" | "md"
            | "json" | "csv" | "tsv" | "xlsx" | "pptx" | "docx" | "zip")) => name,
        _ => format!("{id}.bin"),
    };
    let filename: String = safe_name.bytes().map(|b| format!("%{b:02X}")).collect();
    Ok(([
        ("Content-Type", "application/octet-stream".to_owned()),
        ("Content-Disposition", format!("attachment; filename*=UTF-8''{filename}")),
        ("Cache-Control", "private, no-store".to_owned()),
        ("X-Content-Type-Options", "nosniff".to_owned()),
    ], bytes))
}

pub(crate) fn skill_id(id: &str) -> Option<i64> {
    let n = id.strip_prefix("skill_")?.parse::<i64>().ok()?;
    (n > 0 && id == format!("skill_{n}")).then_some(n)
}

pub(crate) async fn skill_receipt(
    conn: &mut sqlx::SqliteConnection,
    id: i64,
) -> Result<Option<Value>, (StatusCode, Json<Value>)> {
    let row = sqlx::query("SELECT * FROM capability_invocations WHERE id=? AND kind='skill'")
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(|_| err("读取技能回执失败"))?;
    row.map(|r|->sqlx::Result<Value>{
        let summary=r.try_get::<Option<String>,_>("summary")?.map(|s|if yuantuan_core::consolidation::is_sensitive(&s){"敏感内容已隐藏".into()}else{s.chars().take(4000).collect::<String>()});
        Ok(json!({"id":id,"name":r.try_get::<String,_>("name")?,"state":r.try_get::<String,_>("state")?,"actor":r.try_get::<String,_>("actor")?,"chat_id":r.try_get::<String,_>("chat_id")?,"chat_type":r.try_get::<String,_>("chat_type")?,"anchor_id":r.try_get::<Option<i64>,_>("anchor_id")?,"started_at":r.try_get::<i64,_>("started_at")?,"finished_at":r.try_get::<Option<i64>,_>("finished_at")?,"summary":summary}))
    }).transpose().map_err(|_|err("技能回执格式无效"))
}

fn err(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": msg })),
    )
}
