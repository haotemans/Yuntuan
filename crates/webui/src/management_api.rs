use crate::AppState;
use axum::{extract::State, http::StatusCode, Json};
use serde::Deserialize;
use serde_json::{json, Value};
use yuantuan_core::management::{Action, Caller, Grant, Management};
pub(crate) type Response = Result<Json<Value>, (StatusCode, Json<Value>)>;
pub(crate) fn error(e: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"error":e.to_string()})),
    )
}
pub(crate) fn service(s: &AppState) -> Result<&std::sync::Arc<Management>, (StatusCode, Json<Value>)> {
    s.extras
        .management
        .as_ref()
        .ok_or_else(|| error("机器人管理服务未装配"))
}
pub async fn status(State(s): State<AppState>) -> Response {
    let m = service(&s)?;
    let mut policy = m.policy();
    let config = crate::config_api::read_toml_as_json(&s.extras.config_path)
        .ok_or_else(|| error("无法读取主人配置"))?;
    policy["configured_official_owners"] = config.pointer("/security/qq_official_owners")
        .cloned().unwrap_or_else(|| json!([]));
    policy["connections"] = json!((s.extras.platform_status)().into_iter()
        .filter(|p| matches!(p.id, "onebot" | "qq_official"))
        .map(|p| json!({"id":p.id, "state":p.state, "account":p.account}))
        .collect::<Vec<_>>());
    policy["login_owner"] = json!(crate::qq_login::binding(&s).await);
    policy["configured_owner_qq"] =
        json!(config["security"]["super_admin_qq"].as_u64()
            .filter(|v| *v > 0)
            .map(|v| v.to_string()));
    Ok(Json(
        json!({"policy":policy,"plugins":m.status(&Caller::Webui).map_err(error)?,"history":m.history().await.map_err(error)?}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Permissions {
    grants: Vec<Grant>,
}
pub async fn permissions(State(s): State<AppState>, Json(b): Json<Permissions>) -> Response {
    service(&s)?.set_grants(b.grants).await.map_err(error)?;
    Ok(Json(json!({"ok":true})))
}
pub async fn apply(State(s): State<AppState>, Json(b): Json<Action>) -> Response {
    Ok(Json(
        service(&s)?.apply(&Caller::Webui, b).await.map_err(error)?,
    ))
}
