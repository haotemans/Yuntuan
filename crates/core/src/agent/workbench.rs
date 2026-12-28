//! Runtime-owned scope for administrator workspaces and versioned task tools.
use super::{archive, artifacts::files, brief, new_task_id, record_event_static};
use crate::{
    db::{self, SqliteExt},
    tools::ToolCtx,
};
use anyhow::{ensure, Context, Result};
use serde_json::json;
use sqlx::{Row, SqliteConnection};
use std::path::Path;

/// The caller can select a task, never its requester, storage directory or volume.
#[derive(Clone)]
pub struct Grant {
    pub(crate) id: String,
    pub(crate) revision: i64,
    pub(crate) phase: String,
    pub(crate) ctx: ToolCtx,
    pub(crate) from_agent: bool,
    pub(crate) human_wait: bool,
}

impl Grant {
    pub async fn load(
        path: &Path,
        id: &str,
        revision: i64,
        agent: Option<&ToolCtx>,
    ) -> Result<Self> {
        ensure!(files::valid_id(id), "无效任务");
        let mut c = db::connect(path).await?;
        let r = sqlx::query(
            "SELECT r.phase,r.chat_type,t.created_by_pid,t.chat_id,
                EXISTS(SELECT 1 FROM task_browser_wait w WHERE w.task_id=r.task_id AND w.revision=r.revision) AS waiting
             FROM task_runtime r JOIN tasks t USING(task_id)
             WHERE r.task_id=? AND r.revision=? AND r.phase!='cancelled'"
        ).bind(id).bind(revision).fetch_optional(&mut *c).await?.context("任务已失效或版本已变更")?;
        let phase: String = r.try_get("phase")?;
        let ctx = ToolCtx {
            task_id: Some(id.into()),
            chat_type: r.try_get("chat_type")?,
            chat_id: r.try_get("chat_id")?,
            sender_pid: r.try_get("created_by_pid")?,
            locale: None,
        };
        if let Some(from) = agent {
            ensure!(
                phase == "executing"
                    && ctx.task_id == from.task_id
                    && ctx.chat_id == from.chat_id
                    && ctx.chat_type == from.chat_type
                    && ctx.sender_pid == from.sender_pid,
                "当前任务或请求者不匹配"
            );
        }
        let grant = Self {
            id: id.into(),
            revision,
            phase,
            ctx,
            from_agent: agent.is_some(),
            human_wait: r.try_get("waiting")?,
        };
        grant.check(&mut c).await?;
        Ok(grant)
    }

    pub(crate) async fn check(&self, c: &mut SqliteConnection) -> Result<()> {
        let valid: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM task_runtime r JOIN tasks t USING(task_id)
             WHERE r.task_id=? AND r.revision=? AND r.phase=?
               AND t.created_by_pid=? AND t.chat_id=? AND r.chat_type=?
               AND (?=0 OR (r.deadline>unixepoch() AND t.state='running')))",
        )
        .bind(&self.id)
        .bind(self.revision)
        .bind(&self.phase)
        .bind(&self.ctx.sender_pid)
        .bind(&self.ctx.chat_id)
        .bind(&self.ctx.chat_type)
        .bind(self.from_agent)
        .fetch_one(c)
        .await?;
        ensure!(valid, "任务状态或版本已改变，请刷新");
        Ok(())
    }

    pub(crate) fn can_edit(&self) -> bool {
        self.from_agent || matches!(self.phase.as_str(), "manual" | "waiting_input" | "paused")
    }

    pub(crate) fn can_browse(&self) -> bool {
        self.from_agent
            || self.phase == "manual"
            || (self.phase == "waiting_input" && self.human_wait)
    }

    pub(crate) async fn allowed(&self, path: &Path, name: &str) -> Result<()> {
        ensure!(
            crate::capabilities::allowed(path, name, "tool", &self.ctx).await?,
            "此任务范围未启用该工具"
        );
        let mut c = db::connect(path).await?;
        self.check(&mut c).await
    }
}

/// Manual workspaces never enter the Agent queue. No model, synthetic message,
/// channel send or budget reservation is needed to work with a file.
pub async fn create(path: &Path, title: &str) -> Result<String> {
    let title = title.trim();
    ensure!(
        (1..=120).contains(&title.chars().count()) && !title.chars().any(char::is_control),
        "工作区名称须为 1 至 120 个字符"
    );
    let id = new_task_id();
    let mut c = db::connect(path).await?;
    let mut tx = c.begin_immediate().await?;
    sqlx::query(
        "INSERT INTO tasks(task_id,goal,state,budget_max_calls,used_calls,created_by_pid,chat_id,created_at)
         VALUES(?,?,'running',0,0,'admin:workspace','workspace',unixepoch())"
    ).bind(&id).bind(title).execute(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO task_runtime(task_id,root_id,chat_type,phase,deadline,max_tokens,updated_at)
         VALUES(?1,?1,'private','manual',0,0,unixepoch())",
    )
    .bind(&id)
    .execute(&mut *tx)
    .await?;
    let body = json!({"origin":"admin_workspace","goal":title,"initial_goal":title,
        "request":null,"changes":[],"working_context":[]});
    brief::write(&mut tx, &id, 1, &body, None, "create").await?;
    record_event_static(&mut tx, &id, "workspace_created", json!({})).await?;
    tx.commit().await?;
    Ok(id)
}

pub async fn finish(path: &Path, id: &str, revision: i64, summary: &str) -> Result<()> {
    ensure!(summary.chars().count() <= 1000, "归档说明最多 1000 字");
    let mut c = db::connect(path).await?;
    let mut tx = c.begin_immediate().await?;
    let n = sqlx::query(
        "UPDATE task_runtime SET phase='finished',final_text=?,updated_at=unixepoch()
         WHERE task_id=? AND revision=? AND phase='manual'",
    )
    .bind(summary.trim())
    .bind(id)
    .bind(revision)
    .execute(&mut *tx)
    .await?;
    ensure!(n.rows_affected() == 1, "工作区已关闭或版本已变更");
    sqlx::query("UPDATE tasks SET state='finished',finished_at=unixepoch() WHERE task_id=?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    record_event_static(
        &mut tx,
        id,
        "workspace_finished",
        json!({"revision":revision}),
    )
    .await?;
    archive::capture(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}

/// Consume exactly the request that paused this root. No page state, form input
/// or free-form administrator instructions enter model history.
pub async fn resolve_wait(path: &Path, grant: &Grant, completed: bool) -> Result<()> {
    ensure!(
        grant.human_wait && !grant.from_agent && grant.phase == "waiting_input",
        "没有待接管的浏览器"
    );
    let mut c = db::connect(path).await?;
    let mut tx = c.begin_immediate().await?;
    grant.check(&mut tx).await?;
    let (raw, started): (String,i64) = sqlx::query_as(
        "SELECT r.history,w.created_at FROM task_runtime r JOIN task_browser_wait w USING(task_id,revision)
         JOIN tasks t USING(task_id) WHERE r.task_id=? AND r.parent_id IS NULL AND t.state='running'
         AND NOT EXISTS(SELECT 1 FROM task_invocations i JOIN task_runtime a ON a.task_id=i.task_id
                         WHERE a.root_id=r.task_id AND i.state='started')"
    ).bind(&grant.id).fetch_optional(&mut *tx).await?.context("接管已失效或有待核实的工具调用")?;
    let files:Vec<String>=sqlx::query_scalar(
        "SELECT artifact_id FROM task_artifacts WHERE task_id=? AND task_revision=? AND created_at>=?
         AND state='ready' ORDER BY created_at DESC LIMIT 64"
    ).bind(&grant.id).bind(grant.revision).bind(started).fetch_all(&mut *tx).await?;
    let mut history: Vec<serde_json::Value> = serde_json::from_str(&raw)?;
    let state = if completed {
        "已结束接管"
    } else {
        "已放弃接管"
    };
    history.push(json!({"role":"user","content":format!("浏览器已关闭，管理员{state}。接管期间登记的成果 ID {files:?}。仅凭此事件不能推断提交、登录或交付成功，未完成的项目请如实报告，不要重放操作。")}));
    // Suspend the wall clock only for this wait. Calls and tokens stay spent.
    sqlx::query(
        "UPDATE task_runtime SET phase='queued',delivery_state='none',final_text=NULL,no_progress=0,history=?,
         deadline=deadline+MAX(0,unixepoch()-?),updated_at=unixepoch() WHERE task_id=?"
    ).bind(serde_json::to_string(&history)?).bind(started).bind(&grant.id).execute(&mut *tx).await?;
    record_event_static(
        &mut tx,
        &grant.id,
        "browser_resolved",
        json!({"revision":grant.revision,"completed":completed,"artifacts":files}),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
