//! 仪表盘：今日收发 / 今日 Decision 调用 / 活跃任务 / 运行秒数 / adapter 连接状态 / 当前 mood。

use crate::AppState;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;

#[derive(Default, Deserialize)]
pub struct DashboardQuery {
    utc_offset_minutes: Option<i64>,
}

pub async fn dashboard(
    State(state): State<AppState>,
    Query(query): Query<DashboardQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    let mut conn = state
        .open_db()
        .await
        .map_err(|e| err(&format!("数据库打开失败: {e}")))?;
    let offset = query.utc_offset_minutes.unwrap_or(480);
    if !(-840..=840).contains(&offset) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"时区偏移无效"})),
        ));
    }
    // All counters and hour buckets share a single snapshot and caller's day.
    // Never substitute zero for a failed SQL query.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let start = (now + offset * 60).div_euclid(86400) * 86400 - offset * 60;
    let end = start + 86400;
    let mut tx = sqlx::Connection::begin(&mut *conn)
        .await
        .map_err(query_error)?;
    let hours = sqlx::query(
        "SELECT (ts-?1)/3600 AS hour,
        SUM(CASE WHEN sender_pid<>'self' THEN 1 ELSE 0 END) AS received,
        SUM(CASE WHEN sender_pid='self' THEN 1 ELSE 0 END) AS sent
        FROM messages WHERE ts>=?1 AND ts<?2 GROUP BY hour ORDER BY hour",
    )
    .bind(start)
    .bind(end)
    .fetch_all(&mut *tx)
    .await
    .map_err(query_error)?;
    let mut hour_series = vec![json!({"in":0,"out":0}); 24];
    let (mut received, mut sent) = (0_i64, 0_i64);
    for row in hours {
        let hour: i64 = row.try_get("hour").map_err(query_error)?;
        let input: i64 = row.try_get("received").map_err(query_error)?;
        let output: i64 = row.try_get("sent").map_err(query_error)?;
        if (0..24).contains(&hour) {
            hour_series[hour as usize] = json!({"in":input,"out":output});
            received += input;
            sent += output;
        }
    }
    let decision_calls: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM events WHERE kind='DecisionMade' AND ts>=? AND ts<?",
    )
    .bind(start)
    .bind(end)
    .fetch_one(&mut *tx)
    .await
    .map_err(query_error)?;
    let active_tasks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE state='running'")
        .fetch_one(&mut *tx)
        .await
        .map_err(query_error)?;
    let usage=sqlx::query("SELECT COALESCE(SUM(CASE WHEN ts>=?1 AND ts<?2 THEN total_tokens ELSE 0 END),0) AS tokens_today,
        COALESCE(SUM(CASE WHEN ts>=?1 AND ts<?2 THEN prompt_tokens ELSE 0 END),0) AS input_today,
        COALESCE(SUM(CASE WHEN ts>=?1 AND ts<?2 THEN completion_tokens ELSE 0 END),0) AS output_today,
        COUNT(CASE WHEN ts>=?1 AND ts<?2 THEN 1 END) AS calls_today,
        COALESCE(SUM(total_tokens),0) AS tokens_total,COALESCE(SUM(prompt_tokens),0) AS input_total,
        COALESCE(SUM(completion_tokens),0) AS output_total,COUNT(*) AS calls_total FROM llm_usage")
        .bind(start).bind(end).fetch_one(&mut *tx).await.map_err(query_error)?;
    tx.commit().await.map_err(query_error)?;
    drop(conn);

    // 进程资源占用（sysinfo 跨平台；每次请求新建 System 代价可接受——仪表盘刷新率低）
    let (mem_rss_bytes, mem_total_bytes, cpu_percent) = sys_info();

    Ok(Json(json!({
        "messages_in_today": received,
        "messages_out_today": sent,
        "decision_calls_today": decision_calls,
        "active_tasks": active_tasks,
        "tokens_today": usage.try_get::<i64,_>("tokens_today").map_err(query_error)?,
        "tokens_in_today": usage.try_get::<i64,_>("input_today").map_err(query_error)?,
        "tokens_out_today": usage.try_get::<i64,_>("output_today").map_err(query_error)?,
        "llm_calls_today": usage.try_get::<i64,_>("calls_today").map_err(query_error)?,
        "tokens_total": usage.try_get::<i64,_>("tokens_total").map_err(query_error)?,
        "tokens_in_total": usage.try_get::<i64,_>("input_total").map_err(query_error)?,
        "tokens_out_total": usage.try_get::<i64,_>("output_total").map_err(query_error)?,
        "llm_calls_total": usage.try_get::<i64,_>("calls_total").map_err(query_error)?,
        "hour_series":hour_series,"day_start":start,"day_end":end,"utc_offset_minutes":offset,
        "sampled_at":now,
        "uptime_secs": state.started.elapsed().as_secs(),
        "adapter_connected": (state.extras.adapter_connected)(),
        "platforms":(state.extras.platform_status)(),
        "mood": state.extras.mood.get().as_str(),
        "mem_rss_bytes": mem_rss_bytes,
        "mem_total_bytes": mem_total_bytes,
        "cpu_percent": cpu_percent,
    })))
}

fn query_error(error: sqlx::Error) -> (StatusCode, Json<serde_json::Value>) {
    tracing::warn!(%error,"总览统计读取失败");
    err("运行统计暂时不可用，请重试")
}

/// 本进程 RSS / 系统总内存 / 本进程 CPU 占用率（0-100，跨核归一）。
/// CPU% 需要两次采样间的 delta，所以 System 用静态共享实例（每次调用 refresh 增量）；
/// 首次调用返回 0.0 属正常（无基准）。
fn sys_info() -> (u64, u64, f32) {
    use std::sync::Mutex;
    use sysinfo::{Pid, ProcessesToUpdate, System};
    static SYS: Mutex<Option<System>> = Mutex::new(None);
    let mut guard = match SYS.lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    let sys = guard.get_or_insert_with(System::new);
    let pid = Pid::from_u32(std::process::id());
    sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
    sys.refresh_memory();
    let rss = sys.process(pid).map(|p| p.memory()).unwrap_or(0);
    let cpu = sys.process(pid).map(|p| p.cpu_usage()).unwrap_or(0.0);
    (rss, sys.total_memory(), cpu)
}

fn err(msg: &str) -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": msg })),
    )
}
