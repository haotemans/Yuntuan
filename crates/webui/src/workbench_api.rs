//! All routes in this module are mounted under require_session. The runtime
//! resolves the actor, volume, file key and revision again for every operation.
use crate::AppState;
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use yuantuan_core::{
    agent::{
        archive,
        workbench::{self, Grant},
    },
    tools::sandbox::{
        browser::Command,
        files::{self, Arguments},
    },
};

type Error = (StatusCode, Json<Value>);
type Reply = Result<([(&'static str, &'static str); 1], Json<Value>), Error>;

fn ok(value: Value) -> Reply {
    Ok(([("Cache-Control", "private, no-store")], Json(value)))
}
fn error(status: StatusCode, msg: &str) -> Error {
    (status, Json(json!({"error":msg})))
}
fn failed(e: anyhow::Error) -> Error {
    // Surface fixed business messages, never a DB, filesystem or Docker diagnostic.
    let text = e.to_string();
    let safe = text.starts_with(|c: char| ('\u{4e00}'..='\u{9fff}').contains(&c))
        && !text.contains(['\\', '/', '\n', '\r'])
        && text.len() <= 360;
    error(
        StatusCode::CONFLICT,
        if safe {
            &text
        } else {
            "当前操作不可用，请检查任务版本和工作区状态"
        },
    )
}

pub(crate) fn availability(s: &AppState) -> Value {
    json!({"files":s.extras.sandbox.enabled && s.extras.tools_registry.get("file.list").is_some(),
        "browser":s.extras.browser.is_some()})
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct New {
    title: String,
}

pub async fn create(State(s): State<AppState>, Json(input): Json<New>) -> Reply {
    let id = workbench::create(&s.db_path, &input.title)
        .await
        .map_err(failed)?;
    ok(json!({"task_id":id,"revision":1}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Finish {
    revision: i64,
    #[serde(default)]
    summary: String,
}

pub async fn finish(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<Finish>,
) -> Reply {
    workbench::finish(&s.db_path, &id, input.revision, &input.summary)
        .await
        .map_err(failed)?;
    ok(json!({"task_id":id,"archived":true}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    revision: i64,
    action: String,
    arguments: Arguments,
}

async fn file(s: AppState, id: String, op: Operation, upload: Option<Vec<u8>>) -> Reply {
    if availability(&s)["files"] != true {
        return Err(error(
            StatusCode::SERVICE_UNAVAILABLE,
            "当前实例没有可用的文件沙箱",
        ));
    }
    let grant = Grant::load(&s.db_path, &id, op.revision, None)
        .await
        .map_err(failed)?;
    let data = files::operate(
        &s.db_path,
        &s.extras.sandbox,
        &grant,
        &op.action,
        op.arguments,
        upload,
    )
    .await
    .map_err(failed)?;
    ok(data)
}

pub async fn operate(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(op): Json<Operation>,
) -> Reply {
    file(s, id, op, None).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Upload {
    revision: i64,
    path: String,
}

pub async fn upload(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<Upload>,
    body: Bytes,
) -> Reply {
    file(
        s,
        id,
        Operation {
            revision: q.revision,
            action: "file.write".into(),
            arguments: Arguments {
                path: q.path,
                ..Default::default()
            },
        },
        Some(body.to_vec()),
    )
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BrowserInput {
    revision: i64,
    ticket: Option<String>,
    command: Command,
}

pub async fn browser(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<BrowserInput>,
) -> Reply {
    let session = headers
        .get(header::AUTHORIZATION)
        .ok_or_else(|| error(StatusCode::UNAUTHORIZED, "请重新登录"))?;
    let grant = Grant::load(&s.db_path, &id, input.revision, None)
        .await
        .map_err(failed)?;
    if let Some(browser) = &s.extras.browser {
        let result = browser
            .admin(
                &grant,
                session.as_bytes(),
                input.ticket.as_deref(),
                input.command,
            )
            .await
            .map_err(failed)?;
        return ok(result);
    }
    if input.command.op == "decline" {
        workbench::resolve_wait(&s.db_path, &grant, false)
            .await
            .map_err(failed)?;
        return ok(json!({"closed":true}));
    }
    Err(error(
        StatusCode::SERVICE_UNAVAILABLE,
        "当前实例没有可用的浏览器镜像",
    ))
}

pub async fn archives(State(s): State<AppState>, Query(filter): Query<archive::Filter>) -> Reply {
    let mut c = s.open_db().await.map_err(failed)?;
    ok(archive::search(&mut c, filter, None)
        .await
        .map_err(failed)?)
}

pub async fn download(
    State(s): State<AppState>,
    Path((id, version)): Path<(String, i64)>,
) -> Result<impl IntoResponse, Error> {
    let bytes = archive::export(&s.db_path, &id, version)
        .await
        .map_err(|_| {
            error(
                StatusCode::NOT_FOUND,
                "归档不存在、写入失败或未通过完整性校验",
            )
        })?;
    Ok((
        [
            ("Content-Type", "application/json; charset=utf-8".to_owned()),
            (
                "Content-Disposition",
                format!("attachment; filename=\"task-{id}-v{version}.json\""),
            ),
            ("Cache-Control", "private, no-store".to_owned()),
            ("X-Content-Type-Options", "nosniff".to_owned()),
        ],
        bytes,
    ))
}
