//! Administrator-requested snapshots of legacy task outbox attachments.
//! Outbox ownership, revision and slot select the source. A caller never supplies a path.
mod files;

use crate::db::{self, SqliteExt};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};
use std::path::{Path, PathBuf};

fn sources(raw: &str) -> Vec<PathBuf> {
    // The reply engine collects at most four attachments per task revision.
    serde_json::from_str::<Vec<PathBuf>>(raw)
        .ok().filter(|paths| paths.len() <= 4).unwrap_or_default()
}

pub async fn list(c: &mut SqliteConnection, task: &str, revision: i64) -> Result<Vec<Value>> {
    let rows = sqlx::query(
        "SELECT artifact_id,task_revision,source_index,original_name,media_type,size_bytes,
                sha256,parent_artifact_id,created_by,created_at,state
         FROM task_artifacts WHERE task_id=? ORDER BY task_revision DESC,source_index LIMIT 100"
    ).bind(task).fetch_all(&mut *c).await?;
    let mut items = Vec::new();
    let mut saved = [false; 4];
    for r in rows {
        let rev: i64 = r.try_get("task_revision")?;
        let index: i64 = r.try_get("source_index")?;
        if rev == revision && (0..4).contains(&index) {
            saved[index as usize] = true;
        }
        items.push(json!({
            "artifact_id": r.try_get::<String,_>("artifact_id")?,
            "task_revision": rev, "source_index": index,
            "original_name": r.try_get::<String,_>("original_name")?,
            "media_type": r.try_get::<String,_>("media_type")?,
            "size_bytes": r.try_get::<i64,_>("size_bytes")?,
            "sha256": r.try_get::<String,_>("sha256")?,
            "parent_artifact_id": r.try_get::<Option<String>,_>("parent_artifact_id")?,
            "created_by": r.try_get::<String,_>("created_by")?,
            "created_at": r.try_get::<i64,_>("created_at")?,
            "state": r.try_get::<String,_>("state")?,
        }));
    }
    let raw: Option<String> = sqlx::query_scalar(
        "SELECT o.artifacts FROM task_outbox o JOIN task_runtime r
            ON r.task_id=o.task_id AND r.revision=o.revision
         WHERE o.task_id=? AND o.revision=? AND r.phase!='cancelled'"
    ).bind(task).bind(revision).fetch_optional(&mut *c).await?;
    if let Some(raw) = raw {
        for (index, path) in sources(&raw).iter().enumerate() {
            if saved[index] { continue; }
            let name = path.file_name().and_then(|n| n.to_str())
                .filter(|name| files::valid_name(name)).unwrap_or("插件附件");
            items.push(json!({
                "state":"unregistered", "source_index":index,
                "task_revision":revision, "original_name":name,
            }));
        }
    }
    Ok(items)
}

async fn source(c: &mut SqliteConnection, task: &str, revision: i64, index: usize)
    -> Result<(PathBuf, Option<String>)>
{
    let row = sqlx::query(
        "SELECT o.artifacts, a.artifact_id FROM task_outbox o
         JOIN task_runtime r ON r.task_id=o.task_id AND r.revision=o.revision
         LEFT JOIN task_artifacts a ON a.task_id=o.task_id AND a.task_revision=o.revision
             AND a.source_index=?
         WHERE o.task_id=? AND o.revision=? AND r.phase!='cancelled'"
    ).bind(index as i64).bind(task).bind(revision).fetch_one(c).await?;
    let path = sources(row.try_get("artifacts")?).get(index).cloned().context("附件不存在")?;
    Ok((path, row.try_get("artifact_id")?))
}

pub async fn import(db_path: &Path, task: &str, revision: i64, index: usize) -> Result<String> {
    ensure!(index < 4 && files::valid_id(task), "无效任务附件");
    let (path, existing) = {
        let mut c = db::connect(db_path).await?;
        source(&mut c, task, revision, index).await?
    };
    if let Some(id) = existing { return Ok(id); }
    let root = db_path.parent().context("缺少数据目录")?.to_owned();
    let task_id = task.to_owned();
    let src = path.clone();
    let mut copy = tokio::task::spawn_blocking(move || files::stage(&root, &task_id, &src)).await??;

    // Keep file I/O outside SQLite's writer lock. Recheck after copying in case another
    // administrator saved this slot first, or a task revision changed in the meantime.
    let mut c = db::connect(db_path).await?;
    let mut tx = c.begin_immediate().await?;
    let (current, existing) = source(&mut tx, task, revision, index).await?;
    ensure!(path == current, "附件已变更");
    if let Some(id) = existing { return Ok(id); }
    let used: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(size_bytes),0) FROM task_artifacts WHERE task_id=? AND task_revision=?"
    ).bind(task).bind(revision).fetch_one(&mut *tx).await?;
    ensure!(used + copy.size <= files::MAX_BYTES as i64, "本版本附件总量超过 30 MiB");
    sqlx::query(
        "INSERT INTO task_artifacts(artifact_id,task_id,task_revision,source_index,storage_key,
            original_name,media_type,size_bytes,sha256,created_by,parent_artifact_id)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,
            (SELECT artifact_id FROM task_artifacts WHERE task_id=?2 AND task_revision<?3
              AND created_by=?10 AND original_name=?6 ORDER BY task_revision DESC LIMIT 1))"
    ).bind(&copy.id).bind(task).bind(revision).bind(index as i64).bind(&copy.key)
        .bind(&copy.name).bind(copy.mime).bind(copy.size).bind(&copy.digest)
        .bind(format!("plugin:{}", copy.plugin)).execute(&mut *tx).await?;
    tx.commit().await?;
    copy.published = true;
    Ok(copy.id.clone())
}

pub async fn download(db_path: &Path, task: &str, id: &str) -> Result<(String, Vec<u8>)> {
    let row = {
        let mut c = db::connect(db_path).await?;
        sqlx::query(
            "SELECT original_name,storage_key,size_bytes,sha256 FROM task_artifacts
             WHERE task_id=? AND artifact_id=? AND state='ready'"
        ).bind(task).bind(id).fetch_one(&mut *c).await?
    };
    let root = db_path.parent().context("缺少数据目录")?.to_owned();
    let task = task.to_owned();
    let id = id.to_owned();
    tokio::task::spawn_blocking(move || {
        let name: String = row.try_get("original_name")?;
        ensure!(files::valid_name(&name), "无效文件名");
        let bytes = files::download(&root, &task, &id, row.try_get("storage_key")?,
            row.try_get("size_bytes")?, row.try_get("sha256")?)?;
        Ok((name, bytes))
    }).await?
}
