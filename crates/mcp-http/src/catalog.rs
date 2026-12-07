//! Bounded discovery projections: summaries first, one complete schema on demand.
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::collections::HashSet;

pub const MAX_TOOLS: usize = 2048;
pub const MAX_CATALOG_BYTES: usize = 8 * 1024 * 1024;

pub fn validate_catalog(tools: &[Value]) -> Result<()> {
    ensure!(tools.len() <= MAX_TOOLS, "MCP 工具目录超过 2048 项");
    ensure!(serde_json::to_vec(tools)?.len() <= MAX_CATALOG_BYTES, "MCP 工具目录超过 8 MiB");
    let mut names = HashSet::new();
    for tool in tools {
        let name = tool["name"].as_str().context("MCP 工具缺少名称")?;
        ensure!(!name.is_empty() && name.len() <= 128 && names.insert(name), "MCP 工具名称无效或重复");
        ensure!(tool["inputSchema"].is_object(), "MCP 工具缺少输入 Schema");
    }
    Ok(())
}

/// A discovery result is metadata, never execution authority.
pub fn catalog_view(tools: &[Value], args: &Value) -> Result<Value> {
    if let Some(name) = args["name"].as_str() {
        let tool = tools.iter().find(|t| t["name"].as_str() == Some(name))
            .context("该工具不在当前 MCP 目录中")?;
        ensure!(serde_json::to_vec(tool)?.len() <= 40_000, "单项工具说明过大，当前客户端无法安全加载");
        return Ok(json!({"kind":"schema","tool":tool}));
    }
    let query = args["query"].as_str().unwrap_or("").to_lowercase();
    ensure!(query.chars().count() <= 200, "工具检索词过长");
    let offset = args["offset"].as_u64().unwrap_or(0).min(MAX_TOOLS as u64) as usize;
    let limit = args["limit"].as_u64().unwrap_or(20).clamp(1, 40) as usize;
    let mut matches: Vec<_> = tools.iter().filter(|tool| {
        let text = format!("{} {}",tool["name"].as_str().unwrap_or(""),tool["description"].as_str().unwrap_or("")).to_lowercase();
        query.split_whitespace().all(|word| text.contains(word))
    }).collect();
    matches.sort_by(|a,b| a["name"].as_str().cmp(&b["name"].as_str()));
    let items: Vec<_> = matches.iter().skip(offset).take(limit).map(|t| json!({
        "name":t["name"],
        "description":t["description"].as_str().unwrap_or("").chars().take(160).collect::<String>(),
        "read_only_hint":t["annotations"]["readOnlyHint"],
        "destructive_hint":t["annotations"]["destructiveHint"]
    })).collect();
    let next = offset.saturating_add(items.len());
    Ok(json!({"kind":"summaries","total":tools.len(),"matched":matches.len(),"offset":offset,
        "tools":items,"has_more":next<matches.len(),"next_offset":if next<matches.len(){Some(next)}else{None},
        "usage":"query检索用途，offset继续查看；name读取单个工具的完整Schema，再通过已有工具入口调用。目录不是执行授权。"}))
}
