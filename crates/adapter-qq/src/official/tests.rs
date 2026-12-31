use super::*;
use axum::{
    extract::{ws::Message, Path, WebSocketUpgrade},
    http::HeaderMap,
    routing::{get, post},
    Json, Router,
};
use yuantuan_core::{event::Event, reply_engine::PlatformReply};

#[tokio::test]
async fn official_gateway_and_passive_replies_keep_namespaces_and_receipts() {
    let path = std::env::temp_dir().join(format!("yt-official-{}.db", std::process::id()));
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let timestamp: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now','-10 minutes')")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let database = c.database();
    drop(c);
    let bus = EventBus::default();
    let mut rx = bus.subscribe();
    let router = Router::new()
        .route("/socket", get(move |upgrade: WebSocketUpgrade| {
            let timestamp = timestamp.clone();
            async move {
                upgrade.on_upgrade(move |mut socket| async move {
                    socket.send(Message::Text(json!({"op":10,"d":{"heartbeat_interval":500}}).to_string().into())).await.unwrap();
                    let request = socket.recv().await.unwrap().unwrap();
                    let identify: Value = serde_json::from_str(request.to_text().unwrap()).unwrap();
                    assert_eq!(identify, json!({"op":2,"d":{"token":"QQBot access","intents":33554432,"shard":[0,1]}}));
                    for event in [
                        json!({"op":0,"t":"READY","s":1,"d":{"session_id":"session-one"}}),
                        json!({"op":0,"t":"GROUP_AT_MESSAGE_CREATE","s":2,"d":{"id":"group-message!","timestamp":timestamp,
                            "group_openid":"room","author":{"member_openid":"member"},"content":"<@!99> 你好"}}),
                        json!({"op":0,"t":"GROUP_MESSAGE_CREATE","s":3,"d":{"id":"group-message!","timestamp":timestamp,
                            "group_openid":"room","author":{"member_openid":"member"},"content":"重复投递","mentions":[{"is_you":true}]}}),
                        json!({"op":0,"t":"C2C_MESSAGE_CREATE","s":4,"d":{"id":"private-message!","timestamp":timestamp,
                            "author":{"user_openid":"member"},"content":"私聊"}}),
                        json!({"op":0,"t":"GROUP_MESSAGE_CREATE","s":5,"d":{"id":"regular-message!","timestamp":timestamp,
                            "group_openid":"room","author":{"member_openid":"member","member_nickname":"群名片"},"content":"<@other> 普通聊天",
                            "mentions":[{"member_openid":"other","is_you":false}],"attachments":[{"content_type":"image/png","url":"https://multimedia.nt.qq.com.cn/download?example=1"}]}}),
                        json!({"op":0,"t":"GROUP_MESSAGE_CREATE","s":6,"d":{"id":"mentioned-message!","timestamp":timestamp,
                            "group_openid":"room","author":{"member_openid":"member"},"content":"<@thisBot> 全量里也能 @",
                            "mentions":[{"member_openid":"thisBot","is_you":true}]}}),
                    ] {
                        socket.send(Message::Text(event.to_string().into())).await.unwrap();
                    }
                    let heartbeat = socket.recv().await.unwrap().unwrap();
                    let payload: Value = serde_json::from_str(heartbeat.to_text().unwrap()).unwrap();
                    assert_eq!(payload, json!({"op":1,"d":6}));
                    socket.send(Message::Text(json!({"op":11}).to_string().into())).await.unwrap();
                })
            }
        }))
        .route("/token", post(|Json(body): Json<Value>| async move {
            assert_eq!(body, json!({"appId":"123","clientSecret":"fixture-secret"}));
            Json(json!({"access_token":"access","expires_in":"7200"}))
        }))
        .route("/gateway", get(|| async { Json(json!({"url":"wss://api.bot.qq.com/websocket/"})) }))
        .route("/v2/{kind}/{recipient}/messages", post(
            |Path((kind, recipient)): Path<(String, String)>, headers: HeaderMap, Json(body): Json<Value>| async move {
                assert_eq!(headers["authorization"], "QQBot access");
                assert_eq!(body["msg_type"], 0);
                assert_eq!(body["content"], "回复");
                if kind == "groups" {
                    assert_eq!(recipient, "room");
                    assert_eq!(body["msg_id"], "group-message!");
                } else {
                    assert_eq!(kind, "users");
                    assert_eq!(recipient, "member");
                    assert_eq!(body["msg_id"], "private-message!");
                }
                Json(json!({"id":format!("{kind}-reply-{}",body["msg_seq"]),"ext_info":{"ref_idx":"opaque-index="}}))
            },
        ));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let mut adapter = OfficialQq::new(
        OfficialQqConfig {
            enabled: true,
            app_id: "123".into(),
            app_secret: "fixture-secret".into(),
            ..OfficialQqConfig::default()
        },
        path.clone(),
        bus,
    )
    .unwrap();
    let inner = Arc::get_mut(&mut adapter.0).unwrap();
    inner.token_url = format!("http://{address}/token");
    inner.api_root = format!("http://{address}");
    assert_eq!(adapter.gateway_url("access").await.unwrap(), "wss://api.bot.qq.com/websocket/");
    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{address}/socket"))
        .await
        .unwrap();
    let gateway = adapter.clone();
    let gateway = tokio::spawn(async move {
        let token = gateway.token().await.unwrap();
        let mut session = gateway::Session::default();
        assert!(gateway
            .run_socket(&mut ws, &mut session, &token)
            .await
            .is_err());
    });
    let Event::MessageReceived(group) = tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .unwrap()
    else {
        panic!("expected group message");
    };
    let Event::MessageReceived(private) = tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .unwrap()
        .unwrap()
    else {
        panic!("expected private message");
    };
    assert_eq!(adapter.status().state, "online");
    assert_eq!(group.text, "你好");
    assert!(group.at_me);
    assert_eq!(group.sender_pid, private.sender_pid);
    assert_eq!(group.chat_id, "qq-official_group_123_room");
    assert_eq!(private.chat_id, "qq-official_private_123_member");
    let Event::MessageReceived(regular) = tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await.unwrap().unwrap()
    else {
        panic!("expected ordinary group message");
    };
    let Event::MessageReceived(mentioned) = tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await.unwrap().unwrap()
    else {
        panic!("expected mentioned group message");
    };
    assert_eq!(regular.chat_id, group.chat_id);
    assert_eq!(regular.sender_pid, group.sender_pid);
    assert!(!regular.at_me);
    assert_eq!(regular.text, "<@other> 普通聊天");
    assert_eq!(regular.image_urls, ["https://multimedia.nt.qq.com.cn/download?example=1"]);
    assert!(mentioned.at_me);
    assert_eq!(mentioned.text, "全量里也能 @");
    let request = |chat_type, chat_id, anchor_msg_id| SendRequest {
        chat_type,
        target: 0,
        operation: SendOperation::Message,
        platform_reply: Some(PlatformReply {
            platform: QQ_OFFICIAL_ID,
            chat_id,
            anchor_msg_id,
        }),
        segments: json!([{"type":"text","data":{"text":"回复"}}]),
    };
    assert!(adapter
        .send(request(
            ChatType::Private,
            private.chat_id.clone(),
            group.msg_id
        ))
        .await
        .is_err());
    let group_req = request(ChatType::Group, group.chat_id, group.msg_id);
    for seq in 1..=5 {
        let receipt = adapter.send(group_req.clone()).await.unwrap();
        assert_eq!(receipt["platform_ref_idx"], "opaque-index=");
        assert_eq!(
            receipt["platform_message_id"],
            format!("groups-reply-{seq}")
        );
    }
    assert!(adapter.send(group_req).await.is_err());
    let private_req = request(ChatType::Private, private.chat_id, private.msg_id);
    for seq in 1..=4 {
        assert_eq!(adapter.send(private_req.clone()).await.unwrap()["platform_message_id"], format!("users-reply-{seq}"));
    }
    assert!(adapter.send(private_req).await.is_err());
    tokio::time::timeout(Duration::from_secs(5), gateway)
        .await
        .unwrap()
        .unwrap();
    let mut c = db::connect(&path).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM messages")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        4
    );
    let (nickname, mentions): (String, String) = sqlx::query_as("SELECT nickname,mentions FROM messages WHERE msg_id=?")
        .bind(regular.msg_id).fetch_one(&mut *c).await.unwrap();
    assert_eq!(nickname, "群名片");
    assert_eq!(mentions, r#"["qq-official_user_123_other"]"#);
    drop(c);
    server.abort();
    database.close().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn official_images_upload_then_send_with_original_scope_and_opaque_receipt(){
    use std::sync::atomic::{AtomicUsize,Ordering};
    use base64::Engine;
    let root=std::env::temp_dir().join(format!("yt-official-media-{}",rand_suffix()));
    std::fs::create_dir_all(root.join("plugins/nai-image/artifacts")).unwrap();
    let path=root.join("test.db");let mut c=db::connect(&path).await.unwrap();db::migrate(&mut c).await.unwrap();
    let bus=EventBus::default();
    let mut adapter=OfficialQq::new(OfficialQqConfig{enabled:true,app_id:"123".into(),app_secret:"fixture-secret".into(),..Default::default()},path.clone(),bus).unwrap();
    let image=b"\x89PNG\r\n\x1a\nfixture";
    let file=root.join("plugins/nai-image/artifacts/generated.png");std::fs::write(&file,image).unwrap();
    let uploads=Arc::new(AtomicUsize::new(0));let sends=Arc::new(AtomicUsize::new(0));
    let mode=Arc::new(AtomicUsize::new(0));let upload_mode=mode.clone();let send_mode=mode.clone();
    let u=uploads.clone();let s=sends.clone();
    let router=Router::new().route("/token",post(||async{Json(json!({"access_token":"media-token","expires_in":7200}))}))
        .route("/v2/groups/room/info", get(|| async { Json(json!({"group_name":"测试群","member_count":7,"other":"hidden"})) }))
        .route("/v2/groups/room/members/member", get(|| async { Json(json!({"member_nickname":"群名片"})) }))
        .route("/v2/groups/room/restrict_chat_setting", post(|Json(v):Json<Value>| async move {
            assert_eq!(v["members"][0]["member_openid"],"member");
            assert_eq!(v["members"][0]["op"],"add");
            assert!(v["members"][0]["mute_expire_at"].as_str().unwrap().ends_with('Z'));
            axum::http::StatusCode::NO_CONTENT
        }))
        .route("/v2/groups/room/messages/group-image", axum::routing::delete(||async { axum::http::StatusCode::NO_CONTENT }))
        .route("/v2/groups/room/join_request_list", get(||async { Json(json!({"list":[{"join_request_id":"abc","member_openid":"new"}]})) }))
        .route("/v2/groups/room/approval_join_request/new", post(|Json(v):Json<Value>|async move {
            assert_eq!(v,json!({"op":"decline","join_request_id":"abc"}));
            Json(json!({}))
        }))
        .route("/v2/{kind}/{recipient}/files",post(move|Path((kind,recipient)):Path<(String,String)>,headers:HeaderMap,Json(body):Json<Value>|{let u=u.clone();let mode=upload_mode.clone();async move{
            assert_eq!(headers["authorization"],"QQBot media-token");assert_eq!(headers["x-union-appid"],"123");
            assert!(matches!((kind.as_str(),recipient.as_str()),("groups","room")|("users","member")));
            assert_eq!(body["srv_send_msg"],false);assert_eq!(body["file_type"],1);assert!(body.get("url").is_none());
            assert_eq!(base64::engine::general_purpose::STANDARD.decode(body["file_data"].as_str().unwrap()).unwrap(),image);
            u.fetch_add(1,Ordering::SeqCst);
            if mode.load(Ordering::SeqCst)==1 {(axum::http::StatusCode::BAD_REQUEST,Json(json!({"code":850019})))}else{(axum::http::StatusCode::OK,Json(json!({"file_info":"uploaded-info","file_uuid":"uuid","ttl":3600})))}
        }}))
        .route("/v2/{kind}/{recipient}/messages",post(move|Path((kind,recipient)):Path<(String,String)>,Json(body):Json<Value>|{let s=s.clone();let mode=send_mode.clone();async move{
            assert!(matches!((kind.as_str(),recipient.as_str()),("groups","room")|("users","member")));
            if body["msg_type"] == 2 {
                assert_eq!((kind.as_str(), recipient.as_str()), ("groups", "room"));
                assert_eq!(body["msg_seq"], 2);
                assert_eq!(body["markdown"]["content"], r#"<qqbot-at-user id="member" /> 附件已发送。"#);
                assert!(body.get("media").is_none());
                return Json(json!({"id":"mention-receipt"}));
            }
            assert_eq!(body["msg_type"],7);assert_eq!(body["media"]["file_info"],"uploaded-info");assert_eq!(body["content"],"画好了");
            assert!(body["msg_seq"].as_i64().is_some_and(|v|v>0));s.fetch_add(1,Ordering::SeqCst);Json(if mode.load(Ordering::SeqCst)==2 {json!({})}else{json!({"id":"opaque-image-receipt"})})
        }}));
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let address=listener.local_addr().unwrap();
    let server=tokio::spawn(async move{axum::serve(listener,router).await.unwrap()});
    let inner=Arc::get_mut(&mut adapter.0).unwrap();inner.token_url=format!("http://{address}/token");inner.api_root=format!("http://{address}");
    let mut last=None;
    for (event,body,chat_type) in [
        ("GROUP_AT_MESSAGE_CREATE",json!({"id":"group-image","group_openid":"room","author":{"member_openid":"member"},"content":"画图"}),ChatType::Group),
        ("C2C_MESSAGE_CREATE",json!({"id":"private-image","author":{"user_openid":"member"},"content":"画图"}),ChatType::Private),
    ]{
        let mut body=body;body["timestamp"]=json!(sqlx::query_scalar::<_,String>("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')").fetch_one(&mut *c).await.unwrap());
        ingest::accept(&adapter,event,&body).await.unwrap();
        let (id,chat):(i64,String)=sqlx::query_as("SELECT msg_id,chat_id FROM messages ORDER BY msg_id DESC LIMIT 1").fetch_one(&mut *c).await.unwrap();
        let source=if chat_type==ChatType::Group{yuantuan_core::meme::file_url(&file)}else{format!("base64://{}",base64::engine::general_purpose::STANDARD.encode(image))};
        let req=SendRequest{chat_type,target:0,operation:SendOperation::Message,platform_reply:Some(PlatformReply{platform:QQ_OFFICIAL_ID,chat_id:chat,anchor_msg_id:id}),segments:json!([{"type":"image","data":{"file":source}},{"type":"text","data":{"text":"画好了"}}])};
        let mut invalid=req.clone();invalid.segments=json!([{"type":"image","data":{"file":"base64://broken"}}]);assert!(adapter.send(invalid).await.is_err());
        let receipt=adapter.send(req.clone()).await.unwrap();assert_eq!(receipt["platform_message_id"],"opaque-image-receipt");
        let mut mention = req.clone();
        mention.segments = json!([{"type":"mention_source"}]);
        if chat_type == ChatType::Group {
            assert_eq!(adapter.send(mention).await.unwrap()["platform_message_id"], "mention-receipt");
            let gateway = official_gateway(adapter.clone());
            let mut ctx = yuantuan_plugin_api::ToolCtx { task_id:None, chat_id:"qq-official_group_123_room".into(),
                chat_type:"group".into(),sender_pid:"qq-official_user_123_member".into(),locale:None };
            let details = gateway.call_action(&ctx,"get_group_info",json!({})).await.unwrap();
            assert_eq!(details["member_count"], 7);
            assert!(details.get("other").is_none());
            assert_eq!(gateway.call_action(&ctx,"get_group_member_info",json!({})).await.unwrap()["card"],"群名片");
            assert!(gateway.call_action(&ctx,"get_group_member_info",json!({"member_openid":"unseen"})).await.is_err());
            ctx.sender_pid = "qq-official_user_123_admin".into();
            for (action, params) in [
                ("official_mute",json!({"member_openid":"member","minutes":10})),
                ("official_recall",json!({"reply_to":id})),
                ("official_review",json!({"request_id":"abc","op":"decline"})),
            ] {
                assert_eq!(gateway.call_action(&ctx,action,params).await.unwrap()["accepted"],true);
            }
            assert!(gateway.call_action(&ctx,"official_review",json!({"request_id":"missing","op":"approve"})).await.is_err());
            ctx.chat_id = "qq-official_group_123_foreign".into();
            assert!(gateway.call_action(&ctx,"official_recall",json!({"reply_to":id})).await.is_err());
        } else {
            assert!(adapter.send(mention).await.is_err());
        }
        last=Some(req);
    }
    assert_eq!(uploads.load(Ordering::SeqCst),2);assert_eq!(sends.load(Ordering::SeqCst),2);
    mode.store(1,Ordering::SeqCst);
    let error=adapter.send(last.clone().unwrap()).await.unwrap_err();assert!(error.downcast_ref::<DeliveryUnconfirmed>().is_none());assert_eq!(sends.load(Ordering::SeqCst),2,"upload rejection must not send a message");
    mode.store(2,Ordering::SeqCst);
    let error=adapter.send(last.unwrap()).await.unwrap_err();assert!(error.downcast_ref::<DeliveryUnconfirmed>().is_some());assert_eq!(sends.load(Ordering::SeqCst),3,"uncertain delivery must not be retried");
    server.abort();let database=c.database();drop(c);database.close().await;
}

#[tokio::test]
async fn official_quotes_use_scoped_unique_keys_and_never_guess_from_text() {
    use yuantuan_core::context_builder::{capture_reply_snapshot, ContextCfg};
    let root = std::env::temp_dir().join(format!("yt-official-quotes-{}", rand_suffix()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let timestamp: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')")
        .fetch_one(&mut *c).await.unwrap();
    let bus = EventBus::default();
    let mut rx = bus.subscribe();
    let adapter = OfficialQq::new(OfficialQqConfig {
        enabled:true, app_id:"123".into(), app_secret:"fixture".into(), ..Default::default()
    }, path.clone(), bus).unwrap();
    let source = json!({"id":"opaque-1","timestamp":timestamp,"content":"原文","group_openid":"room",
        "author":{"id":"member"},"message_scene":{"ext":["msg_idx=abc=","auth=never-store"]}});
    ingest::accept(&adapter, "GROUP_MESSAGE_CREATE", &source).await.unwrap();
    let Event::MessageReceived(original) = rx.try_recv().unwrap() else { panic!() };
    for (n, room, index, resolves) in [
        (1, "room", "abc=", true), (2, "elsewhere", "abc=", false),
        (3, "room", "unknown", false), (4, "room", "opaque-1", true),
        (5, "room", "abc=", false),
    ] {
        let mut data = json!({"id":format!("quote-{n}"),"group_openid":room,"timestamp":timestamp,
            "author":{"id":"other"},"content":"接着说","mentions":[{"is_you":true}],
            "message_scene":{"ext":[format!("ref_msg_idx={index}"),"msg_idx=abc="]},
            "msg_elements":[{"msg_idx":"different","content":"错误引用"},{"msg_idx":index,"content":"仅供参考"}]});
        if n == 4 {
            data["message_scene"] = Value::Null;
            data["message_reference"] = json!({"message_id":index});
        }
        ingest::accept(&adapter, "GROUP_MESSAGE_CREATE", &data).await.unwrap();
        let Event::MessageReceived(m) = rx.try_recv().unwrap() else { panic!() };
        assert_eq!(m.reply_to, resolves.then_some(original.msg_id));
        let snap = capture_reply_snapshot(&path, &m, m.msg_id, &ContextCfg::default()).await.unwrap();
        if resolves {
            assert_eq!(snap.quoted_messages[0].text, "原文");
            assert_eq!(snap.quoted_messages[0].person_id, original.sender_pid);
        } else {
            assert!(snap.quoted_messages.is_empty());
            assert_eq!(snap.dialogue["unverified_quote"]["text"], "仅供参考");
        }
    }
    let db = c.database();
    drop(c);
    db.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn official_owner_commands_do_not_become_chat_history_or_model_events() {
    let root = std::env::temp_dir().join(format!("yt-official-owner-{}", rand_suffix()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let timestamp: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')")
        .fetch_one(&mut *c).await.unwrap();
    let database = c.database();
    let bus = EventBus::default();
    let mut received = bus.subscribe();
    let adapter = OfficialQq::new(OfficialQqConfig {
        enabled:true, app_id:"123".into(), app_secret:"fixture".into(), ..Default::default()
    }, path, bus).unwrap();
    let records = Arc::new(std::sync::Mutex::new(Vec::new()));
    let inbox = records.clone();
    adapter.on_owner_command(Arc::new(move |app, sender, text| {
        inbox.lock().unwrap().push(json!([app,sender,text]));
    }));
    let direct = json!({"id":"p","timestamp":timestamp,"author":{"user_openid":"me","id":"other"},
        "content":"/验证主人 random"});
    for patch in [
        json!({"author":{"id":"other","bot":true}}), json!({"message_reference":{"message_id":"m"}}),
        json!({"attachments":[{"type":"file"}]}), json!({"content":"/验证群身份 random"}),
        json!({"message_scene":{"ext":["ref_msg_idx=index"]}}),
    ] {
        let mut event = direct.clone();
        event.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
        ingest::accept(&adapter, "C2C_MESSAGE_CREATE", &event).await.unwrap();
    }
    ingest::accept(&adapter, "C2C_MESSAGE_CREATE", &direct).await.unwrap();
    let mut group = json!({"id":"g","timestamp":timestamp,"author":{"member_openid":"member"},
        "group_openid":"room","content":"<@!99> /验证主人 random"});
    ingest::accept(&adapter, "GROUP_AT_MESSAGE_CREATE", &group).await.unwrap();
    group["content"] = json!("<@!99> /验证群身份 group-code");
    ingest::accept(&adapter, "GROUP_AT_MESSAGE_CREATE", &group).await.unwrap();
    assert_eq!(*records.lock().unwrap(), vec![
        json!(["123","qq-official_user_123_me","/验证主人 random"]),
        json!(["123","qq-official_group_123_room/member","/验证群身份 group-code"]),
    ]);
    assert!(received.try_recv().is_err());
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM messages")
        .fetch_one(&mut *c).await.unwrap(), 0);
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn official_common_author_id_keeps_existing_identity_and_rejects_invalid_specific_ids() {
    let root = std::env::temp_dir().join(format!("yt-official-author-{}", rand_suffix()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let timestamp: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')")
        .fetch_one(&mut *c).await.unwrap();
    let database = c.database();
    drop(c);
    let bus = EventBus::default();
    let mut received = bus.subscribe();
    let adapter = OfficialQq::new(OfficialQqConfig {
        enabled: true, app_id: "123".into(), app_secret: "fixture".into(), ..Default::default()
    }, path.clone(), bus).unwrap();
    let base = json!({"id":"source","timestamp":timestamp,"content":"/QQ状态","group_openid":"room","author":{"id":"member"}});
    for (index, (event, author)) in [
        ("GROUP_MESSAGE_CREATE", json!({"id":"member","avatar":"https://thirdqq.qlogo.cn/avatar/first"})),
        ("GROUP_AT_MESSAGE_CREATE", json!({"member_openid":"member","id":"other"})),
        ("C2C_MESSAGE_CREATE", json!({"id":"member","avatar":"//thirdqq.qlogo.cn/avatar/current"})),
        ("C2C_MESSAGE_CREATE", json!({"user_openid":null,"id":"member"})),
        ("C2C_MESSAGE_CREATE", json!({"user_openid":"member","id":"other","avatar":"https://qlogo.cn.evil.example/avatar"})),
    ].into_iter().enumerate() {
        let mut data = base.clone();
        data["id"] = json!(format!("source-{index}"));
        data["author"] = author;
        ingest::accept(&adapter, event, &data).await.unwrap();
        let Event::MessageReceived(message) = received.try_recv().unwrap() else { panic!("expected message") };
        assert_eq!(message.sender_pid, "qq-official_user_123_member");
        assert_eq!(message.text, "/QQ状态");
        assert_eq!(message.at_me, event == "GROUP_AT_MESSAGE_CREATE");
        // Duplicate deliveries must not dispatch a second command or create another person.
        ingest::accept(&adapter, event, &data).await.unwrap();
        assert!(matches!(received.try_recv(), Err(tokio::sync::broadcast::error::TryRecvError::Empty)));
    }
    for (index, patch) in [
        json!({"author":{"member_openid":"../bad","id":"member"}}),
        json!({"author":{"member_openid":7,"id":"member"}}),
        json!({"author":{"id":"../bad"}}),
        json!({"author":{"id":"member","bot":true}}),
        json!({"group_openid":"../bad"}),
        json!({"timestamp":42}),
        json!({"timestamp":"not-a-timestamp"}),
        json!({"timestamp":"2999-01-01T00:00:00Z"}),
        json!({"content":""}),
    ].into_iter().enumerate() {
        let mut data = base.clone();
        data["id"] = json!(format!("invalid-{index}"));
        for (key, value) in patch.as_object().unwrap() { data[key] = value.clone(); }
        ingest::accept(&adapter, "GROUP_MESSAGE_CREATE", &data).await.unwrap();
        assert!(matches!(received.try_recv(), Err(tokio::sync::broadcast::error::TryRecvError::Empty)));
    }
    let mut c = db::connect(&path).await.unwrap();
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM messages").fetch_one(&mut *c).await.unwrap(),5);
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM persons WHERE person_id LIKE 'qq-official_user_%'").fetch_one(&mut *c).await.unwrap(),1);
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM platform_messages").fetch_one(&mut *c).await.unwrap(),5);
    assert_eq!(sqlx::query_scalar::<_,String>("SELECT avatar_url FROM person_avatars WHERE person_id='qq-official_user_123_member'").fetch_one(&mut *c).await.unwrap(),"https://thirdqq.qlogo.cn/avatar/current");
    let mut late = base.clone();
    late["id"] = json!("late-avatar");
    late["timestamp"] = json!("2020-01-01T00:00:00Z");
    late["author"]["avatar"] = json!("https://thirdqq.qlogo.cn/avatar/stale");
    ingest::accept(&adapter,"GROUP_MESSAGE_CREATE",&late).await.unwrap();
    assert_eq!(sqlx::query_scalar::<_,String>("SELECT avatar_url FROM person_avatars").fetch_one(&mut *c).await.unwrap(),"https://thirdqq.qlogo.cn/avatar/current");
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn rejected_replies_are_retried_once_but_uncertain_delivery_is_not() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let root = std::env::temp_dir().join(format!("yt-official-retry-{}", rand_suffix()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let timestamp: String =
        sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')")
            .fetch_one(&mut *c)
            .await
            .unwrap();
    let bus = EventBus::default();
    let mut adapter = OfficialQq::new(
        OfficialQqConfig {
            enabled: true,
            app_id: "123".into(),
            app_secret: "fixture-secret".into(),
            ..Default::default()
        },
        path.clone(),
        bus,
    )
    .unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let tokens = Arc::new(AtomicUsize::new(0));
    let mode = Arc::new(AtomicUsize::new(0));
    let send_calls = calls.clone();
    let send_mode = mode.clone();
    let token_calls = tokens.clone();
    let router = Router::new()
        .route(
            "/token",
            post(move || {
                let token_calls = token_calls.clone();
                async move {
                    let issued = token_calls.fetch_add(1, Ordering::SeqCst) + 1;
                    Json(json!({"access_token":format!("token-{issued}"),"expires_in":7200}))
                }
            }),
        )
        .route(
            "/v2/{kind}/{recipient}/messages",
            post(move |Json(body): Json<Value>| {
                let calls = send_calls.clone();
                let mode = send_mode.clone();
                async move {
                    let attempt = calls.fetch_add(1, Ordering::SeqCst);
                    assert_eq!(body["content"], "回复");
                    match (mode.load(Ordering::SeqCst), attempt) {
                        (0, 0) => (
                            axum::http::StatusCode::TOO_MANY_REQUESTS,
                            [(axum::http::header::RETRY_AFTER, "0")],
                            Json(json!({"code":22009})),
                        ),
                        (1, 0) => (
                            axum::http::StatusCode::UNAUTHORIZED,
                            [(axum::http::header::RETRY_AFTER, "0")],
                            Json(json!({"code":11244})),
                        ),
                        (2, _) => (
                            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                            [(axum::http::header::RETRY_AFTER, "0")],
                            Json(json!({})),
                        ),
                        _ => (
                            axum::http::StatusCode::OK,
                            [(axum::http::header::RETRY_AFTER, "0")],
                            Json(json!({"id":format!("receipt-{attempt}")})),
                        ),
                    }
                }
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let inner = Arc::get_mut(&mut adapter.0).unwrap();
    inner.token_url = format!("http://{address}/token");
    inner.api_root = format!("http://{address}");
    ingest::accept(
        &adapter,
        "C2C_MESSAGE_CREATE",
        &json!({"id":"retry-message","timestamp":timestamp,"author":{"user_openid":"member"},"content":"在吗"}),
    )
    .await
    .unwrap();
    let (anchor, chat): (i64, String) =
        sqlx::query_as("SELECT msg_id,chat_id FROM messages ORDER BY msg_id DESC LIMIT 1")
            .fetch_one(&mut *c)
            .await
            .unwrap();
    let request = SendRequest {
        chat_type: ChatType::Private,
        target: 0,
        operation: SendOperation::Message,
        platform_reply: Some(PlatformReply {
            platform: QQ_OFFICIAL_ID,
            chat_id: chat,
            anchor_msg_id: anchor,
        }),
        segments: json!([{"type":"text","data":{"text":"回复"}}]),
    };
    // 限流：明确被拒绝，重试一次后成功。
    let receipt = adapter.send(request.clone()).await.unwrap();
    assert_eq!(receipt["platform_message_id"], "receipt-1");
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    // 令牌失效：清缓存换新令牌后重试一次。
    mode.store(1, Ordering::SeqCst);
    calls.store(0, Ordering::SeqCst);
    let before = tokens.load(Ordering::SeqCst);
    let receipt = adapter.send(request.clone()).await.unwrap();
    assert_eq!(receipt["platform_message_id"], "receipt-1");
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert!(tokens.load(Ordering::SeqCst) > before);
    // 送达状态不明：绝不重发。
    mode.store(2, Ordering::SeqCst);
    calls.store(0, Ordering::SeqCst);
    let error = adapter.send(request).await.unwrap_err();
    assert!(error.downcast_ref::<DeliveryUnconfirmed>().is_some());
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    server.abort();
    let database = c.database();
    drop(c);
    database.close().await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn group_receive_toggle_updates_status_detail_without_ingesting_messages() {
    let root = std::env::temp_dir().join(format!("yt-official-toggle-{}", rand_suffix()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let adapter = OfficialQq::new(
        OfficialQqConfig {
            enabled: true,
            app_id: "123".into(),
            app_secret: "fixture-secret".into(),
            ..Default::default()
        },
        path.clone(),
        EventBus::default(),
    )
    .unwrap();
    ingest::accept(
        &adapter,
        "GROUP_MSG_RECEIVE",
        &json!({"timestamp":1,"group_openid":"room"}),
    )
    .await
    .unwrap();
    assert_eq!(adapter.status().state, "connecting");
    assert!(adapter.status().detail.unwrap().contains("已开启"));
    ingest::accept(
        &adapter,
        "GROUP_MSG_REJECT",
        &json!({"timestamp":2,"group_openid":"room"}),
    )
    .await
    .unwrap();
    assert!(adapter.status().detail.unwrap().contains("已关闭"));
    // 机器人加入/移出群聊同样只更新状态说明。
    ingest::accept(
        &adapter,
        "GROUP_ADD_ROBOT",
        &json!({"timestamp":4,"group_openid":"room","op_member_openid":"admin"}),
    )
    .await
    .unwrap();
    assert!(adapter.status().detail.unwrap().contains("已加入群"));
    ingest::accept(
        &adapter,
        "GROUP_DEL_ROBOT",
        &json!({"timestamp":5,"group_openid":"room"}),
    )
    .await
    .unwrap();
    assert!(adapter.status().detail.unwrap().contains("已移出群"));
    // 无效群标识不改变状态，也不入库消息。
    ingest::accept(
        &adapter,
        "GROUP_MSG_RECEIVE",
        &json!({"timestamp":3,"group_openid":"bad id"}),
    )
    .await
    .unwrap();
    assert!(adapter.status().detail.unwrap().contains("已移出群"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM messages")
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

fn rand_suffix()->String{format!("{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())}

#[tokio::test]
async fn official_media_preflight_rejects_mixed_payloads_and_paths_outside_data(){
    use base64::Engine;
    let root=std::env::temp_dir().join(format!("yt-official-preflight-{}",rand_suffix()));std::fs::create_dir_all(&root).unwrap();
    let db=root.join("test.db");let png=format!("base64://{}",base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nfixture"));
    for segments in [json!([{"type":"image","data":{"file":png}},{"type":"image","data":{"file":png}}]),json!([{"type":"video","data":{"file":"file:///etc/passwd"}}]),json!([{"type":"image","data":{"file":"https://example.org/a.png"}}]),json!([{"type":"image","data":{"file":"base64://YWJj"}}])]{assert!(media::prepare(&db,&segments).await.is_err());}
    let outside=root.with_extension("png");std::fs::write(&outside,b"\x89PNG\r\n\x1a\nfixture").unwrap();
    assert!(media::prepare(&db,&json!([{"type":"image","data":{"file":yuantuan_core::meme::file_url(&outside)}}])).await.is_err());
    let gif=b"GIF89a-original-animated-bytes";let result=media::prepare(&db,&json!([{"type":"image","data":{"file":format!("base64://{}",base64::engine::general_purpose::STANDARD.encode(gif))}}])).await.unwrap();
    let Some(media::Media::Image(data)) = result.media else { panic!("expected image") };
    assert_eq!(base64::engine::general_purpose::STANDARD.decode(data).unwrap(),gif);
    std::fs::remove_file(outside).unwrap();
}

#[tokio::test]
async fn official_mp4_replies_upload_inline_or_in_parts_and_keep_the_original_target() {
    use axum::{body::Bytes, extract::DefaultBodyLimit, routing::put};
    use base64::Engine;
    use md5::{Digest, Md5};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const MP4: &[u8] = b"\0\0\0\x18ftypmp42\0\0\0\0";
    const BLOCK: usize = 5 * 1024 * 1024;
    let root = std::env::temp_dir().join(format!("yt-official-video-{}", rand_suffix()));
    std::fs::create_dir_all(root.join("plugins/social-media/artifacts")).unwrap();
    let path = root.join("test.db");
    let file = root.join("plugins/social-media/artifacts/video.mp4");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let mut adapter = OfficialQq::new(OfficialQqConfig {
        enabled: true, app_id: "123".into(), app_secret: "fixture".into(), ..Default::default()
    }, path.clone(), EventBus::default()).unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let finished = Arc::new(AtomicUsize::new(0));
    let count = finished.clone();
    let router = Router::new()
        .route("/token", post(|| async { Json(json!({"access_token":"test","expires_in":7200})) }))
        .route("/v2/groups/room/files", post(|Json(body): Json<Value>| async move {
            assert_eq!(body["file_type"], 2);
            assert_eq!(body["srv_send_msg"], false);
            assert_eq!(base64::engine::general_purpose::STANDARD.decode(body["file_data"].as_str().unwrap()).unwrap(), MP4);
            Json(json!({"file_info":"room-video"}))
        }))
        .route("/v2/users/member/upload_prepare", post(move |Json(body): Json<Value>| async move {
            assert_eq!(body["file_type"], 2);
            assert_eq!(body["file_size"], BLOCK + 7);
            let mut data = MP4.to_vec();
            data.resize(BLOCK + 7, 42);
            assert_eq!(body["md5"], format!("{:x}", Md5::digest(&data)));
            assert_eq!(body["md5_10m"], body["md5"]);
            assert_eq!(body["sha1"], format!("{:x}", sha1::Sha1::digest(data)));
            Json(json!({"upload_id":"test-upload","block_size":BLOCK.to_string(),"parts":[
                {"index":2,"presigned_url":format!("http://{addr}/cos/2")},
                {"index":1,"presigned_url":format!("http://{addr}/cos/1")}
            ]}))
        }))
        .route("/cos/{part}", put(|Path(part): Path<usize>, headers: HeaderMap, data: Bytes| async move {
            assert!(!headers.contains_key("authorization") && !headers.contains_key("x-union-appid"));
            if part == 1 {
                assert_eq!(data.len(), BLOCK);
                assert!(data.starts_with(MP4));
            } else {
                assert_eq!(&data[..], &[42; 7]);
            }
        }).layer(DefaultBodyLimit::max(BLOCK)))
        .route("/v2/users/member/upload_part_finish", post(move |Json(body): Json<Value>| {
            let count = count.clone();
            async move {
                let index = count.fetch_add(1, Ordering::SeqCst) + 1;
                assert_eq!(body["upload_id"], "test-upload");
                assert_eq!(body["part_index"], index);
                assert_eq!(body["block_size"], if index == 1 { BLOCK } else { 7 });
                if index == 2 { assert_eq!(body["md5"], format!("{:x}", Md5::digest([42; 7]))); }
                Json(json!({}))
            }
        }))
        .route("/v2/users/member/files", post(|Json(body): Json<Value>| async move {
            assert_eq!(body, json!({"upload_id":"test-upload"}));
            Json(json!({"file_info":"member-video"}))
        }))
        .route("/v2/{scope}/{recipient}/messages", post(|Path((scope, recipient)): Path<(String,String)>, Json(body): Json<Value>| async move {
            assert!(matches!((scope.as_str(),recipient.as_str()), ("groups","room") | ("users","member")));
            assert_eq!(body["media"]["file_info"], format!("{recipient}-video"));
            assert_eq!(body["msg_id"], format!("{recipient}-source"));
            assert_eq!(body["msg_seq"], 1);
            assert_eq!(body["msg_type"], 7);
            assert_eq!(body["content"], "作品标题");
            Json(json!({"id":"video-receipt"}))
        }));
    let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let inner = Arc::get_mut(&mut adapter.0).unwrap();
    inner.token_url = format!("http://{addr}/token");
    inner.api_root = format!("http://{addr}");

    let segments = json!([{"type":"video","data":{"file":yuantuan_core::meme::file_url(&file)}},
                          {"type":"text","data":{"text":"作品标题"}}]);
    std::fs::write(&file, b"not a real mp4").unwrap();
    assert!(media::prepare(&path, &segments).await.is_err());
    std::fs::write(&file, MP4).unwrap();
    std::fs::OpenOptions::new().write(true).open(&file).unwrap().set_len(100*1024*1024 + 1).unwrap();
    assert!(media::prepare(&path, &segments).await.is_err());
    for (event, mut body, chat_type) in [
        ("GROUP_AT_MESSAGE_CREATE", json!({"id":"room-source","group_openid":"room","author":{"member_openid":"member"},"content":"下载"}), ChatType::Group),
        ("C2C_MESSAGE_CREATE", json!({"id":"member-source","author":{"user_openid":"member"},"content":"下载"}), ChatType::Private),
    ] {
        body["timestamp"] = json!(sqlx::query_scalar::<_, String>("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')").fetch_one(&mut *c).await.unwrap());
        ingest::accept(&adapter, event, &body).await.unwrap();
        let (anchor_msg_id,chat_id) = sqlx::query_as("SELECT msg_id,chat_id FROM messages ORDER BY msg_id DESC LIMIT 1").fetch_one(&mut *c).await.unwrap();
        let mut data = MP4.to_vec();
        if chat_type == ChatType::Private { data.resize(BLOCK + 7, 42); }
        std::fs::write(&file, data).unwrap();
        let req = SendRequest {
            chat_type, target: 0, operation: SendOperation::Message,
            platform_reply: Some(PlatformReply { platform: QQ_OFFICIAL_ID, chat_id, anchor_msg_id }),
            segments: segments.clone(),
        };
        let mut mixed = req.clone();
        mixed.segments[1] = json!({"type":"image","data":{"file":"base64://broken"}});
        assert!(adapter.send(mixed).await.is_err());
        let receipt = adapter.send(req).await.unwrap();
        assert_eq!(receipt["platform_message_id"], "video-receipt");
    }
    assert_eq!(finished.load(Ordering::SeqCst), 2);
    server.abort();
    let database = c.database();
    drop(c);
    database.close().await;
    std::fs::remove_dir_all(root).unwrap();
}
