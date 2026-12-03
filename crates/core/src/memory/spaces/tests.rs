use super::*;
use crate::{db, memory};

async fn legacy() -> (db::Connection, std::path::PathBuf) {
    let root = std::env::temp_dir().join(format!(
        "yt-memory-spaces-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&root).unwrap();
    let mut c = db::connect(&root.join("test.db")).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    // Reconstruct an actual V24 database, keeping all original data schema.
    let triggers: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'memory_space_*'",
    )
    .fetch_all(&mut *c)
    .await
    .unwrap();
    for trigger in triggers {
        assert!(trigger
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_'));
        c.execute_batch(&format!("DROP TRIGGER {trigger}"))
            .await
            .unwrap();
    }
    c.execute_batch("DROP VIEW memory_processing_directory;DROP VIEW memory_processing_aliases;
        DROP TABLE memory_space_migrations;DROP TABLE memory_space_records;DROP TABLE memory_space_people;
        DROP TABLE memory_space_origins;DROP TABLE memory_space_routes;DROP TABLE memory_spaces;PRAGMA user_version=24;
        INSERT INTO persons(person_id,display_name,first_seen,last_seen) VALUES('self','云团',1,1),('p_42','老用户',1,1),('qq-official_user_123_A','老用户',2,2);
        INSERT INTO identities(person_id,platform,platform_uid) VALUES('p_42','qq','42'),('qq-official_user_123_A','qq_official','123:A');
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts) VALUES(1,'42','group','p_42','我喜欢写Rust',1),(2,'qq-official_group_123_room','group','qq-official_user_123_A','我喜欢写Python',2),(3,'dm_42','private','p_42','我的私人项目',3);
        INSERT INTO long_memories(id,owner_type,owner_id,content,source,created_at,updated_at,source_chat_id,source_msg_id) VALUES(1,'person','p_42','我喜欢写Rust','explicit',1,1,'42',1);
        INSERT INTO person_profile_facts(person_id,field,content,source_msg_id,evidence_quote,updated_at) VALUES('p_42','interests','Rust',1,'我喜欢写Rust',1);
        INSERT INTO relationship_edges(from_pid,to_pid,trust,familiar,updated_at) VALUES('self','p_42',0.7,0.3,1);
        INSERT INTO relationship_events(from_pid,to_pid,kind,evidence,created_at) VALUES('self','p_42','mention','原始依据',1);")
        .await.unwrap();
    (c, root)
}

async fn scalar(c: &mut SqliteConnection, space: &str, sql: &str) -> String {
    sqlx::query_scalar(&scoped_sql(space, sql).unwrap())
        .fetch_one(c)
        .await
        .unwrap()
}

#[tokio::test]
async fn migration_preserves_complete_snapshots_and_subsequent_writes_are_isolated() {
    let (mut c, root) = legacy().await;
    let original: String = sqlx::query_scalar("SELECT content FROM long_memories WHERE id=1")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    db::migrate(&mut c).await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_space_records")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    for space in ["onebot", "qq_official"] {
        assert_eq!(
            scalar(
                &mut c,
                space,
                "SELECT content FROM long_memories WHERE id=1"
            )
            .await,
            original
        );
        for (table, _) in TABLES {
            let actual: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
                .fetch_one(&mut *c)
                .await
                .unwrap();
            let copied:i64=sqlx::query_scalar("SELECT copied_count FROM memory_space_migrations WHERE space_id=? AND collection=?").bind(space).bind(table).fetch_one(&mut *c).await.unwrap();
            assert_eq!(actual, copied, "{space}/{table}");
        }
    }
    let mismatched:i64=sqlx::query_scalar("SELECT COUNT(*) FROM memory_space_records a JOIN memory_space_records b ON a.collection=b.collection AND a.record_id=b.record_id WHERE a.space_id='onebot' AND b.space_id='qq_official' AND a.payload<>b.payload").fetch_one(&mut *c).await.unwrap();
    assert_eq!(mismatched, 0);
    db::migrate(&mut c).await.unwrap();
    assert_eq!(
        count,
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM memory_space_records")
            .fetch_one(&mut *c)
            .await
            .unwrap()
    );
    c.execute_batch("UPDATE long_memories SET content='只更新OneBot',updated_at=4 WHERE id=1; UPDATE relationship_edges SET trust=0.9 WHERE from_pid='self' AND to_pid='p_42';").await.unwrap();
    assert_eq!(
        scalar(
            &mut c,
            "onebot",
            "SELECT content FROM long_memories WHERE id=1"
        )
        .await,
        "只更新OneBot"
    );
    assert_eq!(
        scalar(
            &mut c,
            "qq_official",
            "SELECT content FROM long_memories WHERE id=1"
        )
        .await,
        original
    );
    assert_eq!(
        scalar(
            &mut c,
            "onebot",
            "SELECT CAST(trust AS TEXT) FROM relationship_edges"
        )
        .await,
        "0.9"
    );
    assert_eq!(
        scalar(
            &mut c,
            "qq_official",
            "SELECT CAST(COUNT(*) AS TEXT) FROM relationship_edges"
        )
        .await,
        "0"
    );
    c.execute_batch("PRAGMA user_version=24").await.unwrap();
    db::migrate(&mut c).await.unwrap();
    assert_eq!(
        scalar(
            &mut c,
            "qq_official",
            "SELECT content FROM long_memories WHERE id=1"
        )
        .await,
        original
    );
    c.execute_batch("DELETE FROM long_memories WHERE id=1")
        .await
        .unwrap();
    assert_eq!(
        scalar(
            &mut c,
            "qq_official",
            "SELECT content FROM long_memories WHERE id=1"
        )
        .await,
        original
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            &scoped_sql("onebot", "SELECT COUNT(*) FROM long_memories").unwrap()
        )
        .fetch_one(&mut *c)
        .await
        .unwrap(),
        0
    );
    let database = c.database();
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn matching_requires_explicit_observed_pair_and_does_not_create_identity_or_live_sync() {
    let (mut c, root) = legacy().await;
    db::migrate(&mut c).await.unwrap();
    assert_eq!(
        scalar(
            &mut c,
            "qq_official",
            "SELECT directory_id FROM memory_directory WHERE person_id='qq-official_user_123_A'"
        )
        .await,
        "qq-official_user_123_A"
    );
    assert!(
        !bind_observed(&mut c, "qq-official_user_123_unknown", "p_42")
            .await
            .unwrap()
    );
    assert!(!bind_observed(&mut c, "qq-official_user_123_A", "p_99")
        .await
        .unwrap());
    assert!(!bind_observed(&mut c, "self", "p_42").await.unwrap());
    assert!(native_subject(&mut c, "qq_official", "p_42")
        .await
        .unwrap()
        .is_none());
    assert!(bind_observed(&mut c, "qq-official_user_123_A", "p_42")
        .await
        .unwrap());
    assert_eq!(
        native_subject(&mut c, "qq_official", "p_42")
            .await
            .unwrap()
            .as_deref(),
        Some("qq-official_user_123_A")
    );
    assert_eq!(
        native_subject(&mut c, "onebot", "p_42")
            .await
            .unwrap()
            .as_deref(),
        Some("p_42")
    );
    let profiles = memory::semantic::scoped_profile(
        &mut c,
        "qq-official_user_123_A",
        "qq-official_group_123_room",
        "group",
        3,
    )
    .await
    .unwrap();
    assert!(profiles.iter().any(|f| f.content == "Rust"));
    c.execute_batch(
        "UPDATE person_profile_facts SET content='OneBot新兴趣' WHERE person_id='p_42';",
    )
    .await
    .unwrap();
    let profiles = memory::space_profiles(&mut c, "qq_official", &["p_42".into()], i64::MAX)
        .await
        .unwrap();
    assert!(profiles["p_42"].iter().all(|f| f.content == "Rust"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM persons")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        3
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM identities")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        2
    );
    let database = c.database();
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn third_channel_uses_same_api_without_qq_prefix_or_cross_channel_writes() {
    let (mut c, root) = legacy().await;
    db::migrate(&mut c).await.unwrap();
    register_source(&mut c, "matrix", "room:example", "group", "matrix/alice")
        .await
        .unwrap();
    c.execute_batch("INSERT INTO persons(person_id,display_name,first_seen,last_seen) VALUES('matrix/alice','Alice',4,4);
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts) VALUES(4,'room:example','group','matrix/alice','我用Julia开发',4);
        INSERT INTO long_memories(owner_type,owner_id,content,source,created_at,updated_at,source_chat_id,source_msg_id) VALUES('person','matrix/alice','我用Julia开发','explicit',4,4,'room:example',4);").await.unwrap();
    assert_eq!(
        scalar(&mut c, "matrix", "SELECT content FROM long_memories").await,
        "我用Julia开发"
    );
    for space in ["onebot", "qq_official"] {
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                &scoped_sql(
                    space,
                    "SELECT COUNT(*) FROM persons WHERE person_id='matrix/alice'"
                )
                .unwrap()
            )
            .fetch_one(&mut *c)
            .await
            .unwrap(),
            0
        );
    }
    assert!(
        register_source(&mut c, "matrix", "42", "group", "matrix/alice")
            .await
            .is_err()
    );
    assert!(
        register_source(&mut c, "matrix", "another", "group", "p_42")
            .await
            .is_err()
    );
    assert!(scoped_sql("';DROP TABLE persons;--", "SELECT 1").is_err());
    assert_eq!(catalog(&mut c).await.unwrap().len(), 3);
    let database = c.database();
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn imported_private_evidence_does_not_become_public_or_another_private_session() {
    let (mut c, root) = legacy().await;
    c.execute_batch("INSERT INTO memory_items(owner_type,owner_id,item_key,kind,content,status,source_chat_id,source_chat_type,source_end_id,evidence,recorded_at) VALUES
        ('person','p_42','private','fact','我的私人项目','current','dm_42','private',3,json_array(json_object('msg_id',3,'quote','我的私人项目')),3),
        ('person','p_42','public','fact','我喜欢写Rust','current','42','group',1,json_array(json_object('msg_id',1,'quote','我喜欢写Rust')),1);").await.unwrap();
    db::migrate(&mut c).await.unwrap();
    bind_observed(&mut c, "qq-official_user_123_A", "p_42")
        .await
        .unwrap();
    register_source(
        &mut c,
        "qq_official",
        "qq-official_private_123_A",
        "private",
        "qq-official_user_123_A",
    )
    .await
    .unwrap();
    for (chat, kind) in [
        ("qq-official_group_123_room", "group"),
        ("qq-official_private_123_A", "private"),
    ] {
        let items =
            memory::semantic::current(&mut c, "person", "qq-official_user_123_A", chat, kind, 3, 3)
                .await
                .unwrap();
        assert!(items.iter().any(|i| i["content"] == "我喜欢写Rust"));
        assert!(items.iter().all(|i| i["content"] != "我的私人项目"));
    }
    let database = c.database();
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn real_scores_round_trip_without_float_bit_changes_in_baselines_and_updates() {
    let (mut c,root)=legacy().await;
    let trust=0.30000000000000004_f64;
    let familiar=0.49999999999999994_f64;
    sqlx::query("UPDATE relationship_edges SET trust=?,familiar=?").bind(trust).bind(familiar).execute(&mut *c).await.unwrap();
    sqlx::query("UPDATE relationship_events SET delta_trust=?,delta_familiar=?").bind(trust).bind(familiar).execute(&mut *c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    for space in ["onebot","qq_official"] {
        for (table,a,b) in [("relationship_edges","trust","familiar"),("relationship_events","delta_trust","delta_familiar")] {
            let sql=format!("SELECT json_extract(payload,'$.{a}'),json_extract(payload,'$.{b}') FROM memory_space_records WHERE space_id=? AND collection=?");
            let (actual_a,actual_b):(f64,f64)=sqlx::query_as(&sql).bind(space).bind(table).fetch_one(&mut *c).await.unwrap();
            assert_eq!(actual_a.to_bits(),trust.to_bits(),"{space}/{table}/{a}");
            assert_eq!(actual_b.to_bits(),familiar.to_bits(),"{space}/{table}/{b}");
        }
    }
    let fresh=0.12345678901234566_f64;
    sqlx::query("UPDATE relationship_edges SET trust=?").bind(fresh).execute(&mut *c).await.unwrap();
    let new_score:f64=sqlx::query_scalar(&scoped_sql("onebot","SELECT trust FROM relationship_edges").unwrap()).fetch_one(&mut *c).await.unwrap();
    let old_score:f64=sqlx::query_scalar("SELECT json_extract(payload,'$.trust') FROM memory_space_records WHERE space_id='qq_official' AND collection='relationship_edges'").fetch_one(&mut *c).await.unwrap();
    assert_eq!(new_score.to_bits(),fresh.to_bits());assert_eq!(old_score.to_bits(),trust.to_bits());
    let database=c.database();drop(c);database.close().await;let _=std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn relationships_are_native_while_imported_memory_and_audit_snapshots_survive() {
    let (mut c, root) = legacy().await;
    db::migrate(&mut c).await.unwrap();
    c.execute_batch("INSERT INTO relationship_edges(from_pid,to_pid,trust,familiar,updated_at) VALUES
        ('self','qq-official_user_123_A',0.4,0.2,5),('p_42','qq-official_user_123_A',0.8,0.7,5);").await.unwrap();
    for (space, expected) in [("onebot", "p_42"), ("qq_official", "qq-official_user_123_A")] {
        let sql = scoped_sql(space, "SELECT from_pid,to_pid FROM relationship_edges").unwrap();
        let edges: Vec<(String,String)> = sqlx::query_as(&sql).fetch_all(&mut *c).await.unwrap();
        assert_eq!(edges, vec![("self".into(), expected.into())]);
    }
    let events: i64 = sqlx::query_scalar(&scoped_sql("qq_official", "SELECT COUNT(*) FROM relationship_events").unwrap()).fetch_one(&mut *c).await.unwrap();
    assert_eq!(events, 0);
    assert_eq!(scalar(&mut c, "qq_official", "SELECT content FROM long_memories WHERE id=1").await, "我喜欢写Rust");
    let archived: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM memory_space_records WHERE space_id='qq_official' AND collection IN ('relationship_edges','relationship_events') AND imported=1").fetch_one(&mut *c).await.unwrap();
    assert_eq!(archived, 2);
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM relationship_edges").fetch_one(&mut *c).await.unwrap(), 3);
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM memory_identity_links").fetch_one(&mut *c).await.unwrap(), 0);
    let spaces = catalog(&mut c).await.unwrap();
    assert!(spaces.iter().all(|s| s["edges"] == 1 && s["nodes"] == 2));
    let database=c.database();drop(c);database.close().await;let _=std::fs::remove_dir_all(root);
}
