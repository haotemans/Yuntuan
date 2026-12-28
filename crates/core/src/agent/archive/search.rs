//! Search projection excludes receipts, raw tool inputs and file contents.
use crate::tools::{Tool, ToolCtx, ToolEffect, ToolOutput, ToolPolicy};
use anyhow::{ensure, Result};
use async_trait::async_trait;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};
use std::path::PathBuf;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Filter {
    pub q: Option<String>,
    pub task_id: Option<String>,
    pub state: Option<String>,
    pub actor: Option<String>,
    pub chat_id: Option<String>,
    pub chat_type: Option<String>,
    pub from_ts: Option<i64>,
    pub until_ts: Option<i64>,
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

pub async fn search(
    c: &mut SqliteConnection,
    mut f: Filter,
    scope: Option<&ToolCtx>,
) -> Result<Value> {
    let page = f.page.unwrap_or(1);
    let limit = f
        .limit
        .unwrap_or(20)
        .clamp(1, if scope.is_some() { 5 } else { 40 });
    ensure!((1..=100000).contains(&page), "归档页码无效");
    let keyword = f.q.as_deref().unwrap_or("").trim();
    ensure!(
        keyword.chars().count() <= 100 && !keyword.chars().any(char::is_control),
        "关键词最多 100 字"
    );
    ensure!(
        f.state
            .as_deref()
            .is_none_or(|s| matches!(s, "finished" | "cancelled" | "failed" | "unknown")),
        "归档状态无效"
    );
    ensure!(
        f.from_ts.unwrap_or(0) <= f.until_ts.unwrap_or(i64::MAX),
        "结束时间不能早于开始时间"
    );
    if let Some(ctx) = scope {
        ensure!(
            f.actor.is_none() && f.chat_id.is_none() && f.chat_type.is_none(),
            "会话归属由宿主指定"
        );
        f.actor = Some(ctx.sender_pid.clone());
        f.chat_id = Some(ctx.chat_id.clone());
        f.chat_type = Some(ctx.chat_type.clone());
    }
    for id in [&f.task_id, &f.actor, &f.chat_id, &f.chat_type]
        .into_iter()
        .flatten()
    {
        ensure!(
            !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control),
            "筛选标识无效"
        );
    }
    let rows = sqlx::query(
        "SELECT a.task_id,a.archive_version,a.revision,a.goal,substr(a.summary,1,400) AS summary,
                a.actor,a.chat_type,a.chat_id,a.state,a.finished_at,a.created_at AS archived_at,
                a.file_state,a.sha256,
                json_array_length(a.document,'$.artifacts') AS files, count(*) OVER() AS total
         FROM task_archives a
         WHERE (?1 IS NULL OR a.task_id=?1) AND (?2 IS NULL OR a.actor=?2)
           AND (?11=0 OR (a.revision>0 AND a.actor!='admin:workspace'))
           AND (?3 IS NULL OR a.chat_type=?3) AND (?4 IS NULL OR a.chat_id=?4)
           AND (?5 IS NULL OR a.state=?5) AND (?6 IS NULL OR a.finished_at>=?6)
           AND (?7 IS NULL OR a.finished_at<=?7)
           AND NOT EXISTS (SELECT 1 FROM task_archives newer WHERE newer.task_id=a.task_id
                              AND newer.archive_version>a.archive_version)
           AND (?8='' OR instr(lower(a.goal),lower(?8))>0 OR instr(lower(a.summary),lower(?8))>0
              OR instr(lower(a.filenames),lower(?8))>0)
         ORDER BY a.finished_at DESC,a.task_id DESC LIMIT ?9 OFFSET ?10",
    )
    .bind(f.task_id)
    .bind(f.actor)
    .bind(f.chat_type)
    .bind(f.chat_id)
    .bind(f.state)
    .bind(f.from_ts)
    .bind(f.until_ts)
    .bind(keyword)
    .bind(limit)
    .bind((page - 1) * limit)
    .bind(scope.is_some())
    .fetch_all(&mut *c)
    .await?;
    let mut items = Vec::new();
    let mut total = 0i64;
    for r in rows {
        total = r.try_get("total")?;
        let mut item = json!({"task_id":r.try_get::<String,_>("task_id")?,
            "version":r.try_get::<i64,_>("archive_version")?, "revision":r.try_get::<i64,_>("revision")?,
            "goal":r.try_get::<String,_>("goal")?, "state":r.try_get::<String,_>("state")?,
            "summary":r.try_get::<String,_>("summary")?, "finished_at":r.try_get::<i64,_>("finished_at")?,
            "files":r.try_get::<i64,_>("files")?});
        if scope.is_none() {
            item["actor"] = json!(r.try_get::<String, _>("actor")?);
            item["chat_id"] = json!(r.try_get::<String, _>("chat_id")?);
            item["chat_type"] = json!(r.try_get::<String, _>("chat_type")?);
            item["archived_at"] = json!(r.try_get::<i64, _>("archived_at")?);
            item["file_state"] = json!(r.try_get::<String, _>("file_state")?);
            item["sha256"] = json!(r.try_get::<String, _>("sha256")?);
        }
        items.push(item);
    }
    Ok(
        json!({"archives":items,"page":page,"page_size":limit,"total":total,"has_more":page*limit<total}),
    )
}

pub struct SearchTool(pub PathBuf);

#[async_trait]
impl Tool for SearchTool {
    fn name(&self) -> &'static str {
        "archive.search"
    }
    fn description(&self) -> &'static str {
        "只检索当前请求者在当前会话的历史任务归档，可按目标、摘要、文件名、状态和时间查找。不会重新执行任务。"
    }
    fn policy(&self) -> ToolPolicy {
        ToolPolicy {
            effect: ToolEffect::ReadOnly,
            ..Default::default()
        }
    }
    fn parameters_schema(&self) -> Value {
        json!({"type":"object","additionalProperties":false,"properties":{
            "q":{"type":"string","maxLength":100},"task_id":{"type":"string"},
            "state":{"type":"string","enum":["finished","failed","cancelled","unknown"]},
            "from_ts":{"type":"integer"},"until_ts":{"type":"integer"},
            "page":{"type":"integer","minimum":1},"limit":{"type":"integer","minimum":1,"maximum":5}
        }})
    }
    async fn call(&self, ctx: &ToolCtx, input: Value) -> Result<ToolOutput> {
        ensure!(
            !ctx.sender_pid.is_empty() && !ctx.chat_id.is_empty(),
            "缺少请求范围"
        );
        let mut c = crate::db::connect(&self.0).await?;
        let data = search(&mut c, serde_json::from_value(input)?, Some(ctx)).await?;
        Ok(ToolOutput {
            summary: format!("找到 {} 条同会话历史任务", data["total"]),
            data,
            artifacts: vec![],
        })
    }
}
