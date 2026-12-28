//! Authenticated management for the bot's own memories, independent of channel selection.
use crate::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use yuantuan_core::{db::SqliteExt, memory::library};

type Error = (StatusCode, Json<Value>);

fn storage<T>(_: T) -> Error {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({"error":"无法读写云团记忆库"})),
    )
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Filter {
    search: String,
    status: String,
    page: i64,
}

pub async fn list(
    State(state): State<AppState>,
    Query(q): Query<Filter>,
) -> Result<Json<Value>, Error> {
    if !matches!(q.status.as_str(), "" | "pending" | "paused" | "active")
        || q.search.chars().count() > 160
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"筛选条件无效"})),
        ));
    }
    let mut conn = state.open_db().await.map_err(storage)?;
    let mut tx = conn.transaction().await.map_err(storage)?;
    let page = library::list(&mut tx, &q.search, &q.status, q.page)
        .await
        .map_err(storage)?;
    tx.commit().await.map_err(storage)?;
    Ok(Json(page))
}

pub async fn change(
    State(state): State<AppState>,
    Json(change): Json<library::Change>,
) -> Result<Json<Value>, Error> {
    if !change.valid() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"请用 2 至 160 字的单行文字记录，去掉账号、链接或敏感信息"})),
        ));
    }
    let mut conn = state.open_db().await.map_err(storage)?;
    if !library::apply(&mut conn, change).await.map_err(storage)? {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({"error":"记录已变化或不允许此操作，请刷新后重试"})),
        ));
    }
    Ok(Json(json!({"ok":true})))
}
