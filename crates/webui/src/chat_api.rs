//! Web 聊天渠道的 HTTP 入口：会话、消息、发送与渠道状态。
//! 渠道逻辑在 yuantuan-adapter-webchat；本层只做鉴权后的参数校验与错误映射。

use crate::AppState;
use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use yuantuan_adapter_webchat::{web_chat_session, WebChat, MAX_TEXT_CHARS, WEB_CHAT_ID};
use yuantuan_core::llm::Role;

type ApiResult = Result<Json<Value>, (StatusCode, Json<Value>)>;

fn error(status: StatusCode, message: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    (status, Json(json!({"error": message.to_string()})))
}

fn channel(state: &AppState) -> Result<&WebChat, (StatusCode, Json<Value>)> {
    state
        .extras
        .web_chat
        .as_ref()
        .ok_or_else(|| error(StatusCode::SERVICE_UNAVAILABLE, "Web 聊天渠道未接入"))
}

fn server_error(e: impl std::fmt::Display) -> (StatusCode, Json<Value>) {
    error(StatusCode::INTERNAL_SERVER_ERROR, e)
}

fn valid_chat_id(chat_id: &str) -> Result<(), (StatusCode, Json<Value>)> {
    if web_chat_session(chat_id).is_some() {
        Ok(())
    } else {
        Err(error(StatusCode::BAD_REQUEST, "会话标识无效"))
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewSession {
    title: Option<String>,
}

pub async fn create_session(
    State(state): State<AppState>,
    body: Option<Json<NewSession>>,
) -> ApiResult {
    let chat = channel(&state)?;
    let title = body.and_then(|Json(body)| body.title);
    let session = chat
        .create_session(title.as_deref())
        .await
        .map_err(|e| error(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(session))
}

pub async fn sessions(State(state): State<AppState>) -> ApiResult {
    let chat = channel(&state)?;
    let sessions = chat.sessions().await.map_err(server_error)?;
    Ok(Json(json!({"sessions": sessions})))
}

#[derive(Deserialize)]
pub struct MessagesQuery {
    chat_id: String,
    after_id: Option<i64>,
    limit: Option<i64>,
}

pub async fn messages(
    State(state): State<AppState>,
    Query(q): Query<MessagesQuery>,
) -> ApiResult {
    valid_chat_id(&q.chat_id)?;
    let chat = channel(&state)?;
    let limit = q.limit.unwrap_or(100).clamp(1, 200);
    let mut items = chat
        .messages(&q.chat_id, q.after_id.unwrap_or(0), limit + 1)
        .await
        .map_err(server_error)?;
    let has_more = items.len() > limit as usize;
    items.truncate(limit as usize);
    Ok(Json(json!({"messages": items, "has_more": has_more})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendBody {
    chat_id: String,
    text: String,
}

pub async fn send(State(state): State<AppState>, Json(body): Json<SendBody>) -> ApiResult {
    valid_chat_id(&body.chat_id)?;
    if body.text.trim().is_empty() {
        return Err(error(StatusCode::BAD_REQUEST, "消息内容不能为空"));
    }
    if body.text.trim().chars().count() > MAX_TEXT_CHARS {
        return Err(error(
            StatusCode::BAD_REQUEST,
            format!("消息内容超过 {MAX_TEXT_CHARS} 字"),
        ));
    }
    let chat = channel(&state)?;
    if !chat
        .session_exists(&body.chat_id)
        .await
        .map_err(server_error)?
    {
        return Err(error(StatusCode::NOT_FOUND, "会话不存在"));
    }
    let msg_id = chat
        .send_user_message(&body.chat_id, &body.text)
        .await
        .map_err(server_error)?;
    Ok(Json(json!({"msg_id": msg_id, "chat_id": body.chat_id})))
}

pub async fn status(State(state): State<AppState>) -> ApiResult {
    let Some(chat) = state.extras.web_chat.as_ref() else {
        return Ok(Json(json!({
            "platform": WEB_CHAT_ID,
            "state": "disabled",
            "model_ready": false,
            "detail": "Web 聊天渠道未接入",
        })));
    };
    let status = chat.status();
    let model_ready = state
        .extras
        .llm_slot
        .read()
        .unwrap()
        .as_ref()
        .is_some_and(|gateway| {
            gateway.role(Role::Decision).is_some() && gateway.role(Role::BotChat).is_some()
        });
    Ok(Json(json!({
        "platform": status.id,
        "state": status.state,
        "model_ready": model_ready,
        "detail": status.detail,
    })))
}

#[derive(Deserialize)]
pub struct MediaQuery {
    token: Option<String>,
}

/// 媒体附件：`<img src>` 无法带自定义头，因此同时接受 Bearer 头与 `token` 查询参数。
pub async fn media(
    State(state): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<MediaQuery>,
    headers: HeaderMap,
) -> Result<Response, (StatusCode, Json<Value>)> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    if !bearer
        .or(q.token.as_deref())
        .is_some_and(|token| state.valid_session(token))
    {
        return Err(error(StatusCode::UNAUTHORIZED, "需要登录"));
    }
    let chat = channel(&state)?;
    let Some((path, mime)) = chat.media(id).await.map_err(server_error)? else {
        return Err(error(StatusCode::NOT_FOUND, "媒体不存在"));
    };
    let bytes = tokio::fs::read(&path).await.map_err(server_error)?;
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "private, max-age=3600".into()),
        ],
        bytes,
    )
        .into_response())
}
