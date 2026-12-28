use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use yuantuan_core::{
    agent::{self, archive, artifacts, runtime, workbench},
    db,
    event::EventBus,
    tools::{Tool, ToolCtx},
};

struct Fixture(PathBuf);
impl Fixture {
    async fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("task-archive-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("yuantuan.db");
        let mut c = db::connect(&path).await.unwrap();
        db::migrate(&mut c).await.unwrap();
        Self(path)
    }
    fn root(&self) -> &Path {
        self.0.parent().unwrap()
    }
    async fn cleanup(self) {
        db::database(&self.0).unwrap().close().await;
        std::fs::remove_dir_all(self.root()).unwrap();
    }
}

#[tokio::test]
async fn legacy_backfill_does_not_guess_request_scope_or_recreate_a_runtime() {
    let f = Fixture::new().await;
    let mut c = db::connect(&f.0).await.unwrap();
    sqlx::raw_sql(r#"
        INSERT INTO tasks(task_id,goal,state,budget_max_calls,created_by_pid,chat_id,created_at,finished_at)
        VALUES('early','整理摘要','finished',10,'alice','111',10,12);
        INSERT INTO task_events(task_id,seq,kind,payload,ts)
        VALUES('early',1,'finished','{"final_text":"早期结果","args":"not-in-archive"}',12);
        PRAGMA user_version=32;
    "#).execute(&mut *c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    archive::sync(&f.0).await.unwrap();
    let data = archive::export(&f.0, "early", 1).await.unwrap();
    let doc: Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(doc["summary"], "早期结果");
    assert_eq!(doc["scope"]["admin_only"], true);
    assert!(doc["scope"]["chat_type"].is_null());
    assert!(doc["revision"].is_null());
    assert!(doc["delivery_state"].is_null());
    assert!(!doc.to_string().contains("not-in-archive"));
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM task_runtime WHERE task_id='early'")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!(count, 0);
    // A legacy task backfilled today must still match its original completion window.
    let all = archive::search(
        &mut c,
        archive::Filter {
            from_ts: Some(12),
            until_ts: Some(12),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(all["total"], 1);
    let hit = &all["archives"][0];
    assert_eq!(hit["finished_at"], 12);
    assert_eq!(hit["archived_at"], doc["archived_at"]);
    assert!(hit["archived_at"].as_i64().unwrap() > 12);
    let ctx = ToolCtx {
        task_id: None,
        chat_id: "111".into(),
        chat_type: "unknown".into(),
        sender_pid: "alice".into(),
        locale: None,
    };
    assert_eq!(
        archive::search(&mut c, Default::default(), Some(&ctx))
            .await
            .unwrap()["total"],
        0
    );
    drop(c);
    f.cleanup().await;
}

#[tokio::test]
async fn archive_commit_recovery_integrity_and_no_replacement() {
    let f = Fixture::new().await;
    let id = workbench::create(&f.0, "整理周报").await.unwrap();
    let mut c = db::connect(&f.0).await.unwrap();
    assert_eq!(runtime::load(&f.0, &id).await.unwrap().unwrap().revision, 1);
    assert!(runtime::control(
        &f.0,
        &id,
        "admin:workspace",
        "workspace",
        "private",
        "resume",
        ""
    )
    .await
    .is_err());
    assert!(workbench::finish(&f.0, &id, 2, "不能提前关闭")
        .await
        .is_err());
    assert!(archive::versions(&mut c, &id).await.unwrap().is_empty());
    workbench::finish(&f.0, &id, 1, "核对完成").await.unwrap();
    let versions = archive::versions(&mut c, &id).await.unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0]["file_state"], "pending");
    assert_eq!(versions[0]["summary_source"], "administrator");
    assert!(sqlx::query("UPDATE task_archives SET document='{}'")
        .execute(&mut *c)
        .await
        .is_err());
    assert!(workbench::finish(&f.0, &id, 1, "").await.is_err());
    let pool = c.database();
    drop(c);
    pool.close().await;
    archive::sync(&f.0).await.unwrap();
    let file = f.root().join("archive/tasks").join(format!("{id}.json"));
    let original = std::fs::read(&file).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(&original)),
        versions[0]["sha256"]
    );
    let body: Value = serde_json::from_slice(&original).unwrap();
    assert_eq!(body["scope"]["channel"], "admin");
    assert_eq!(body["goal"], "整理周报");
    assert_eq!(body["state"], "finished");
    assert_eq!(body["budget"]["used_calls"], 0);
    assert_eq!(body["deliveries"], json!([]));
    std::fs::write(&file, b"corrupt").unwrap();
    assert!(archive::export(&f.0, &id, 1).await.is_err());
    assert_eq!(std::fs::read(&file).unwrap(), b"corrupt");
    std::fs::remove_file(&file).unwrap();
    assert_eq!(archive::export(&f.0, &id, 1).await.unwrap(), original);
    #[cfg(unix)]
    {
        std::fs::remove_file(&file).unwrap();
        std::os::unix::fs::symlink(&f.0, &file).unwrap();
        assert!(archive::export(&f.0, &id, 1).await.is_err());
        std::fs::remove_file(&file).unwrap();
    }
    f.cleanup().await;
}

#[tokio::test]
async fn cancellation_is_archived_in_transaction_and_chat_search_is_scoped() {
    let f = Fixture::new().await;
    let bus = EventBus::default();
    for (pid, chat, kind) in [
        ("a", "room", "group"),
        ("a", "room", "private"),
        ("b", "room", "group"),
        ("a", "other", "group"),
    ] {
        let id = agent::create_scoped_task(
            &f.0,
            &bus,
            chat,
            kind,
            pid,
            None,
            "整理资料",
            Default::default(),
            json!({}),
        )
        .await
        .unwrap();
        runtime::control(&f.0, &id, pid, chat, kind, "amend", "补充年份")
            .await
            .unwrap();
        runtime::control(&f.0, &id, pid, chat, kind, "cancel", "停止")
            .await
            .unwrap();
        let mut c = db::connect(&f.0).await.unwrap();
        let records = archive::versions(&mut c, &id).await.unwrap();
        assert_eq!(records[0]["revision"], 3);
        assert_eq!(records[0]["state"], "cancelled");
        let snapshot: Value =
            serde_json::from_slice(&archive::export(&f.0, &id, 1).await.unwrap()).unwrap();
        assert_eq!(snapshot["requirements"][0]["text"], "补充年份");
    }
    let mut c = db::connect(&f.0).await.unwrap();
    let ctx = ToolCtx {
        task_id: None,
        chat_id: "room".into(),
        chat_type: "group".into(),
        sender_pid: "a".into(),
        locale: None,
    };
    let tool = archive::SearchTool(f.0.clone());
    let scoped = tool
        .call(&ctx, json!({"q":"资料","state":"cancelled"}))
        .await
        .unwrap();
    assert_eq!(scoped.data["total"], 1);
    assert!(scoped.data["archives"][0].get("actor").is_none());
    assert!(scoped.data["archives"][0].get("archived_at").is_none());
    assert!(tool.call(&ctx, json!({"actor":"b"})).await.is_err());
    assert_eq!(
        tool.call(&ctx, json!({"q":"补充年份"})).await.unwrap().data["total"],
        0
    );
    let admin = archive::search(
        &mut c,
        archive::Filter {
            limit: Some(2),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(admin["total"], 4);
    assert_eq!(admin["has_more"], true);
    let filtered = archive::search(
        &mut c,
        archive::Filter {
            actor: Some("b".into()),
            chat_id: Some("room".into()),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(filtered["total"], 1);
    assert_eq!(
        archive::search(
            &mut c,
            archive::Filter {
                until_ts: Some(1),
                ..Default::default()
            },
            None
        )
        .await
        .unwrap()["total"],
        0
    );
    drop(c);
    f.cleanup().await;
}

#[tokio::test]
async fn upgrading_real_v32_copies_and_late_delivery_preserves_each_snapshot() {
    let f = Fixture::new().await;
    let id = agent::create_task(&f.0, &EventBus::default(), "111", "actor", "Chart")
        .await
        .unwrap();
    let mut c = db::connect(&f.0).await.unwrap();
    let dir = f
        .root()
        .canonicalize()
        .unwrap()
        .join("plugins/demo/artifacts");
    std::fs::create_dir_all(&dir).unwrap();
    let image = dir.join("trend.png");
    std::fs::write(&image, b"chart-v1").unwrap();
    sqlx::raw_sql("DROP TABLE task_artifacts; PRAGMA user_version=32;")
        .execute(&mut *c)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("../src/db/task_artifacts_v32.sql"))
        .execute(&mut *c)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO task_outbox(task_id,revision,text,artifacts,state,updated_at)
        VALUES(?,1,'done',?,'ready',1)",
    )
    .bind(&id)
    .bind(json!([image]).to_string())
    .execute(&mut *c)
    .await
    .unwrap();
    let aid = artifacts::import(&f.0, &id, 1, 0).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    assert_eq!(
        artifacts::download(&f.0, &id, &aid).await.unwrap().1,
        b"chart-v1"
    );
    sqlx::raw_sql(
        "UPDATE tasks SET state='finished',finished_at=unixepoch();
        UPDATE task_runtime SET phase='finished',final_text='complete',delivery_state='pending';",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    archive::sync(&f.0).await.unwrap();
    let first = archive::export(&f.0, &id, 1).await.unwrap();
    let body: Value = serde_json::from_slice(&first).unwrap();
    assert_eq!(body["artifacts"][0]["artifact_id"], aid);
    assert_eq!(body["deliveries"][0]["state"], "ready");
    assert_eq!(body["deliveries"][0]["channel"], "onebot");
    assert!(!String::from_utf8_lossy(&first).contains("plugins/demo"));
    sqlx::raw_sql(
        "UPDATE task_outbox SET state='sending'; UPDATE task_outbox SET state='unknown';
        UPDATE task_runtime SET delivery_state='unknown';",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    archive::sync(&f.0).await.unwrap();
    sqlx::query("UPDATE task_runtime SET delivery_state='unknown'")
        .execute(&mut *c)
        .await
        .unwrap();
    archive::sync(&f.0).await.unwrap();
    assert_eq!(archive::versions(&mut c, &id).await.unwrap().len(), 2);
    assert_eq!(archive::export(&f.0, &id, 1).await.unwrap(), first);
    let next: Value =
        serde_json::from_slice(&archive::export(&f.0, &id, 2).await.unwrap()).unwrap();
    assert!(next["deliveries"][0]["attempted_at"].is_number());
    assert_eq!(next["deliveries"][0]["state"], "unknown");
    assert!(next["deliveries"][0]["message_id"].is_null());
    let found = archive::search(
        &mut c,
        archive::Filter {
            q: Some("TREND.png".into()),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(found["total"], 1);
    assert_eq!(found["archives"][0]["version"], 2);
    // A late channel confirmation creates another version, without changing
    // the earlier unknown snapshot or manufacturing an extra attempt.
    sqlx::raw_sql(
        "UPDATE task_outbox SET state='sent',receipt='receipt-fixture';
         UPDATE task_runtime SET delivery_state='sent';",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    archive::sync(&f.0).await.unwrap();
    let confirmed: Value =
        serde_json::from_slice(&archive::export(&f.0, &id, 3).await.unwrap()).unwrap();
    assert_eq!(confirmed["deliveries"][0]["message_id"], "receipt-fixture");
    assert_eq!(
        confirmed["deliveries"][0]["attempted_at"],
        next["deliveries"][0]["attempted_at"]
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&archive::export(&f.0, &id, 2).await.unwrap()).unwrap(),
        next
    );
    let found = archive::search(
        &mut c,
        archive::Filter {
            q: Some("receipt-fixture".into()),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        found["total"], 0,
        "receipt IDs must not be keyword searchable"
    );
    drop(c);
    f.cleanup().await;
}
