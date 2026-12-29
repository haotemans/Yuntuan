use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

#[tokio::test]
async fn task_outbox_delivers_once_and_cancelled_revision_never_sends() {
    verify_task_outbox("42", "p_a", None).await;
}

#[tokio::test]
async fn official_task_outbox_uses_original_platform_and_opaque_receipt() {
    // 渠道前缀由适配器登记；核心只按注册表判定归属。
    crate::platform::register("qq-official_", "qq_official");
    verify_task_outbox(
        "qq-official_group_123_room",
        "qq-official_user_123_member",
        Some("qq_official"),
    )
    .await;
}

#[tokio::test]
async fn local_text_needs_a_matching_adapter_and_durable_message() {
    use crate::platform::{register_channel, Capability, ChannelSpec};
    register_channel(ChannelSpec {
        id: "unit-local",
        prefix: "unit-local_",
        capabilities: &[Capability::LocalTranscript],
    });
    let local = "unit-local_room";
    let ack = json!({"platform":"unit-local","chat_id":local,"delivered":true,"media":0});
    assert!(accepts_local_text(local, Some(&ack)));
    assert!(!accepts_local_text("unit-local_other", Some(&ack)));
    assert!(!accepts_local_text(local, None));
    for (key, value) in [
        ("delivered", json!(false)),
        ("media", json!(1)),
        ("platform", json!("onebot")),
    ] {
        let mut wrong = ack.clone();
        wrong[key] = value;
        assert!(!accepts_local_text(local, Some(&wrong)));
    }
    let external = json!({"platform":"qq_official","chat_id":"qq-official_group_123_room","delivered":true,"media":0});
    assert!(!accepts_local_text(
        "qq-official_group_123_room",
        Some(&external)
    ));
    verify_task_outbox(local, "unit-author", Some("unit-local")).await;
}

async fn verify_task_outbox(chat: &'static str, actor: &str, platform: Option<&'static str>) {
    let path = std::env::temp_dir().join(format!("yt-task-outbox-{}.db", rand::random::<u64>()));
    let mut conn = crate::db::connect(&path).await.unwrap();
    crate::db::migrate(&mut conn).await.unwrap();
    conn.execute(
        "INSERT INTO persons VALUES(?1,'A',1,1,NULL)",
        params![actor],
    )
    .await
    .unwrap();
    conn.execute("INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts) VALUES(1,?1,'group',?2,'请处理任务',1)",params![chat,actor]).await.unwrap();
    let id = crate::agent::create_scoped_task(
        &path,
        &EventBus::default(),
        chat,
        "group",
        actor,
        Some(1),
        "任务",
        crate::agent::TaskPlan::default(),
        json!({}),
    )
    .await
    .unwrap();
    conn.execute(
        "UPDATE task_runtime SET phase='finished' WHERE task_id=?1",
        params![id],
    )
    .await
    .unwrap();
    conn.execute(
        "INSERT INTO task_outbox(task_id,revision,text,updated_at) VALUES(?1,1,'实际结果',1)",
        params![id],
    )
    .await
    .unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let captured = calls.clone();
    let send: SendFn = Arc::new(move |request| {
        captured.fetch_add(1, Ordering::SeqCst);
        assert_eq!(
            request.platform_reply.as_ref().map(|route| route.platform),
            platform
        );
        Box::pin(async move {
            if let Some(route) = request.platform_reply {
                assert_eq!(route.chat_id, chat);
                assert_eq!(route.anchor_msg_id, 1);
                if platform == Some("unit-local") {
                    return Ok(
                        json!({"platform":"unit-local","chat_id":chat,"delivered":true,"media":0}),
                    );
                }
                Ok(json!({"platform_message_id":"reply!opaque","platform_ref_idx":"reply-index"}))
            } else {
                assert_eq!(request.target, 42);
                Ok(json!({"message_id":9}))
            }
        })
    });
    let eng = Arc::new(ReplyEngine::new(
        path.clone(),
        EventBus::default(),
        send,
        SelfMsgIds::default(),
        Arc::new(std::sync::RwLock::new(ReplyCfg::default())),
        MoodState::default(),
    ));
    let (chat_type, target, mention_qq) = route_conversation("group", chat, actor).unwrap();
    let job = ReplyJob {
        freshness: None,
        chat_id: chat.into(),
        chat_type,
        target,
        anchor_msg_id: 1,
        mention: false,
        mention_qq,
        kind: JobKind::TaskResult {
            task_id: id.clone(),
            revision: 1,
            text: "实际结果".into(),
        },
    };
    process_job(&eng, job.clone()).await;
    process_job(&eng, job.clone()).await;
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let sent: String =
        sqlx::query_scalar("SELECT delivery_state FROM task_runtime WHERE task_id=?")
            .bind(&id)
            .fetch_one(&mut *conn)
            .await
            .unwrap();
    assert_eq!(sent, "sent");
    let receipt: String = sqlx::query_scalar("SELECT receipt FROM task_outbox WHERE task_id=?")
        .bind(&id)
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    if platform == Some("unit-local") {
        let msg: i64 = sqlx::query_scalar("SELECT msg_id FROM messages WHERE sender_pid='self' AND reply_anchor_id=1 AND external_msg_id IS NULL")
            .fetch_one(&mut *conn).await.unwrap();
        assert_eq!(receipt, format!("local:{msg}"));
    } else {
        assert_eq!(
            receipt,
            if platform.is_some() {
                "reply!opaque"
            } else {
                "9"
            }
        );
    }
    let bot: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM messages WHERE sender_pid='self' AND reply_anchor_id=1",
    )
    .fetch_one(&mut *conn)
    .await
    .unwrap();
    assert_eq!(bot, 1);
    let mapped: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM platform_quote_keys q JOIN messages m USING(msg_id)
        WHERE m.sender_pid='self' AND q.message_key='reply!opaque' AND q.msg_idx='reply-index'",
    )
    .fetch_one(&mut *conn)
    .await
    .unwrap();
    assert_eq!(mapped, i64::from(platform == Some("qq_official")));
    conn.execute(
        "UPDATE task_runtime SET revision=2,phase='cancelled' WHERE task_id=?1",
        params![id],
    )
    .await
    .unwrap();
    conn.execute(
        "UPDATE task_outbox SET state='ready' WHERE task_id=?1",
        params![id],
    )
    .await
    .unwrap();
    process_job(&eng, job).await;
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn schema_validator_rejects_invalid_arguments_before_external_call() {
    assert!(crate::capabilities::validate(&json!({"type":"object","required":["count"],"properties":{"count":{"type":"integer","minimum":1,"maximum":4}}}),&json!({"count":99})).is_err());
}

#[tokio::test]
async fn official_generated_image_uses_opaque_receipt_for_retention_and_never_forwards(){
    crate::platform::register("qq-official_", "qq_official");
    for confirmed in [true,false] {
        let root=std::env::temp_dir().join(format!("yt-official-image-{}",rand::random::<u64>()));std::fs::create_dir_all(root.join("plugins/nai-image/artifacts")).unwrap();
        let db=root.join("test.db");let mut c=crate::db::connect(&db).await.unwrap();crate::db::migrate(&mut c).await.unwrap();
        let artifact=root.join("plugins/nai-image/artifacts/image.png");std::fs::write(&artifact,b"fixture-image").unwrap();
        let count=Arc::new(AtomicUsize::new(0));let calls=count.clone();
        let bus=EventBus::default();let mut rx=bus.subscribe();
        let send:SendFn=Arc::new(move|request|{
            calls.fetch_add(1,Ordering::SeqCst);assert_eq!(request.operation,SendOperation::Message);
            assert_eq!(request.platform_reply.as_ref().unwrap().platform,"qq_official");
            assert_eq!(request.segments[0]["type"],"image");assert_eq!(request.segments[1]["data"]["text"],"生图结果");
            Box::pin(async move{Ok(if confirmed{json!({"platform_message_id":"opaque-image!"})}else{json!({})})})
        });
        let eng=Arc::new(ReplyEngine::new(db.clone(),bus,send,Default::default(),Arc::new(std::sync::RwLock::new(ReplyCfg::default())),Default::default()));
        let job=ReplyJob{freshness:None,chat_id:"qq-official_private_123_member".into(),chat_type:ChatType::Private,target:0,anchor_msg_id:1,mention:false,mention_qq:None,kind:JobKind::Image(artifact.clone())};
        process_plugin_result(&eng,&job,"生图结果",&[artifact.clone()],ArtifactRetention::DeleteAfterSend,DeliveryPolicy{forward_threshold:Some(1),..Default::default()}).await;
        assert_eq!(count.load(Ordering::SeqCst),1,"no forward or duplicate caption/failure sends");
        assert_eq!(artifact.exists(),!confirmed);
        let mut found=false;while let Ok(event)=rx.try_recv(){if let Event::BubbleSent(e)=event{assert_eq!(e.ok,confirmed);found=true}}
        assert!(found);
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM messages WHERE sender_pid='self'").fetch_one(&mut *c).await.unwrap(),i64::from(confirmed));
        drop(eng);let pool=c.database();drop(c);pool.close().await;
    }
}
