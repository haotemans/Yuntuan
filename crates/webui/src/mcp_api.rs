//! MCP（Phase 3）面板后端：
//! GET  /api/mcp/list          列出 cfg.mcp.servers + 每个 server 的运行状态（含 tools 数量）
//! POST /api/mcp/save          保存 cfg.mcp（回写 config.toml [mcp] 段；下次启动生效；本进程不热改）
//! POST /api/mcp/call          调用某个 server 的某个 tool（debug；正常使用走 Decision/Skill → Tool trait）

use crate::AppState;
use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use yuantuan_core::mcp::{McpConfig, McpServerConfig};

pub async fn list(State(state): State<AppState>) -> Json<Value> {
    // 磁盘配置（展示用；当前 mcp_manager 只持有"运行时 clients"，不持有原始 cfg）
    let cfg_text = std::fs::read_to_string(&state.extras.config_path).unwrap_or_default();
    let disk_cfg: McpConfig = toml::from_str::<toml::Value>(&cfg_text)
        .ok()
        .and_then(|v| v.get("mcp").cloned())
        .and_then(|v| v.try_into().ok())
        .unwrap_or_default();

    let manager = state.extras.mcp_manager.as_ref();
    let servers: Vec<Value> = disk_cfg
        .servers
        .iter()
        .map(|s| {
            let client = manager.and_then(|m| {
                m.clients.iter().find(|c| c.server_name() == s.name).cloned()
            });
            json!({
                "name": s.name,
                "command": s.command,
                "args": s.args,
                "env_keys": s.env.keys().collect::<Vec<_>>(),
                "enabled": s.enabled,
                "running": client.is_some(),
                "tools": client.map(|c| {
                    c.tools().iter().map(|t| json!({
                        "name": t.name,
                        "description": t.description,
                        "input_schema": t.input_schema,
                    })).collect::<Vec<_>>()
                }).unwrap_or_default(),
            })
        })
        .collect();
    Json(json!({
        "ok": true,
        "servers": servers,
        "hint": "改完配置必须重启 yuantuan 才会 spawn / 关停 MCP server；本面板不提供热改",
    }))
}

#[derive(Deserialize)]
pub struct SaveBody {
    servers: Vec<McpServerConfig>,
    #[serde(default)]
    preserve_env_keys: std::collections::HashMap<String, Vec<String>>,
}

// The list endpoint exposes key names only. Preserve only the entries the
// editor explicitly retained on the same server. Missing keys indicate a
// stale edit: reject the whole save before writing anything.
fn restore_masked_env(body: &mut SaveBody, root: &toml::Value) -> Result<(), ()> {
    if body.preserve_env_keys.values().all(Vec::is_empty) {
        return Ok(());
    }
    let disk: McpConfig = root.get("mcp").ok_or(())?.clone().try_into().map_err(|_| ())?;
    for (name, keys) in &body.preserve_env_keys {
        if keys.is_empty() {
            continue;
        }
        let mut matches = disk.servers.iter().filter(|s| &s.name == name);
        let old = matches.next().ok_or(())?;
        if matches.next().is_some() {
            return Err(());
        }
        let server = body.servers.iter_mut().find(|s| &s.name == name).ok_or(())?;
        for key in keys {
            if !server.env.contains_key(key) {
                server.env.insert(key.clone(), old.env.get(key).ok_or(())?.clone());
            }
        }
    }
    Ok(())
}

pub async fn save(
    State(state): State<AppState>,
    Json(mut body): Json<SaveBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    // 校验：server name 不重复、不为空
    let mut seen = std::collections::HashSet::new();
    for s in &body.servers {
        if s.name.is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": "server name 不能为空" })),
            ));
        }
        if !seen.insert(s.name.clone()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": format!("server name `{}` 重复", s.name) })),
            ));
        }
        if s.command.is_empty() {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(json!({ "ok": false, "error": format!("server `{}` command 不能为空", s.name) })),
            ));
        }
    }

    // 整体回写 config.toml 的 [mcp] 段
    let path = &state.extras.config_path;
    let text = std::fs::read_to_string(path).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": format!("读 config 失败：{e}") })),
        )
    })?;
    let mut root: toml::Value = toml::from_str(&text).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": format!("config.toml 解析失败：{e}") })),
        )
    })?;
    restore_masked_env(&mut body, &root).map_err(|_| {
        (
            StatusCode::CONFLICT,
            Json(json!({ "ok": false, "error": "MCP 环境变量已变更，请刷新后重试" })),
        )
    })?;
    let mcp_cfg = McpConfig {
        servers: body.servers,
    };
    let mcp_value = toml::Value::try_from(&mcp_cfg).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": format!("序列化 mcp 配置失败：{e}") })),
        )
    })?;
    root.as_table_mut()
        .ok_or((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": "config.toml 顶层不是 table" })),
        ))?
        .insert("mcp".into(), mcp_value);
    let new_text = toml::to_string_pretty(&root).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": format!("序列化 config 失败：{e}") })),
        )
    })?;
    // 备份再覆盖写
    let bak = path.with_extension("toml.bak");
    let _ = std::fs::copy(path, &bak);
    std::fs::write(path, new_text).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": format!("写 config 失败：{e}") })),
        )
    })?;
    Ok(Json(json!({
        "ok": true,
        "message": "已写回 config.toml；重启 yuantuan 后 MCP server 才会被 spawn / 关停",
    })))
}

#[derive(Deserialize)]
pub struct CallBody {
    server: String,
    tool: String,
    #[serde(default)]
    args: Value,
}

pub async fn call(
    State(state): State<AppState>,
    Json(body): Json<CallBody>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let manager = state.extras.mcp_manager.as_ref().ok_or((
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "ok": false, "error": "McpManager 未装配" })),
    ))?;
    let client = manager
        .clients
        .iter()
        .find(|c| c.server_name() == body.server)
        .cloned()
        .ok_or((
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": format!("MCP server `{}` 未运行", body.server) })),
        ))?;
    let resp = client
        .call_tool(&body.tool, body.args)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "ok": false, "error": format!("MCP call 失败：{e}") })),
            )
        })?;
    Ok(Json(json!({ "ok": true, "result": resp })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masked_mcp_env_roundtrip_is_explicit_and_scoped() {
        let disk: toml::Value = toml::from_str(
            r#"
            [[mcp.servers]]
            name = "one"
            command = "tool"
            env = { A = "first", B = "old", C = "deleted" }
            [[mcp.servers]]
            name = "two"
            command = "other"
            env = { A = "second", OTHER = "unrelated" }
            "#,
        )
        .unwrap();
        let mut body: SaveBody = serde_json::from_value(json!({
            "servers": [{"name":"one","command":"tool","env":{"B":"new"},"enabled":false}],
            "preserve_env_keys": {"one":["A","B"]}
        }))
        .unwrap();
        restore_masked_env(&mut body, &disk).unwrap();
        assert_eq!(body.servers[0].env.len(), 2);
        assert_eq!(body.servers[0].env["A"], "first");
        assert_eq!(body.servers[0].env["B"], "new");
        body.preserve_env_keys.insert("one".into(), vec!["OTHER".into()]);
        assert!(restore_masked_env(&mut body, &disk).is_err());

        let mut legacy: SaveBody = serde_json::from_value(json!({
            "servers": [{"name":"one","command":"tool"}]
        }))
        .unwrap();
        restore_masked_env(&mut legacy, &disk).unwrap();
        assert!(legacy.servers[0].env.is_empty());
    }
}
