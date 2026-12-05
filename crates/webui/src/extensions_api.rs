use crate::AppState;
use axum::{extract::State, http::StatusCode, Json};
use serde_json::{json, Value};
type Response = Result<Json<Value>, (StatusCode, Json<Value>)>;
fn error(e: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"error":e.to_string()})),
    )
}
pub async fn inventory(State(s): State<AppState>) -> Response {
    Ok(Json(
        s.extras
            .extensions
            .as_ref()
            .ok_or_else(|| error("自知服务未装配"))?
            .inventory(),
    ))
}
pub async fn action(State(s): State<AppState>, Json(v): Json<Value>) -> Response {
    Ok(Json(
        serde_json::to_value(
            s.extras
                .extensions
                .as_ref()
                .ok_or_else(|| error("自知服务未装配"))?
                .web_action(v)
                .await
                .map_err(error)?,
        )
        .map_err(error)?,
    ))
}
