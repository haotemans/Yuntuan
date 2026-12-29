use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};
use yuantuan_core::{
    context_builder::{capture_reply_snapshot, render_bot_context, ContextCfg},
    db::{self, SqliteExt},
    event::MessageReceivedPayload,
    llm::LlmGateway,
    memory::{experience, processing, spaces},
    state::MoodValue,
};

fn fixture() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("yt-experience-{}", rand::random::<u64>()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("test.db")
}

async fn seed(path: &Path) {
    let mut c = db::connect(path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    for (space, chat, kind, actor) in [
        ("onebot", "room", "group", "alice"),
        ("qq_official", "dm", "private", "bob"),
        ("web_chat", "new", "private", "visitor"),
    ] {
        spaces::register_source(&mut c, space, chat, kind, actor)
            .await
            .unwrap();
    }
    c.execute_batch("
        INSERT INTO personality_versions(version_no,content,created_by,created_at,active)
            VALUES(8,'管理员的核心人格','admin',1,1);
        INSERT INTO persons(person_id,first_seen,last_seen) VALUES
            ('self',1,1),('alice',1,1),('bob',1,1),('visitor',1,1);
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id) VALUES
            (1,'room','group','alice','群内问题',1,NULL),
            (2,'room','group','self','先看最小示例',2,1),
            (3,'room','group','alice','这个示例很有用',3,NULL),
            (4,'dm','private','bob','私聊问题',4,NULL),
            (5,'dm','private','self','先看最小示例',5,4),
            (6,'dm','private','bob','这个示例很有用',6,NULL),
            (7,'new','private','visitor','新问题',7,NULL),
            (8,'room','group','alice','我的密码不可用',8,NULL),
            (9,'room','group','self','先看最小示例',9,8),
            (10,'room','group','alice','这个示例很有用',10,NULL),
            (11,'room','group','alice','另一件事',11,NULL),
            (12,'room','group','self','另一个回答',12,11),
            (13,'room','group','visitor','这个示例很有用',13,NULL),
            (14,'room','group','alice','这个示例很有用',700,NULL);
        INSERT INTO memory_progress(stage,owner_id,chat_type,cursor)
            VALUES('conversation','room','group',14),('conversation','dm','private',6);
        INSERT INTO memory_batches(id,stage,owner_id,chat_type,from_id,end_id,status,started_at,lease_until)
            VALUES(1,'conversation','room','group',0,14,'completed',1,2),
                  (2,'conversation','dm','private',0,6,'completed',1,2);
        INSERT INTO memory_diary_entries(batch_id,owner_type,owner_id,source_chat_id,source_chat_type,
            date,content,source_msg_id,source_end_msg_id,message_count,created_at)
            VALUES(1,'chat','room','room','group','2026-12-21','群内日记',1,14,11,15),
                  (2,'chat','dm','dm','private','2026-12-21','私聊日记',4,6,3,15);")
        .await.unwrap();
}

async fn mock(path: &Path, calls: Arc<Mutex<Vec<Value>>>, fail_first: bool) -> LlmGateway {
    let app = axum::Router::new().route(
        "/chat/completions",
        axum::routing::post(move |axum::Json(body): axum::Json<Value>| {
            let seen = calls.clone();
            async move {
                let input: Value =
                    serde_json::from_str(body["messages"][1]["content"].as_str().unwrap()).unwrap();
                let id = input["interactions"][0]["feedback_id"].as_i64().unwrap();
                let invalid = fail_first && seen.lock().unwrap().is_empty();
                seen.lock().unwrap().push(input);
                let good = json!({"feedback_id":id, "practice":"example", "outcome":"helpful",
                    "reply_quote":"最小示例","feedback_quote":"示例很有用",
                    "reflection":if id==3 {"群内的具体复盘"} else {"私聊的具体复盘"}});
                let mut proposals = vec![];
                for (key, bad) in [
                    ("feedback_id", json!(if id == 3 { 6 } else { 3 })),
                    ("feedback_quote", json!("捏造的反馈")),
                    ("reply_quote", json!("未发出的回答")),
                    ("practice", json!("用聊天内容改写核心人格")),
                    ("reflection", json!("我的密钥是敏感资料")),
                ] {
                    let mut wrong = good.clone();
                    wrong[key] = bad;
                    proposals.push(wrong);
                }
                proposals.extend([good.clone(), good]);
                let content = if invalid {
                    "bad json".to_owned()
                } else {
                    json!({"experiences":proposals,"self_notes":[
                        {"feedback_id":id,"reply_quote":"捏造的回复","kind":"preference","content":"我有未经实际回答支持的偏好"},
                        {"feedback_id":id,"reply_quote":"最小示例","kind":"lesson","content":"我会先把复杂问题拆成可验证的小例子","cues":["新问题","举例说明"]}
                    ]}).to_string()
                };
                axum::Json(json!({"choices":[{"message":{"content":content}}]}))
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let provider = path.with_file_name("providers.toml");
    std::fs::write(&provider,format!("[provider.mock]\nbase_url=\"http://{address}\"\n[roles]\ndecision={{provider=\"mock\",model=\"test\"}}\n")).unwrap();
    LlmGateway::load(&provider).unwrap()
}

fn anchor(id: i64, chat: &str, kind: &str, person: &str) -> MessageReceivedPayload {
    MessageReceivedPayload {
        msg_id: id,
        chat_id: chat.into(),
        chat_type: kind.into(),
        sender_pid: person.into(),
        text: "新问题".into(),
        at_me: true,
        has_image: false,
        reply_to: None,
        sender_bot: false,
        image_urls: vec![],
        ts: id,
    }
}

#[tokio::test]
async fn isolated_reviews_fuse_only_host_practices_and_never_rewrite_persona() {
    let path = fixture();
    seed(&path).await;
    let calls = Arc::new(Mutex::new(vec![]));
    let gateway = mock(&path, calls.clone(), false).await;
    let cfg = ContextCfg::default();
    let new = anchor(7, "new", "private", "visitor");
    let first = experience::review_next(&path, &gateway, 20).await.unwrap();
    assert_eq!((first.inspected, first.learned, first.drafts), (1, 1, 1));
    let earlier = capture_reply_snapshot(&path, &new, 7, &cfg).await.unwrap();
    assert!(earlier.self_experience.is_empty());
    let second = experience::review_next(&path, &gateway, 20).await.unwrap();
    assert_eq!((second.inspected, second.learned), (1, 1));
    assert_eq!(
        experience::review_next(&path, &gateway, 20)
            .await
            .unwrap()
            .status,
        "caught_up"
    );
    {
        let seen = calls.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0]["diary_background"], json!(["群内日记"]));
        assert_eq!(seen[1]["diary_background"], json!(["私聊日记"]));
        assert!(!seen[0].to_string().contains("私聊问题"));
        assert!(!seen[1].to_string().contains("群内问题"));
        assert!(!seen[0].to_string().contains("密码"));
    }
    let mut c = db::connect(&path).await.unwrap();
    let list = experience::overview(&mut c).await.unwrap();
    use yuantuan_core::memory::library::{self, Change};
    let own = library::list(&mut c, "", "pending", 1).await.unwrap();
    assert_eq!(
        own["total"], 1,
        "skip fabricated evidence and duplicate insights"
    );
    assert_eq!(own["items"][0]["origin"], "reflection");
    assert_eq!(own["last_review"]["inspected"], 1);
    assert_eq!(own["last_review"]["learned"], 1);
    assert_eq!(own["last_review"]["drafts"], 0);
    assert!(own["last_review"].get("owner_id").is_none());
    let note_id = own["items"][0]["id"].as_i64().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["channels"], 2);
    assert_eq!(list[0]["observations"], 2);
    assert_eq!(list[0]["shared"], true);
    assert!(!json!(list).to_string().contains("具体复盘"));
    let local = capture_reply_snapshot(&path, &anchor(6, "dm", "private", "bob"), 6, &cfg)
        .await
        .unwrap();
    assert_eq!(local.self_experience.len(), 1);
    assert_eq!(local.self_experience[0]["reflection"], "私聊的具体复盘");
    let old = capture_reply_snapshot(&path, &anchor(3, "room", "group", "alice"), 3, &cfg)
        .await
        .unwrap();
    assert_eq!(old.self_experience[0]["reflection"], "群内的具体复盘");
    let before = capture_reply_snapshot(&path, &anchor(1, "room", "group", "alice"), 1, &cfg)
        .await
        .unwrap();
    assert!(before.self_experience.is_empty());
    let snapshot = capture_reply_snapshot(&path, &new, 7, &cfg).await.unwrap();
    let ctx = render_bot_context(&snapshot, MoodValue::Calm, &cfg).unwrap();
    assert_eq!(
        ctx.system,
        render_bot_context(&earlier, MoodValue::Calm, &cfg)
            .unwrap()
            .system
    );
    assert!(ctx.system.starts_with("管理员的核心人格"));
    let user: Value = serde_json::from_str(&ctx.user).unwrap();
    assert_eq!(
        user["self_experience"],
        json!([{"scope":"shared","practice":list[0]["text"],"phase":"trying"}])
    );
    for private in [
        "我会先把复杂问题",
        "具体复盘",
        "群内问题",
        "私聊问题",
        "示例很有用",
        "捏造",
        "密钥",
        "私聊日记",
        "最小示例",
    ] {
        assert!(!ctx.user.contains(private), "{private}");
    }
    assert!(library::apply(
        &mut c,
        Change::SetActive {
            id: note_id,
            revision: 1,
            active: true
        }
    )
    .await
    .unwrap());
    let approved = capture_reply_snapshot(&path, &new, 7, &cfg).await.unwrap();
    let rendered = render_bot_context(&approved, MoodValue::Calm, &cfg).unwrap();
    assert!(rendered.user.contains("我会先把复杂问题"));
    assert!(!rendered.user.contains("群内问题"));
    assert!(!rendered.user.contains("私聊的具体复盘"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM personality_versions")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        1
    );
    experience::set_enabled(&mut c, "example", false)
        .await
        .unwrap();
    assert!(capture_reply_snapshot(&path, &new, 7, &cfg)
        .await
        .unwrap()
        .self_experience
        .is_empty());
    assert_eq!(
        render_bot_context(&snapshot, MoodValue::Calm, &cfg)
            .unwrap()
            .user,
        ctx.user
    );
    experience::set_enabled(&mut c, "example", true)
        .await
        .unwrap();
    assert_eq!(
        capture_reply_snapshot(&path, &new, 7, &cfg)
            .await
            .unwrap()
            .self_experience
            .len(),
        1
    );
    c.execute_batch("UPDATE messages SET text='更正了原话' WHERE msg_id=6;")
        .await
        .unwrap();
    assert!(capture_reply_snapshot(&path, &new, 7, &cfg)
        .await
        .unwrap()
        .self_experience
        .is_empty());
    assert_eq!(
        experience::overview(&mut c).await.unwrap()[0]["channels"],
        1
    );
    c.execute_batch("DELETE FROM messages WHERE msg_id=2;")
        .await
        .unwrap();
    assert!(experience::overview(&mut c).await.unwrap().is_empty());
    assert_eq!(
        library::list(&mut c, "小例子", "", 1).await.unwrap()["total"],
        0
    );
}

#[tokio::test]
async fn library_migration_and_recall_keep_own_history_without_channel_details() {
    use yuantuan_core::memory::library::{self, Change};
    let path = fixture();
    seed(&path).await;
    let mut c = db::connect(&path).await.unwrap();
    c.execute_batch("DROP TRIGGER self_memory_source_changed; DROP TABLE self_memories; PRAGMA user_version=33;")
        .await.unwrap();
    db::migrate(&mut c).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let events = library::list(&mut c, "", "active", 1).await.unwrap();
    assert_eq!(events["total"], 1);
    let event = &events["items"][0];
    assert_eq!(event["origin"], "event");
    assert!(!events.to_string().contains("alice"));
    assert!(!events.to_string().contains("最小示例"));
    assert!(!library::apply(
        &mut c,
        Change::Delete {
            id: event["id"].as_i64().unwrap(),
            revision: 1
        }
    )
    .await
    .unwrap());
    let early = capture_reply_snapshot(
        &path,
        &anchor(1, "room", "group", "alice"),
        1,
        &Default::default(),
    )
    .await
    .unwrap();
    assert!(early.self_memories.is_empty());
    for note in [
        "我喜欢水彩画",
        "我习惯先列提纲",
        "我有一个花盆",
        "我喜欢落日",
        "我爱旅行",
        "我爱看书",
    ] {
        assert!(library::apply(
            &mut c,
            Change::Add {
                kind: "note".into(),
                content: note.into(),
                important: None,
                cues: None
            }
        )
        .await
        .unwrap());
    }
    let mut q = anchor(7, "new", "private", "visitor");
    q.text = "你画水彩画吗".into();
    let snapshot = capture_reply_snapshot(&path, &q, 7, &Default::default())
        .await
        .unwrap();
    assert_eq!(snapshot.self_memories.len(), 1, "only relevant memories");
    assert_eq!(snapshot.self_memories[0]["content"], "我喜欢水彩画");
    let found = library::list(&mut c, "水彩", "active", 1).await.unwrap();
    let id = found["items"][0]["id"].as_i64().unwrap();
    assert!(library::apply(
        &mut c,
        Change::SetActive {
            id,
            revision: 1,
            active: false
        }
    )
    .await
    .unwrap());
    let later = capture_reply_snapshot(&path, &q, 7, &Default::default())
        .await
        .unwrap();
    assert!(!json!(later.self_memories)
        .to_string()
        .contains("我喜欢水彩画"));
    assert_eq!(snapshot.self_memories[0]["content"], "我喜欢水彩画");
}

#[tokio::test]
async fn failure_keeps_progress_and_shared_quota_survives_reconnect() {
    let path = fixture();
    seed(&path).await;
    let calls = Arc::new(Mutex::new(vec![]));
    let gateway = mock(&path, calls.clone(), true).await;
    assert!(experience::review_next(&path, &gateway, 1).await.is_err());
    let mut c = db::connect(&path).await.unwrap();
    let scope = processing::Scope {
        stage: "experience",
        owner_id: "room".into(),
        chat_type: "group".into(),
    };
    assert_eq!(processing::cursor(&mut c, &scope).await.unwrap(), 0);
    let library = yuantuan_core::memory::library::list(&mut c, "", "", 1)
        .await
        .unwrap();
    assert_eq!(library["last_review"]["error_kind"], "invalid_json");
    assert_eq!(library["last_review"]["status"], "failed");
    assert_eq!(library["last_review"]["drafts"], 0);
    assert!(!library.to_string().contains("bad json"));
    assert!(experience::overview(&mut c).await.unwrap().is_empty());
    assert!(processing::claim_limited(
        &mut c,
        processing::Scope::conversation("other", "group"),
        0,
        1,
        Some(1)
    )
    .await
    .unwrap()
    .is_none());
    assert_eq!(
        experience::review_next(&path, &gateway, 1)
            .await
            .unwrap()
            .status,
        "deferred"
    );
    for _ in 0..2 {
        assert_eq!(
            experience::review_next(&path, &gateway, 20)
                .await
                .unwrap()
                .learned,
            1
        );
    }
    assert_eq!(processing::cursor(&mut c, &scope).await.unwrap(), 10);
    assert!(processing::claim_limited(&mut c, scope, 10, 15, Some(20))
        .await
        .unwrap()
        .is_none());
    let calls = calls.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls[1].get("output_budget").is_none(), "unrelated chat");
    assert_eq!(calls[2]["output_budget"]["self_notes"], 1);
}

#[tokio::test]
async fn malformed_review_reduces_the_next_budgeted_input_without_skipping_older_pairs() {
    let path = fixture();
    seed(&path).await;
    let mut c = db::connect(&path).await.unwrap();
    // Eighteen complete exchanges, then three more after the first failed
    // attempt. The initial latest-16 selection is feedback IDs 38..=83.
    c.execute_batch(
        "UPDATE memory_progress SET cursor=CASE WHEN owner_id='room' THEN 83 ELSE 0 END;
         WITH RECURSIVE ids(n) AS (VALUES(30) UNION ALL SELECT n+3 FROM ids WHERE n<90),
         roles(i,person,body) AS (VALUES(0,'alice','给个例子'),(1,'self','先看最小示例'),(2,'alice','这个示例很有用'))
         INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id)
         SELECT n+i,'room','group',person,body,1000+n+i,CASE WHEN i=1 THEN n END
         FROM ids CROSS JOIN roles ORDER BY n+i;",
    )
    .await
    .unwrap();
    let calls = Arc::new(Mutex::new(vec![]));
    let gateway = mock(&path, calls.clone(), true).await;
    let scope = processing::Scope {
        stage: "experience",
        owner_id: "room".into(),
        chat_type: "group".into(),
    };
    assert!(experience::review_next(&path, &gateway, 20).await.is_err());
    assert_eq!(processing::cursor(&mut c, &scope).await.unwrap(), 0);
    assert_eq!(calls.lock().unwrap().len(), 1);
    c.execute_batch(
        "UPDATE memory_progress SET cursor=92 WHERE owner_id='room' AND stage='conversation';",
    )
    .await
    .unwrap();
    let small = experience::review_next(&path, &gateway, 20).await.unwrap();
    assert_eq!((small.inspected, small.learned, small.drafts), (4, 1, 1));
    assert_eq!(processing::cursor(&mut c, &scope).await.unwrap(), 47);
    let rest = experience::review_next(&path, &gateway, 20).await.unwrap();
    assert_eq!(rest.inspected, 12);
    assert_eq!(processing::cursor(&mut c, &scope).await.unwrap(), 83);
    assert_eq!(
        experience::review_next(&path, &gateway, 20)
            .await
            .unwrap()
            .status,
        "deferred"
    );
    let seen = calls.lock().unwrap();
    assert_eq!(seen.len(), 3);
    assert_eq!(
        seen[1]["output_budget"],
        json!({"experiences":1,"self_notes":1})
    );
    assert!(seen[2].get("output_budget").is_none());
    let ids = |call: &Value| {
        call["interactions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["feedback_id"].as_i64().unwrap())
            .collect::<Vec<_>>()
    };
    let original = ids(&seen[0]);
    assert_eq!(original, (38_i64..=83).step_by(3).collect::<Vec<_>>());
    assert_eq!([ids(&seen[1]), ids(&seen[2])].concat(), original);
}

#[tokio::test]
async fn association_importance_and_age_never_promote_unrelated_or_paused_notes() {
    use yuantuan_core::memory::library::{self, Change, Lookup};
    let path = fixture();
    seed(&path).await;
    let mut c = db::connect(&path).await.unwrap();
    let add = |content: &str, cues: &[&str]| Change::Add {
        kind: "note".into(),
        content: content.to_owned(),
        important: None,
        cues: Some(cues.iter().map(|s| s.to_string()).collect()),
    };
    assert!(!add("普通笔记", &["我"]).valid());
    assert!(!add("普通笔记", &["@名字"]).valid());
    assert!(!add("普通笔记", &["12345"]).valid());
    assert!(
        library::apply(&mut c, add("我曾画过灯塔", &["海边散步", "航标"]))
            .await
            .unwrap()
    );
    let row = library::list(&mut c, "航标", "active", 1).await.unwrap();
    let id = row["items"][0]["id"].as_i64().unwrap();
    assert_eq!(row["items"][0]["cues"], json!(["海边散步", "航标"]));
    sqlx::query("UPDATE self_memories SET updated_at=unixepoch()-91*86400 WHERE id=?")
        .bind(id)
        .execute(&mut *c)
        .await
        .unwrap();
    assert!(library::retrieve(&mut c, "灯塔", 20, None)
        .await
        .unwrap()
        .is_empty());
    for query in ["海边散步去吗", "画过灯塔"] {
        let results = library::retrieve(&mut c, query, 20, None).await.unwrap();
        assert_eq!(results[0]["content"], "我曾画过灯塔");
        assert!(results[0].get("cues").is_none());
    }
    let lookup = Lookup {
        kind: "note".into(),
        terms: vec!["航标".into()],
    };
    assert_eq!(
        library::retrieve(&mut c, "导航", 20, Some(&lookup))
            .await
            .unwrap()
            .len(),
        1
    );
    let category = Lookup {
        kind: "note".into(),
        terms: vec![],
    };
    assert_eq!(
        library::retrieve(&mut c, "随笔", 20, Some(&category))
            .await
            .unwrap()
            .len(),
        1
    );
    assert!(library::retrieve(
        &mut c,
        "偏好",
        20,
        Some(&Lookup {
            kind: "preference".into(),
            terms: vec![]
        })
    )
    .await
    .unwrap()
    .is_empty());
    let mark = || Change::SetImportant {
        id,
        revision: 1,
        important: true,
    };
    assert!(library::apply(&mut c, mark()).await.unwrap());
    assert!(!library::apply(&mut c, mark()).await.unwrap());
    sqlx::query("UPDATE self_memories SET updated_at=unixepoch()-91*86400 WHERE id=?")
        .bind(id)
        .execute(&mut *c)
        .await
        .unwrap();
    for n in 0..6 {
        library::apply(&mut c, add(&format!("灯塔记录 {n}"), &[]))
            .await
            .unwrap();
    }
    let hits = library::retrieve(&mut c, "灯塔", 20, None).await.unwrap();
    assert_eq!(hits.len(), 4);
    assert_eq!(hits[0]["content"], "我曾画过灯塔");
    assert!(library::retrieve(&mut c, "雨伞", 20, None)
        .await
        .unwrap()
        .is_empty());
    assert!(library::apply(
        &mut c,
        Change::SetActive {
            id,
            revision: 2,
            active: false
        }
    )
    .await
    .unwrap());
    assert!(library::retrieve(&mut c, "海边散步", 20, Some(&lookup))
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn growth_is_rebuilt_from_distinct_days_receipts_and_enabled_evidence() {
    use yuantuan_core::memory::library::growth;
    let path = fixture();
    seed(&path).await;
    let mut c = db::connect(&path).await.unwrap();
    // Around a CST midnight. Two feedback messages on the same day count once.
    let today = 20_000 * 86_400 - 8 * 3600;
    for (offset, day) in [0, 0, 1, 2, 3, 4].into_iter().enumerate() {
        let i = 100 + offset as i64 * 4;
        let t = today + day * 86_400;
        let outcome = if offset == 4 { "correction" } else { "helpful" };
        c.execute_batch(&format!("
            INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id) VALUES
              ({i},'room','group','alice','私下原话',{t},NULL),
              ({i}+1,'room','group','self','答复第一段',{t}+1,{i}),
              ({i}+2,'room','group','self','答复第二段',{t}+2,{i}),
              ({i}+3,'room','group','alice','反馈原话',{t}+3,NULL);
            INSERT INTO self_experiences(feedback_id,reply_id,question_id,space_id,chat_id,chat_type,practice,outcome,reflection,created_at)
              SELECT {i}+3,{i}+1,{i},space_id,chat_id,chat_type,'example','{outcome}','不可外传的经验',{t}+4
              FROM memory_space_routes WHERE chat_id='room';
        ")).await.unwrap();
        let habits = experience::overview(&mut c).await.unwrap();
        assert_eq!(habits[0]["confirmed_days"], [1, 1, 2, 3, 0, 1][offset]);
        assert_eq!(
            habits[0]["phase"],
            [
                "trying",
                "trying",
                "reinforcing",
                "established",
                "adjusting",
                "trying"
            ][offset]
        );
    }
    sqlx::query(
        "INSERT INTO events(kind,ts,payload) VALUES('DecisionMade',?,?),('DecisionMade',?,?)",
    )
    .bind(today)
    .bind(json!({"action":"reply","reply_mode":"retort","anchor_msg_id":100}).to_string())
    .bind(today)
    .bind(json!({"action":"reply","reply_mode":"retort","anchor_msg_id":999}).to_string())
    .execute(&mut *c)
    .await
    .unwrap();
    sqlx::query("INSERT INTO message_images(msg_id,image_index,url,status,observation,observed_at,content_hash)
        VALUES(100,0,'','ready','{}',?,'aa'),(104,0,'','ready','{}',?,'aa')")
        .bind(today).bind(today+1).execute(&mut *c).await.unwrap();
    let now = today + 5 * 86_400;
    let diary = growth::journal(&mut c, 1, now).await.unwrap();
    let days = diary["days"].as_array().unwrap();
    assert_eq!(days.len(), 5);
    assert_eq!(days[4]["metrics"]["replies"], 2);
    assert_eq!(days[4]["metrics"]["retorts"], 1);
    assert_eq!(days[4]["metrics"]["pictures"], 1);
    assert_eq!(days[4]["metrics"]["learned"], 2);
    assert_eq!(days[1]["metrics"]["corrections"], 1);
    assert!(days[4]["metrics"]["practices"][0]
        .as_str()
        .unwrap()
        .contains("例子"));
    assert_eq!(diary["habits"][0]["shared"], false);
    for secret in ["alice", "room", "原话", "不可外传", "第一段"] {
        assert!(!diary.to_string().contains(secret));
    }
    assert!(growth::journal(&mut c, 2, now).await.unwrap()["days"]
        .as_array()
        .unwrap()
        .is_empty());
    experience::set_enabled(&mut c, "example", false)
        .await
        .unwrap();
    let hidden = growth::journal(&mut c, 1, now).await.unwrap();
    assert_eq!(hidden["habits"], json!([]));
    assert_eq!(hidden["days"][4]["metrics"]["learned"], 0);
    assert_eq!(hidden["days"][4]["metrics"]["practices"], json!([]));
}

#[tokio::test]
async fn anger_needs_a_delivered_retort_to_the_same_person_and_cools_down() {
    let path = fixture();
    seed(&path).await;
    let mut c = db::connect(&path).await.unwrap();
    c.execute_batch("INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id) VALUES
        (20,'room','group','alice','有人调侃',999,NULL),
        (22,'room','group','alice','后续',1001,NULL),
        (23,'room','group','visitor','换人',1002,NULL),
        (24,'room','group','alice','稍后',1450,NULL),
        (25,'room','group','alice','冷静',1901,NULL);
        INSERT INTO events(kind,ts,payload) VALUES('DecisionMade',999,'{\"action\":\"reply\",\"reply_mode\":\"retort\",\"mood\":\"angry\",\"anchor_msg_id\":20}');").await.unwrap();
    let tone = |id: i64, person: &str, t: i64| {
        let mut m = anchor(id, "room", "group", person);
        m.ts = t;
        let path = path.clone();
        async move {
            capture_reply_snapshot(&path, &m, id, &Default::default())
                .await
                .unwrap()
                .dialogue["recent_tone"]
                .clone()
        }
    };
    assert!(tone(22, "alice", 1001).await.is_null());
    c.execute_batch(
        "INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id)
        VALUES(21,'room','group','self','实际回复',1000,20);",
    )
    .await
    .unwrap();
    assert_eq!(tone(22, "alice", 1001).await["tension"], 59);
    assert!(tone(23, "visitor", 1002).await.is_null());
    assert_eq!(tone(24, "alice", 1450).await["tension"], 30);
    assert!(tone(25, "alice", 1901).await.is_null());
    c.execute_batch(
        "INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,reply_anchor_id)
        VALUES(26,'room','group','self','正常回答',1451,24),
              (27,'room','group','alice','恢复对话',1452,NULL);",
    )
    .await
    .unwrap();
    assert!(tone(27, "alice", 1452).await.is_null());
}
