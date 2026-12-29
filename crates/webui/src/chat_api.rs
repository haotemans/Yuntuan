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
use sqlx::Row;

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
    #[serde(default)]
    text: String,
    image_base64: Option<String>,
    #[serde(default)]
    images_base64: Vec<String>,
}

pub async fn send(State(state): State<AppState>, Json(body): Json<SendBody>) -> ApiResult {
    valid_chat_id(&body.chat_id)?;
    if body.image_base64.is_some() && !body.images_base64.is_empty() {
        return Err(error(StatusCode::BAD_REQUEST, "请使用一种图片输入格式"));
    }
    let mut uploads = body.images_base64;
    if let Some(single) = body.image_base64 {
        uploads.push(single);
    }
    if uploads.len() > 3
        || uploads.iter().map(|s| s.len()).sum::<usize>()
            > (8usize * 1024 * 1024).div_ceil(3) * 4 + 8
    {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "一次最多 3 张图片，合计不超过 8 MiB",
        ));
    }
    if body.text.trim().is_empty() && uploads.is_empty() {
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
    // Decode the entire batch before writing any media or publishing a message.
    let mut images = Vec::new();
    let mut total = 0;
    for raw in uploads {
        let image = yuantuan_adapter_webchat::UploadedImage::parse(raw)
            .await
            .map_err(|e| error(StatusCode::BAD_REQUEST, e))?;
        total += image.source_len();
        if total > 8 * 1024 * 1024 {
            return Err(error(StatusCode::BAD_REQUEST, "图片合计不能超过 8 MiB"));
        }
        images.push(image);
    }
    let msg_id = chat
        .send_user_images(&body.chat_id, &body.text, images)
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
pub struct RuntimeQuery { chat_id: String }

pub async fn runtime(State(state): State<AppState>, Query(q): Query<RuntimeQuery>) -> ApiResult {
    valid_chat_id(&q.chat_id)?;
    let chat = channel(&state)?;
    if !chat.session_exists(&q.chat_id).await.map_err(server_error)? {
        return Err(error(StatusCode::NOT_FOUND,"会话不存在"));
    }
    let choice = yuantuan_core::llm::session::selection(&state.db_path,&q.chat_id).await.map_err(server_error)?;
    let gateway = state.extras.llm_slot.read().unwrap().clone();
    let (models, bindings) = if let Some(gateway) = &gateway {
        let bindings: Vec<Value> = [Role::Decision,Role::BotChat,Role::AgentExec].into_iter().map(|role| {
            let binding = gateway.role(role);
            json!({
                "role":role.public_name(), "provider":binding.map(|b|b.provider.as_str()),
                "model":binding.map(|b|b.model.as_str()),
                "reasoning_effort":binding.and_then(|b|b.reasoning_effort),
            })
        }).collect();
        (gateway.model_catalog(),bindings)
    } else { (vec![],vec![]) };
    let mut c = state.open_db().await.map_err(server_error)?;
    let rows = sqlx::query("SELECT * FROM llm_call_metrics WHERE chat_id=? ORDER BY id DESC LIMIT 50")
        .bind(&q.chat_id).fetch_all(&mut *c).await.map_err(server_error)?;
    let calls: Vec<Value> = rows.iter().map(|r| {
        let elapsed: i64 = r.try_get("elapsed_ms")?;
        let output: Option<i64> = r.try_get("completion_tokens")?;
        Ok(json!({"id":r.try_get::<i64,_>("id")?,"anchor_msg_id":r.try_get::<i64,_>("anchor_msg_id")?,
            "role":r.try_get::<String,_>("role")?,"provider":r.try_get::<String,_>("provider")?,"model":r.try_get::<String,_>("model")?,
            "prompt_tokens":r.try_get::<Option<i64>,_>("prompt_tokens")?,"completion_tokens":output,
            "elapsed_ms":elapsed,"queue_ms":r.try_get::<i64,_>("queue_ms")?,"context_window":r.try_get::<Option<i64>,_>("context_window")?,
            "tokens_per_second":output.filter(|_|elapsed>0).map(|v|v as f64*1000.0/elapsed as f64)}))
    }).collect::<sqlx::Result<_>>().map_err(server_error)?;
    let budget_chars = state.extras.ctx_slot.read().unwrap().budget_chars;
    Ok(Json(json!({"chat_id":q.chat_id,"selection":choice,"models":models,"bindings":bindings,"calls":calls,"context_budget_chars":budget_chars})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModelBody {
    chat_id: String,
    selection: Option<yuantuan_core::llm::session::ChatModel>,
}

pub async fn set_model(State(state): State<AppState>, Json(body): Json<ModelBody>) -> ApiResult {
    valid_chat_id(&body.chat_id)?;
    let chat = channel(&state)?;
    if !chat.session_exists(&body.chat_id).await.map_err(server_error)? {
        return Err(error(StatusCode::NOT_FOUND,"会话不存在"));
    }
    if let Some(choice) = &body.selection {
        let gateway = state.extras.llm_slot.read().unwrap().clone()
            .ok_or_else(||error(StatusCode::CONFLICT,"模型服务未就绪"))?;
        gateway.validate_chat_model(choice).map_err(|e|error(StatusCode::BAD_REQUEST,e))?;
    }
    let mut c = state.open_db().await.map_err(server_error)?;
    if let Some(choice) = &body.selection {
        sqlx::query("INSERT INTO chat_model_settings(chat_id,provider,model,context_window,updated_at) VALUES(?,?,?,?,unixepoch()) ON CONFLICT(chat_id) DO UPDATE SET provider=excluded.provider,model=excluded.model,context_window=excluded.context_window,updated_at=excluded.updated_at")
            .bind(&body.chat_id).bind(&choice.provider).bind(&choice.model).bind(choice.context_window.map(|v|v as i64))
            .execute(&mut *c).await.map_err(server_error)?;
    } else {
        sqlx::query("DELETE FROM chat_model_settings WHERE chat_id=?").bind(&body.chat_id).execute(&mut *c).await.map_err(server_error)?;
    }
    Ok(Json(json!({"ok":true,"chat_id":body.chat_id,"selection":body.selection})))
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
