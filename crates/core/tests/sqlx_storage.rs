use std::{path::PathBuf, sync::Arc, time::Duration};
use yuantuan_core::{backup, db};
use yuantuan_core::agent::artifacts;

struct TestDb {
    root: PathBuf,
    path: PathBuf,
    database: Arc<db::Database>,
}
impl TestDb {
    async fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "yt-sqlx-{}-{:016x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("yuantuan.db");
        let mut conn = db::connect(&path).await.unwrap();
        db::migrate(&mut conn).await.unwrap();
        let database = conn.database();
        drop(conn);
        Self {
            root,
            path,
            database,
        }
    }
    async fn cleanup(self) {
        self.database.close().await;
        assert_eq!(self.database.pool().size(), 0);
        std::fs::remove_dir_all(self.root).unwrap();
    }
}

async fn outbox(rig: &TestDb, revision: i64, paths: &[PathBuf]) {
    let mut c = db::connect(&rig.path).await.unwrap();
    if revision == 1 {
        sqlx::raw_sql("INSERT INTO tasks(task_id,goal,state,budget_max_calls,created_by_pid,chat_id,created_at)
            VALUES('t1','report','finished',2,'actor','room',1);
            INSERT INTO task_runtime(task_id,root_id,chat_type,phase,deadline,max_tokens,updated_at)
            VALUES('t1','t1','group','finished',100,1000,1);")
            .execute(&mut *c).await.unwrap();
    }
    sqlx::query("UPDATE task_runtime SET revision=? WHERE task_id='t1'")
        .bind(revision).execute(&mut *c).await.unwrap();
    sqlx::query("INSERT INTO task_outbox(task_id,revision,text,artifacts,state,updated_at)
        VALUES('t1',?,'report',?,'unknown',1)")
        .bind(revision).bind(serde_json::to_string(paths).unwrap()).execute(&mut *c).await.unwrap();
}

#[tokio::test]
async fn v31_outbox_is_unchanged_and_copies_survive_reopen_and_revision_changes() {
    let rig = TestDb::new().await;
    let dir = rig.root.canonicalize().unwrap().join("plugins/demo/artifacts");
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("图.png");
    std::fs::write(&file, b"abc").unwrap();
    outbox(&rig, 1, std::slice::from_ref(&file)).await;
    let mut c = db::connect(&rig.path).await.unwrap();
    sqlx::raw_sql("DROP TABLE task_artifacts; PRAGMA user_version=31;")
        .execute(&mut *c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    assert_eq!(db::SCHEMA_VERSION, 35);
    let pending = artifacts::list(&mut c, "t1", 1).await.unwrap();
    assert_eq!(pending[0]["state"], "unregistered");
    assert!(!pending[0].to_string().contains("plugins"));
    drop(c);
    let (a, b) = tokio::join!(artifacts::import(&rig.path, "t1", 1, 0),
        artifacts::import(&rig.path, "t1", 1, 0));
    let id = a.unwrap();
    assert_eq!(b.unwrap(), id);
    assert_eq!(std::fs::read_dir(rig.root.join("artifacts/tasks/t1")).unwrap().count(), 1);
    assert_eq!(std::fs::read(&file).unwrap(), b"abc");
    std::fs::write(&file, b"GIF89a-new").unwrap();
    outbox(&rig, 2, std::slice::from_ref(&file)).await;
    assert!(artifacts::import(&rig.path, "t1", 1, 0).await.is_err());
    let new_id = artifacts::import(&rig.path, "t1", 2, 0).await.unwrap();
    assert_ne!(id, new_id);
    std::fs::remove_file(file).unwrap();
    rig.database.close().await;
    let mut c = db::connect(&rig.path).await.unwrap();
    let rows = artifacts::list(&mut c, "t1", 2).await.unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["parent_artifact_id"], id);
    assert_eq!(rows[0]["media_type"], "image/gif");
    assert_eq!(rows[1]["media_type"], "application/octet-stream");
    assert_eq!(rows[1]["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    let states: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM task_outbox WHERE state='unknown'")
        .fetch_one(&mut *c).await.unwrap();
    assert_eq!(states, 2);
    let reopened = c.database();
    drop(c);
    assert_eq!(artifacts::download(&rig.path, "t1", &id).await.unwrap().1, b"abc");
    assert!(artifacts::download(&rig.path, "other", &id).await.is_err());
    let content = rig.root.join("artifacts/tasks/t1").join(&id).join("content");
    std::fs::write(content, b"bad").unwrap();
    assert!(artifacts::download(&rig.path, "t1", &id).await.is_err());
    reopened.close().await;
    rig.cleanup().await;
}

#[tokio::test]
async fn task_copies_reject_outside_paths_directories_oversize_and_symlinks() {
    let rig = TestDb::new().await;
    let root = rig.root.canonicalize().unwrap();
    let dir = root.join("plugins/demo/artifacts");
    std::fs::create_dir_all(&dir).unwrap();
    let outside = root.join("private.png");
    std::fs::write(&outside, b"private").unwrap();
    let huge = dir.join("huge.png");
    std::fs::File::create(&huge).unwrap().set_len(30 * 1024 * 1024 + 1).unwrap();
    std::fs::create_dir(dir.join("folder")).unwrap();
    outbox(&rig, 1, &[outside.clone(), dir.join("../../../private.png"), dir.join("folder"), huge]).await;
    for slot in 0..=4 {
        assert!(artifacts::import(&rig.path, "t1", 1, slot).await.is_err());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(&outside, dir.join("link.png")).unwrap();
        symlink(&root, root.join("plugins/demo2")).unwrap();
        std::fs::create_dir(root.join("artifacts")).unwrap();
        std::fs::write(root.join("artifacts/private.png"), b"forbidden").unwrap();
        std::fs::hard_link(&outside, dir.join("hard.png")).unwrap();
        let good = dir.join("ok.png");
        std::fs::write(&good, b"ok").unwrap();
        symlink(&root, root.join("artifacts/tasks")).unwrap();
        outbox(&rig, 2, &[dir.join("link.png"), root.join("plugins/demo2/artifacts/private.png"),
            dir.join("hard.png"), good]).await;
        for slot in 0..4 {
            assert!(artifacts::import(&rig.path, "t1", 2, slot).await.is_err());
        }
        assert!(!root.join("t1").exists());
        std::fs::remove_file(root.join("artifacts/tasks")).unwrap();
        std::fs::remove_file(root.join("plugins/demo2")).unwrap();
        let id = artifacts::import(&rig.path, "t1", 2, 3).await.unwrap();
        let content = root.join("artifacts/tasks/t1").join(&id).join("content");
        std::fs::remove_file(&content).unwrap();
        symlink(&outside, &content).unwrap();
        assert!(artifacts::download(&rig.path, "t1", &id).await.is_err());
    }
    rig.cleanup().await;
}

#[tokio::test]
async fn quote_index_upgrade_preserves_opaque_keys_without_inventing_replies() {
    let rig = TestDb::new().await;
    let mut c = db::connect(&rig.path).await.unwrap();
    sqlx::raw_sql("DROP TABLE platform_quote_keys; PRAGMA user_version=29;
        INSERT INTO persons(person_id,first_seen,last_seen) VALUES('member',1,1);
        INSERT INTO messages(msg_id,chat_type,chat_id,sender_pid,text,ts) VALUES(1,'group','room','member','text',1);
        INSERT INTO platform_messages(msg_id,platform,account,message_key,recipient,next_seq)
        VALUES(1,'qq_official','123','key!','room',3);")
        .execute(&mut *c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let kept: i64 = sqlx::query_scalar("SELECT count(*) FROM platform_quote_keys q JOIN platform_messages p USING(msg_id)
        JOIN messages m USING(msg_id) WHERE q.message_key='key!' AND q.msg_idx IS NULL AND m.reply_to IS NULL AND p.next_seq=3")
        .fetch_one(&mut *c).await.unwrap();
    assert_eq!(kept, 1);
    drop(c);
    rig.cleanup().await;
}

#[tokio::test(flavor = "current_thread")]
async fn shared_pool_is_bounded_and_all_connections_enforce_sqlite_settings() {
    let rig = TestDb::new().await;
    let alias = db::database(&rig.root.join(".").join("yuantuan.db")).unwrap();
    assert!(Arc::ptr_eq(&alias, &rig.database));
    let mut held = Vec::new();
    for _ in 0..4 {
        let mut conn = db::connect(&rig.path).await.unwrap();
        let fk: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        let timeout: i64 = sqlx::query_scalar("PRAGMA busy_timeout")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        let wal: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        assert_eq!((fk, timeout, wal.as_str()), (1, 5000, "wal"));
        held.push(conn);
    }
    assert!(
        tokio::time::timeout(Duration::from_millis(50), db::connect(&rig.path))
            .await
            .is_err()
    );
    drop(held.pop());
    let conn = tokio::time::timeout(Duration::from_secs(1), db::connect(&rig.path))
        .await
        .unwrap()
        .unwrap();
    drop(conn);
    drop(held);
    rig.cleanup().await;
}

#[tokio::test(flavor = "current_thread")]
async fn sqlite_write_lock_wait_does_not_block_tokio_and_cancelled_transaction_rolls_back() {
    use db::SqliteExt;
    let rig = TestDb::new().await;
    let mut conn = db::connect(&rig.path).await.unwrap();
    let mut transaction = conn.begin_immediate().await.unwrap();
    transaction
        .execute(
            "INSERT INTO state_kv VALUES ('first','committed',1)",
            db::params![],
        )
        .await
        .unwrap();
    let path = rig.path.clone();
    let (started, ready) = tokio::sync::oneshot::channel();
    let waiting = tokio::spawn(async move {
        let mut c = db::connect(&path).await.unwrap();
        started.send(()).unwrap();
        c.execute(
            "INSERT INTO state_kv VALUES ('second','committed',1)",
            db::params![],
        )
        .await
        .unwrap();
    });
    ready.await.unwrap();
    // This timer must progress on the single Tokio thread while SQLite waits on its worker.
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert!(!waiting.is_finished());
    transaction.commit().await.unwrap();
    tokio::time::timeout(Duration::from_secs(1), waiting)
        .await
        .unwrap()
        .unwrap();
    drop(conn);

    let path = rig.path.clone();
    let (started, ready) = tokio::sync::oneshot::channel();
    let cancelled = tokio::spawn(async move {
        let mut c = db::connect(&path).await.unwrap();
        let mut tx = c.begin_immediate().await.unwrap();
        tx.execute(
            "INSERT INTO state_kv VALUES ('cancelled','must roll back',1)",
            db::params![],
        )
        .await
        .unwrap();
        started.send(()).unwrap();
        std::future::pending::<()>().await;
        tx.commit().await.unwrap();
    });
    ready.await.unwrap();
    cancelled.abort();
    assert!(cancelled.await.unwrap_err().is_cancelled());
    let mut c = db::connect(&rig.path).await.unwrap();
    // Acquiring the write lock also waits for the cancelled transaction's queued rollback.
    let mut tx = c.begin_immediate().await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM state_kv WHERE key='cancelled'")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(count, 0);
    tx.execute(
        "INSERT INTO state_kv VALUES ('after','works',1)",
        db::params![],
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    drop(c);
    rig.cleanup().await;
}

#[tokio::test]
async fn backup_restores_a_consistent_snapshot_during_concurrent_writes() {
    use db::SqliteExt;
    use std::sync::atomic::{AtomicBool, Ordering};
    let rig = TestDb::new().await;
    let mut c = db::connect(&rig.path).await.unwrap();
    c.execute_batch("CREATE TABLE pair (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO pair VALUES (1,0),(2,0);").await.unwrap();
    c.execute_batch("INSERT INTO persons(person_id,first_seen,last_seen) VALUES('p_image',1,1);
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,has_image) VALUES(1,'g','group','p_image','分享项目截图',1,1);
        INSERT INTO message_images(msg_id,image_index,url,status,observation) VALUES(1,0,'https://example.test/project.png','ready','{\"summary\":\"项目截图\",\"visible_text\":\"Rust\",\"uncertainty\":\"归属未知\"}');").await.unwrap();
    let value = "中文与引号 '; DROP TABLE persons; --";
    c.execute(
        "INSERT INTO state_kv VALUES ('text',?1,1)",
        db::params![value],
    )
    .await
    .unwrap();
    drop(c);
    std::fs::create_dir(rig.root.join("artifacts")).unwrap();
    std::fs::write(rig.root.join("artifacts/output.txt"), "retained").unwrap();

    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let path = rig.path.clone();
    let (started, ready) = tokio::sync::oneshot::channel();
    let writer = tokio::spawn(async move {
        let mut c = db::connect(&path).await.unwrap();
        started.send(()).unwrap();
        while !flag.load(Ordering::Relaxed) {
            let mut tx = c.begin_immediate().await.unwrap();
            tx.execute("UPDATE pair SET n=n+1 WHERE id=1", db::params![])
                .await
                .unwrap();
            tokio::task::yield_now().await;
            tx.execute("UPDATE pair SET n=n+1 WHERE id=2", db::params![])
                .await
                .unwrap();
            tx.commit().await.unwrap();
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    });
    ready.await.unwrap();
    let artifact = backup::run_backup(&backup::BackupCfg::default(), &rig.root)
        .await
        .unwrap();
    stop.store(true, Ordering::Relaxed);
    writer.await.unwrap();
    assert!(!artifact.pushed);
    let restored = rig.root.join("restored");
    std::fs::create_dir_all(restored.join("backups")).unwrap();
    let name = artifact.path.file_name().unwrap();
    std::fs::copy(&artifact.path, restored.join("backups").join(name)).unwrap();
    std::fs::write(restored.join(".restore-pending"), name.to_str().unwrap()).unwrap();
    backup::restore_from_pending(&restored)
        .await
        .unwrap()
        .unwrap();
    let mut c = db::connect(&restored.join("yuantuan.db")).await.unwrap();
    let restored_db = c.database();
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let pair: (i64, i64) = sqlx::query_as("SELECT MIN(n),MAX(n) FROM pair")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let text: String = sqlx::query_scalar("SELECT value FROM state_kv WHERE key='text'")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!((integrity.as_str(), version), ("ok", db::SCHEMA_VERSION));
    let image_source: (i64, String) = sqlx::query_as(
        "SELECT m.msg_id,i.observation FROM message_images i JOIN messages m ON m.msg_id=i.msg_id",
    )
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(image_source.0, 1);
    assert!(image_source.1.contains("项目截图"));
    assert_eq!(pair.0, pair.1, "备份不能落在写事务的中间");
    assert_eq!(text, value);
    assert_eq!(
        std::fs::read_to_string(restored.join("artifacts/output.txt")).unwrap(),
        "retained"
    );
    assert!(!std::fs::read_dir(rig.root.join("backups"))
        .unwrap()
        .any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".snapshot-")));
    drop(c);
    restored_db.close().await;
    rig.cleanup().await;
}
