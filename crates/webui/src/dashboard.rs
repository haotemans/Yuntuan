//! 仪表盘：今日收发 / 今日 Decision 调用 / 活跃任务 / 运行秒数 / adapter 连接状态 / 当前 mood / 近一年 Token 热力图聚合。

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

#[derive(Default, Deserialize)]
pub struct TokenHeatmapQuery {
    utc_offset_minutes: Option<i64>,
    days: Option<i64>,
    model: Option<String>,
}

pub async fn dashboard(
    State(state): State<AppState>,
    Query(query): Query<DashboardQuery>,
) -> DashboardResult<Json<serde_json::Value>> {
    let offset = utc_offset(query.utc_offset_minutes)?;
    let mut conn = state
        .open_db()
        .await
        .map_err(|e| err(&format!("数据库打开失败: {e}")))?;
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

#[derive(Default, Clone, Copy)]
struct UsageBucket {
    tokens: i64,
    input_tokens: i64,
    output_tokens: i64,
    cache_hit_tokens: i64,
    cache_miss_tokens: i64,
    calls: i64,
}

impl UsageBucket {
    fn cache_hit_rate(&self) -> f64 {
        if self.input_tokens > 0 {
            (self.cache_hit_tokens as f64 * 1000.0 / self.input_tokens as f64).round() / 10.0
        } else {
            0.0
        }
    }

    fn cost(&self) -> f64 {
        estimate_cost_usd(self.input_tokens, self.output_tokens, self.cache_hit_tokens)
    }

    fn cell(&self, weekday: i64, p95: i64) -> serde_json::Value {
        json!({
            "weekday": weekday,
            "tokens": self.tokens,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cache_hit_tokens": self.cache_hit_tokens,
            "cache_miss_tokens": self.cache_miss_tokens,
            "cache_hit_rate": self.cache_hit_rate(),
            "calls": self.calls,
            "level": intensity_level(self.tokens, p95),
            "is_peak": self.tokens > 0 && self.tokens >= p95,
            "est_cost_usd": self.cost(),
        })
    }
}

type DashboardResult<T> = Result<T, (StatusCode, Json<serde_json::Value>)>;

fn utc_offset(minutes: Option<i64>) -> DashboardResult<i64> {
    let offset = minutes.unwrap_or(480);
    if !(-840..=840).contains(&offset) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"时区偏移无效"})),
        ));
    }
    Ok(offset)
}

/// 读取同一快照下的模型列表、当地自然日和星期/小时分布。
pub async fn token_heatmap(
    State(state): State<AppState>,
    Query(query): Query<TokenHeatmapQuery>,
) -> DashboardResult<Json<serde_json::Value>> {
    let offset = utc_offset(query.utc_offset_minutes)?;
    let conn = state.open_db().await.map_err(|error| {
        tracing::warn!(%error, "热力图数据库打开失败");
        err("运行统计暂时不可用，请重试")
    })?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    heatmap_at(conn, now, offset, query.days, query.model.as_deref()).await
}

async fn heatmap_at(
    mut conn: yuantuan_core::db::Connection,
    now: i64,
    offset: i64,
    days: Option<i64>,
    model: Option<&str>,
) -> DashboardResult<Json<serde_json::Value>> {
    let days = days.unwrap_or(364).clamp(7, 366);
    let model = model.map(str::trim).filter(|s| !s.is_empty() && *s != "all");
    let offset_secs = offset * 60;
    let today = (now + offset_secs).div_euclid(86400);
    let first_day = today - days + 1;
    let start = first_day * 86400 - offset_secs;
    let end = (today + 1) * 86400 - offset_secs;
    let mut tx = sqlx::Connection::begin(&mut *conn)
        .await
        .map_err(query_error)?;
    let models: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT model FROM llm_usage
         WHERE ts>=?1 AND ts<?2 AND model<>'' ORDER BY model",
    )
    .bind(start)
    .bind(end)
    .fetch_all(&mut *tx)
    .await
    .map_err(query_error)?;

    // 时间戳相对首日午夜计算，保证负时区和跨 Unix 纪元的除法都向下取整。
    // 只插入固定的分桶表达式，查询条件均绑定参数。命中量逐次限于该次输入。
    let mut daily = vec![UsageBucket::default(); days as usize];
    let mut hours = [UsageBucket::default(); 7 * 24];
    for (bucket, output) in [
        ("(ts - ?1) / 86400", daily.as_mut_slice()),
        ("((ts - ?1) / 3600) % 168", hours.as_mut_slice()),
    ] {
        let sql = format!(
            "SELECT {bucket} AS slot,
                    SUM(total_tokens) AS tokens, SUM(prompt_tokens) AS input_tokens,
                    SUM(completion_tokens) AS output_tokens,
                    SUM(MIN(MAX(COALESCE(cache_hit_tokens,0),0),MAX(prompt_tokens,0))) AS hits,
                    COALESCE(SUM(cache_miss_tokens),0) AS misses,
                    COUNT(*) AS calls
             FROM llm_usage
             WHERE ts>=?1 AND ts<?2 AND (?3 IS NULL OR model=?3)
             GROUP BY slot"
        );
        let rows = sqlx::query(&sql)
            .bind(start)
            .bind(end)
            .bind(model)
            .fetch_all(&mut *tx)
            .await
            .map_err(query_error)?;
        for row in rows {
            let slot: i64 = row.try_get("slot").map_err(query_error)?;
            let cell = output
                .get_mut(slot as usize)
                .ok_or_else(|| err("用量时段无效"))?;
            *cell = UsageBucket {
                tokens: row.try_get("tokens").map_err(query_error)?,
                input_tokens: row.try_get("input_tokens").map_err(query_error)?,
                output_tokens: row.try_get("output_tokens").map_err(query_error)?,
                cache_hit_tokens: row.try_get("hits").map_err(query_error)?,
                cache_miss_tokens: row.try_get("misses").map_err(query_error)?,
                calls: row.try_get("calls").map_err(query_error)?,
            };
        }
    }
    tx.commit().await.map_err(query_error)?;
    drop(conn);

    // 查询结果从窗口首日开始，显示时将其轮转为周一 00:00 到周日 23:00。
    hours.rotate_right((first_day + 3).rem_euclid(7) as usize * 24);
    let daily_p95 = percentile_95(&daily);
    let hourly_p95 = percentile_95(&hours);
    let mut total = UsageBucket::default();
    let mut peak_day = String::new();
    let mut peak_day_tokens = 0;
    let mut dates = Vec::with_capacity(daily.len());
    for (index, usage) in daily.iter().enumerate() {
        let day = first_day + index as i64;
        let (y, m, d) = civil_from_days(day);
        let date = format!("{y:04}-{m:02}-{d:02}");
        if usage.tokens > peak_day_tokens {
            peak_day_tokens = usage.tokens;
            peak_day = date.clone();
        }
        total.tokens += usage.tokens;
        total.input_tokens += usage.input_tokens;
        total.output_tokens += usage.output_tokens;
        total.cache_hit_tokens += usage.cache_hit_tokens;
        total.cache_miss_tokens += usage.cache_miss_tokens;
        total.calls += usage.calls;
        let mut cell = usage.cell((day + 3).rem_euclid(7), daily_p95);
        cell["date"] = json!(date);
        dates.push(cell);
    }
    let weekday_hours: Vec<Vec<_>> = hours
        .chunks_exact(24)
        .enumerate()
        .map(|(weekday, row)| {
            row.iter()
                .enumerate()
                .map(|(hour, usage)| {
                    let mut cell = usage.cell(weekday as i64, hourly_p95);
                    cell["hour"] = json!(hour);
                    cell
                })
                .collect()
        })
        .collect();

    Ok(Json(json!({
        "days": days,
        "utc_offset_minutes": offset,
        "model": model.unwrap_or("all"),
        "models": models,
        "summary": {
            "total_tokens": total.tokens,
            "input_tokens": total.input_tokens,
            "output_tokens": total.output_tokens,
            "cache_hit_tokens": total.cache_hit_tokens,
            "cache_miss_tokens": total.cache_miss_tokens,
            "cache_hit_rate": total.cache_hit_rate(),
            "total_calls": total.calls,
            "p95_daily_tokens": daily_p95,
            "p95_hourly_tokens": hourly_p95,
            "peak_day": peak_day,
            "peak_day_tokens": peak_day_tokens,
            "est_cost_usd": total.cost(),
        },
        "daily": dates,
        "weekday_hours": weekday_hours,
    })))
}

/// Howard Hinnant 算法：将 Unix 天数（1970-01-01 为 0）精确转换为公历 (年, 月, 日)。
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year as i32, m as u32, d as u32)
}

fn percentile_95(buckets: &[UsageBucket]) -> i64 {
    let mut values: Vec<_> = buckets
        .iter()
        .map(|v| v.tokens)
        .filter(|&t| t > 0)
        .collect();
    if values.is_empty() {
        return 0;
    }
    values.sort_unstable();
    values[(values.len() * 95).div_ceil(100) - 1]
}

fn intensity_level(value: i64, p95: i64) -> u8 {
    if value <= 0 {
        return 0;
    }
    if p95 > 0 && value >= p95 {
        return 4;
    }
    let ratio = value as f64 / p95.max(1) as f64;
    if ratio < 0.34 {
        1
    } else if ratio < 0.67 {
        2
    } else {
        3
    }
}

/// 估算费用（美元，4 位小数）：非缓存输入 $0.50/1M，缓存命中 $0.10/1M，输出 $2.00/1M。
fn estimate_cost_usd(input_tokens: i64, output_tokens: i64, cache_hit_tokens: i64) -> f64 {
    let hit = cache_hit_tokens.clamp(0, input_tokens.max(0)) as f64;
    let uncached_in = (input_tokens.max(0) as f64) - hit;
    let out = output_tokens.max(0) as f64;
    let cost = (uncached_in * 0.50 + hit * 0.10 + out * 2.00) / 1_000_000.0;
    (cost * 10_000.0).round() / 10_000.0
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

#[cfg(test)]
mod tests {
    use super::*;
    use yuantuan_core::db;

    async fn usage_db() -> db::Connection {
        let mut conn = db::Connection::open_in_memory().await.unwrap();
        db::migrate(&mut conn).await.unwrap();
        conn
    }

    #[tokio::test]
    async fn heatmap_filters_by_local_midnight_and_model_and_groups_matching_weekdays() {
        // 2024-02-22 through leap day, both Thursdays. Include a half-hour zone.
        for offset in [330, -480] {
            let mut conn = usage_db().await;
            let end = 19783_i64 * 86400 - offset * 60;
            let start = end - 8 * 86400;
            sqlx::query(
                "INSERT INTO llm_usage(ts, role, model, prompt_tokens, completion_tokens,
                                       total_tokens, cache_hit_tokens, cache_miss_tokens) VALUES
                 (?1-1, 'chat', 'before', 1, 2, 3, NULL, NULL),
                 (?1, 'chat', 'a', 1000000, 500000, 1500000, 500000, 500000),
                 (?1+1, 'chat', 'b', 10000, 20000, 30000, NULL, NULL),
                 (?2-86400+60, 'chat', 'a', 50000, 10000, 60000, 100000, NULL),
                 (?2-1, 'chat', 'a', 200000, 100000, 300000, NULL, NULL),
                 (?2, 'chat', 'after', 1, 2, 3, NULL, NULL)",
            )
            .bind(start)
            .bind(end)
            .execute(&mut *conn)
            .await
            .unwrap();
            let Json(data) = heatmap_at(conn, end - 1, offset, Some(8), Some(" a "))
                .await
                .unwrap();
            assert_eq!(data["models"], json!(["a", "b"]));
            assert_eq!(data["model"], "a");
            assert_eq!(data["utc_offset_minutes"], offset);
            let summary = &data["summary"];
            assert_eq!(summary["total_calls"], 3);
            assert_eq!(summary["total_tokens"], 1_860_000);
            assert_eq!(summary["cache_hit_tokens"], 550_000);
            assert_eq!(summary["cache_miss_tokens"], 500_000);
            assert_eq!(summary["cache_hit_rate"], 44.0);
            assert_eq!(summary["est_cost_usd"], 1.625);
            assert_eq!(summary["peak_day"], "2024-02-22");
            assert_eq!(summary["p95_daily_tokens"], 1_500_000);
            assert_eq!(summary["p95_hourly_tokens"], 1_560_000);
            let daily = data["daily"].as_array().unwrap();
            assert_eq!(daily.len(), 8);
            assert_eq!(daily[0]["weekday"], 3);
            assert_eq!(daily[0]["is_peak"], true);
            assert_eq!(daily[1]["tokens"], 0);
            assert_eq!(daily[7]["date"], "2024-02-29");
            assert_eq!(daily[7]["tokens"], 360_000);
            let hours = &data["weekday_hours"];
            let midnight = &hours[3][0];
            assert_eq!(midnight["weekday"], 3);
            assert_eq!(midnight["hour"], 0);
            assert_eq!(midnight["tokens"], 1_560_000);
            assert_eq!(midnight["calls"], 2);
            assert_eq!(midnight["input_tokens"], 1_050_000);
            assert_eq!(midnight["output_tokens"], 510_000);
            assert_eq!(midnight["cache_hit_rate"], 52.4);
            assert_eq!(midnight["est_cost_usd"], 1.325);
            assert_eq!(midnight["is_peak"], true);
            assert_eq!(hours[3][23]["tokens"], 300_000);
            assert_eq!(hours[3][23]["is_peak"], false);
        }
    }

    #[tokio::test]
    async fn all_models_include_legacy_rows_and_missing_table_is_not_an_empty_window() {
        let mut conn = usage_db().await;
        sqlx::query(
            "INSERT INTO llm_usage(ts,role,model,prompt_tokens,completion_tokens,total_tokens)
             VALUES (-1,'chat','',40,10,50),(0,'chat','model',60,30,90)",
        )
        .execute(&mut *conn)
        .await
        .unwrap();
        let Json(data) = heatmap_at(conn, 0, 0, Some(7), Some("all")).await.unwrap();
        assert_eq!(data["models"], json!(["model"]));
        assert_eq!(data["summary"]["total_tokens"], 140);
        assert_eq!(data["summary"]["total_calls"], 2);
        assert_eq!(data["summary"]["cache_hit_tokens"], 0);
        assert_eq!(data["weekday_hours"][2][23]["tokens"], 50);
        assert_eq!(data["weekday_hours"][3][0]["tokens"], 90);

        let empty = db::Connection::open_in_memory().await.unwrap();
        let error = heatmap_at(empty, 0, 0, None, None).await.unwrap_err();
        assert_eq!(error.0, StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[tokio::test]
    async fn empty_heatmap_has_fixed_shape_without_phantom_peaks() {
        assert_eq!(utc_offset(None).unwrap(), 480);
        for limit in [-840, 840] {
            assert_eq!(utc_offset(Some(limit)).unwrap(), limit);
            assert_eq!(
                utc_offset(Some(limit + limit.signum())).unwrap_err().0,
                StatusCode::BAD_REQUEST
            );
        }
        for (requested, days, model) in [
            (None, 364, None),
            (Some(-1), 7, Some("  ")),
            (Some(999), 366, Some("all")),
        ] {
            let Json(data) = heatmap_at(usage_db().await, 0, 0, requested, model)
                .await
                .unwrap();
            assert_eq!(data["model"], "all");
            assert_eq!(data["models"], json!([]));
            assert_eq!(data["daily"].as_array().unwrap().len(), days);
            assert_eq!(data["daily"][days - 1]["date"], "1970-01-01");
            assert_eq!(data["summary"]["peak_day"], "");
            assert_eq!(data["summary"]["cache_hit_rate"], 0.0);
            assert_eq!(data["summary"]["est_cost_usd"], 0.0);
            let matrix = data["weekday_hours"].as_array().unwrap();
            assert_eq!(matrix.len(), 7);
            for row in matrix {
                let cells = row.as_array().unwrap();
                assert_eq!(cells.len(), 24);
                assert!(cells.iter().all(|cell| cell["level"] == 0 && cell["is_peak"] == false));
            }
        }
    }

    #[test]
    fn civil_date_conversion_handles_epoch_and_leap_years() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19782), (2024, 2, 29));
        assert_eq!(civil_from_days(20812), (2026, 12, 25));
    }

    #[test]
    fn p95_and_intensity_levels_classify_peaks() {
        let samples: Vec<_> = (0..=20).rev()
            .map(|n| UsageBucket { tokens: n * 5, ..Default::default() })
            .collect();
        let p95 = percentile_95(&samples);
        assert_eq!(p95, 95);
        assert_eq!(intensity_level(0, p95), 0);
        assert_eq!(intensity_level(20, p95), 1);
        assert_eq!(intensity_level(50, p95), 2);
        assert_eq!(intensity_level(85, p95), 3);
        assert_eq!(intensity_level(95, p95), 4);
        assert_eq!(intensity_level(100, p95), 4);
    }

    #[test]
    fn cost_estimation_accounts_for_cache_hits() {
        let cost = estimate_cost_usd(1_000_000, 500_000, 500_000);
        // 0.5M uncached in ($0.25) + 0.5M cache hit ($0.05) + 0.5M out ($1.00) = $1.30
        assert!((cost - 1.30).abs() < 1e-6);
    }
}
