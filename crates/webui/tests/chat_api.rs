use serde_json::{json, Value};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};
use yuantuan_adapter_webchat::WebChat;
use yuantuan_core::db;
use yuantuan_webui::{serve_on, Extras};

struct Rig {
    dir: PathBuf,
    base: String,
    http: reqwest::Client,
    token: String,
    server: tokio::task::JoinHandle<()>,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.server.abort();
    }
}

#[tokio::test]
async fn bot_memories_are_authenticated_versioned_and_separate_from_channels() {
    let r = Rig::start().await;
    let path = "/api/memories/self";
    let url = format!("{}{path}", r.base);
    let add = json!({"action":"add","kind":"preference","content":"我喜欢用水彩画天空","cues":["调色盘","绘画"]});
    for req in [r.http.get(&url), r.http.post(&url).json(&add)] {
        assert_eq!(
            req.send().await.unwrap().status(),
            reqwest::StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        r.post(
            path,
            json!({"action":"add","kind":"note","content":"我的密钥有风险"})
        )
        .await
        .0,
        reqwest::StatusCode::BAD_REQUEST
    );
    for cues in [
        json!(["雨"]),
        json!(["密钥"]),
        json!(["链接", "新手", "画纸", "颜料", "水彩", "画架"]),
    ] {
        let mut invalid = add.clone();
        invalid["cues"] = cues;
        assert_eq!(
            r.post(path, invalid).await.0,
            reqwest::StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(r.post(path, add).await.0, reqwest::StatusCode::OK);
    let preview = r.get("/api/memories/self?view=recall&search=调色盘").await;
    assert_eq!(preview["items"][0]["content"], "我喜欢用水彩画天空");
    assert!(preview["items"][0].get("cues").is_none());
    assert_eq!(
        r.get("/api/memories/self?view=recall&search=枫叶").await["items"],
        json!([])
    );
    let diary = r.get("/api/memories/self?view=growth").await;
    assert_eq!(
        diary["days"][0]["metrics"]["notes"],
        json!(["我喜欢用水彩画天空"])
    );
    assert_eq!(diary["page"], 1);
    let page = r.get("/api/memories/self?status=active&search=水彩").await;
    assert_eq!(page["counts"]["active"],1);
    let item=&page["items"][0];
    assert_eq!(item["origin"],"manual");
    assert_eq!(item["revision"],1);
    assert!(item.get("source_id").is_none());
    let id = &item["id"];
    let edit =
        json!({"action":"edit","id":id,"revision":1,"kind":"note","content":"我喜欢画彩色的云"});
    assert_eq!(r.post(path, edit.clone()).await.0, reqwest::StatusCode::OK);
    assert_eq!(r.post(path, edit).await.0, reqwest::StatusCode::CONFLICT);
    let pin = json!({"action":"set_important","id":id,"revision":2,"important":true});
    assert_eq!(r.post(path, pin.clone()).await.0, reqwest::StatusCode::OK);
    assert_eq!(r.post(path, pin).await.0, reqwest::StatusCode::CONFLICT);
    let pinned = r.get("/api/memories/self?search=调色盘").await;
    assert_eq!(pinned["items"][0]["important"], true);
    assert_eq!(pinned["items"][0]["cues"], json!(["调色盘", "绘画"]));
    assert_eq!(
        r.post(
            path,
            json!({"action":"set_active","id":id,"revision":3,"active":false})
        )
        .await
        .0,
        reqwest::StatusCode::OK
    );
    assert_eq!(
        r.get("/api/memories/self?view=recall&search=调色盘").await["items"],
        json!([])
    );
    assert!(!r
        .get("/api/memories/self?view=growth")
        .await
        .to_string()
        .contains("彩色的云"));
    assert_eq!(r.get("/api/memories/self?status=active").await["total"], 0);
    assert_eq!(r.get(path).await["counts"]["paused"], 1);
    assert_eq!(
        r.post(path, json!({"action":"delete","id":id,"revision":4}))
            .await
            .0,
        reqwest::StatusCode::OK
    );
    assert_eq!(r.get(path).await["total"], 0);
}

impl Rig {
    async fn start() -> Self {
        let dir: PathBuf = std::env::temp_dir().join(format!(
            "yt-chat-ui-{}-{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("db.sqlite");
        let mut conn = db::connect(&path).await.unwrap();
        db::migrate(&mut conn).await.unwrap();
        drop(conn);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut extras = Extras::for_test(dir.join("config.toml"), dir.join("providers.toml"));
        std::fs::write(dir.join("providers.toml"), "[provider.mock]\nbase_url=\"http://127.0.0.1:9\"\napi_key_env=\"sk-test-private\"\nmodels=[\"base\",\"chosen\"]\n[roles]\nbot_chat={provider=\"mock\",model=\"base\"}\n").unwrap();
        *extras.llm_slot.write().unwrap()=Some(std::sync::Arc::new(yuantuan_core::llm::LlmGateway::load(&dir.join("providers.toml")).unwrap()));
        extras.web_chat = Some(WebChat::new(path.clone(), extras.bus.clone()));
        let server = tokio::spawn(async move { serve_on(listener, path, extras).await.unwrap() });
        let http = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{port}");
        let deadline = Instant::now() + Duration::from_secs(20);
        while http.get(format!("{base}/healthz")).send().await.is_err() {
            assert!(Instant::now() < deadline);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let login: Value = http
            .post(format!("{base}/api/auth/login"))
            .json(&json!({"password":"chat-test"}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        Self {
            dir,
            base,
            http,
            token: login["token"].as_str().unwrap().to_owned(),
            server,
        }
    }

    async fn get(&self, path: &str) -> Value {
        let response = self
            .http
            .get(format!("{}{path}", self.base))
            .bearer_auth(&self.token)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::OK, "{path}");
        response.json().await.unwrap()
    }

    async fn post(&self, path: &str, body: Value) -> (reqwest::StatusCode, Value) {
        let response = self
            .http
            .post(format!("{}{path}", self.base))
            .bearer_auth(&self.token)
            .json(&body)
            .send()
            .await
            .unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }
}

#[tokio::test]
async fn conversation_model_and_metrics_are_authenticated_persisted_and_isolated() {
    let r=Rig::start().await;
    let (_,a)=r.post("/api/chat/sessions",json!({})).await;
    let (_,b)=r.post("/api/chat/sessions",json!({})).await;
    let a=a["chat_id"].as_str().unwrap();let b=b["chat_id"].as_str().unwrap();
    let put=|value|r.http.put(format!("{}/api/chat/model",r.base)).bearer_auth(&r.token).json(&value);
    assert_eq!(r.http.get(format!("{}/api/chat/runtime?chat_id={a}",r.base)).send().await.unwrap().status(),reqwest::StatusCode::UNAUTHORIZED);
    assert_eq!(r.http.put(format!("{}/api/chat/model",r.base)).json(&json!({"chat_id":a,"selection":null})).send().await.unwrap().status(),reqwest::StatusCode::UNAUTHORIZED);
    let choice=json!({"provider":"mock","model":"chosen","context_window":32768});
    assert_eq!(put(json!({"chat_id":a,"selection":choice})).send().await.unwrap().status(),reqwest::StatusCode::OK);
    let saved=r.get(&format!("/api/chat/runtime?chat_id={a}")).await;
    assert_eq!(saved["selection"],choice);
    assert!(saved["bindings"].as_array().unwrap().iter().any(|b|b["role"]=="chat"&&b["model"]=="base"));
    assert!(!saved.to_string().contains("sk-test-private"));
    assert!(r.get(&format!("/api/chat/runtime?chat_id={b}")).await["selection"].is_null());
    for invalid in [json!({"provider":"bad","model":"chosen","context_window":null}),json!({"provider":"mock","model":"chosen","context_window":10})] {
        assert_eq!(put(json!({"chat_id":a,"selection":invalid})).send().await.unwrap().status(),reqwest::StatusCode::BAD_REQUEST);
    }
    let mut c=db::connect(&r.dir.join("db.sqlite")).await.unwrap();
    for (chat,input,output) in [(a,Some(120_i64),Some(25_i64)),(b,None,None)] {
        sqlx::query("INSERT INTO llm_call_metrics(chat_id,anchor_msg_id,role,provider,model,prompt_tokens,completion_tokens,elapsed_ms,queue_ms,context_window,created_at) VALUES(?,1,'chat','mock','chosen',?,?,2500,100,32768,unixepoch())")
            .bind(chat).bind(input).bind(output).execute(&mut *c).await.unwrap();
    }
    let calls=r.get(&format!("/api/chat/runtime?chat_id={a}")).await;
    assert_eq!(calls["calls"].as_array().unwrap().len(),1);
    assert_eq!(calls["calls"][0]["tokens_per_second"],10.0);
    assert_eq!(calls["calls"][0]["prompt_tokens"],120);
    assert!(r.get(&format!("/api/chat/runtime?chat_id={b}")).await["calls"][0]["tokens_per_second"].is_null());
    assert_eq!(put(json!({"chat_id":a,"selection":null})).send().await.unwrap().status(),reqwest::StatusCode::OK);
    assert!(r.get(&format!("/api/chat/runtime?chat_id={a}")).await["selection"].is_null());
}

#[tokio::test]
async fn chat_endpoints_require_auth_and_validate_input() {
    let r = Rig::start().await;
    for path in [
        "/api/chat/sessions",
        "/api/chat/messages?chat_id=web-chat_private_abc",
        "/api/chat/status",
    ] {
        assert_eq!(
            r.http
                .get(format!("{}{path}", r.base))
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        r.http
            .post(format!("{}/api/chat/send", r.base))
            .json(&json!({"chat_id":"web-chat_private_abc","text":"在吗"}))
            .send()
            .await
            .unwrap()
            .status(),
        reqwest::StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        r.post("/api/chat/send", json!({"chat_id":"dm_42","text":"在吗"}))
            .await
            .0,
        reqwest::StatusCode::BAD_REQUEST
    );
    let (status, session) = r.post("/api/chat/sessions", json!({})).await;
    assert_eq!(status, reqwest::StatusCode::OK);
    let chat_id = session["chat_id"].as_str().unwrap().to_owned();
    assert!(chat_id.starts_with("web-chat_private_"));
    assert_eq!(
        r.post("/api/chat/send", json!({"chat_id":chat_id,"text":"   "}))
            .await
            .0,
        reqwest::StatusCode::BAD_REQUEST
    );
    assert_eq!(
        r.post(
            "/api/chat/send",
            json!({"chat_id":"web-chat_private_missing","text":"在吗"})
        )
        .await
        .0,
        reqwest::StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn media_endpoint_requires_a_session_and_reports_unknown_attachments() {
    let r = Rig::start().await;
    for url in [
        format!("{}/api/chat/media/1", r.base),
        format!("{}/api/chat/media/1?token=wrong", r.base),
    ] {
        assert_eq!(
            r.http.get(url).send().await.unwrap().status(),
            reqwest::StatusCode::UNAUTHORIZED
        );
    }
    let missing = r
        .http
        .get(format!("{}/api/chat/media/999?token={}", r.base, r.token))
        .send()
        .await
        .unwrap();
    assert_eq!(missing.status(), reqwest::StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn chat_upload_rejects_unreadable_input_and_serves_only_normalized_pixels() {
    let r = Rig::start().await;
    let (_, session) = r.post("/api/chat/sessions", json!({})).await;
    let id = session["chat_id"].as_str().unwrap();
    for bad in ["http://example.invalid/file","bm90IGFuIGltYWdl","iVBORw0KGgo="] {
        let (status, _) = r.post("/api/chat/send", json!({"chat_id":id,"image_base64":bad})).await;
        assert_eq!(status, reqwest::StatusCode::BAD_REQUEST);
    }
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let (status, sent) = r.post("/api/chat/send",json!({"chat_id":id,"image_base64":png})).await;
    assert_eq!(status, reqwest::StatusCode::OK);
    let page=r.get(&format!("/api/chat/messages?chat_id={id}")).await;
    let messages=page["messages"].as_array().unwrap();
    assert_eq!(messages.len(),1);
    let row=&messages[0];
    assert_eq!(row["msg_id"],sent["msg_id"]);
    assert_eq!(row["has_image"],true);
    assert_eq!(row["images"].as_array().unwrap().len(),1);
    let url=row["images"][0].as_str().unwrap();
    assert!(url.starts_with("/api/chat/media/"));
    assert!(!page.to_string().contains(png));
    let response=r.http.get(format!("{}{url}?token={}",r.base,r.token)).send().await.unwrap();
    assert_eq!(response.status(),reqwest::StatusCode::OK);
    assert_eq!(response.headers()["content-type"],"image/png");
    assert!(response.bytes().await.unwrap().starts_with(b"\x89PNG\r\n\x1a\n"));
    let mut c=db::connect(&r.dir.join("db.sqlite")).await.unwrap();
    let stored:(String,String)=sqlx::query_as("SELECT url,status FROM message_images WHERE msg_id=?")
        .bind(sent["msg_id"].as_i64().unwrap()).fetch_one(&mut *c).await.unwrap();
    assert_eq!(stored, ("".to_owned(),"pending".to_owned()));
}

#[tokio::test]
async fn chat_session_round_trip_exposes_native_messages_and_status() {
    let r = Rig::start().await;
    let (_, session) = r.post("/api/chat/sessions", json!({"title":"日常"})).await;
    let chat_id = session["chat_id"].as_str().unwrap().to_owned();
    let (status, sent) = r
        .post("/api/chat/send", json!({"chat_id":chat_id,"text":"你好云团"}))
        .await;
    assert_eq!(status, reqwest::StatusCode::OK);
    let msg_id = sent["msg_id"].as_i64().unwrap();
    let sessions = r.get("/api/chat/sessions").await;
    assert_eq!(sessions["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(sessions["sessions"][0]["title"], "日常");
    assert_eq!(sessions["sessions"][0]["message_count"], 1);
    let messages = r
        .get(&format!("/api/chat/messages?chat_id={chat_id}&after_id=0"))
        .await;
    let items = messages["messages"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["msg_id"], msg_id);
    assert_eq!(items[0]["sender"], "user");
    assert_eq!(items[0]["text"], "你好云团");
    assert_eq!(items[0]["state"], "pending");
    let tail = r
        .get(&format!(
            "/api/chat/messages?chat_id={chat_id}&after_id={msg_id}"
        ))
        .await;
    assert!(tail["messages"].as_array().unwrap().is_empty());
    let status = r.get("/api/chat/status").await;
    assert_eq!(status["platform"], "web_chat");
    assert_eq!(status["state"], "online");
    assert_eq!(status["model_ready"], false);
}

#[tokio::test]
async fn chat_picture_order_is_atomic_and_legacy_single_uploads_can_coexist() {
    let r = Rig::start().await;
    let (_, session) = r.post("/api/chat/sessions", json!({})).await;
    let id = session["chat_id"].as_str().unwrap();
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let mut c = db::connect(&r.dir.join("db.sqlite")).await.unwrap();
    for bad in [
        json!({"chat_id":id,"text":"无效","image_base64":png,"images_base64":[png]}),
        json!({"chat_id":id,"images_base64":[png,png,png,png]}),
        json!({"chat_id":id,"images_base64":[png,"bad",png]}),
    ] {
        assert_eq!(
            r.post("/api/chat/send", bad).await.0,
            reqwest::StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM web_chat_media")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM messages")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        0
    );
    let send = json!({"chat_id":id,"text":"第三张是什么？","images_base64":[png,png,png]});
    sqlx::query(
        "CREATE TRIGGER fail_last BEFORE INSERT ON message_images WHEN NEW.image_index=2
        BEGIN SELECT RAISE(ABORT,'simulate interrupted write'); END",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    assert_eq!(
        r.post("/api/chat/send", send.clone()).await.0,
        reqwest::StatusCode::INTERNAL_SERVER_ERROR
    );
    assert_eq!(
        std::fs::read_dir(r.dir.join("chat-media")).unwrap().count(),
        0
    );
    sqlx::query("DROP TRIGGER fail_last")
        .execute(&mut *c)
        .await
        .unwrap();
    let (status, sent) = r.post("/api/chat/send", send).await;
    assert_eq!(status, reqwest::StatusCode::OK);
    let (status, _) = r
        .post("/api/chat/send", json!({"chat_id":id,"image_base64":png}))
        .await;
    assert_eq!(status, reqwest::StatusCode::OK);
    let page = r.get(&format!("/api/chat/messages?chat_id={id}")).await;
    let messages = page["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 2);
    let slots:Vec<(i64,i64)>=sqlx::query_as(
        "SELECT i.image_index,f.id FROM message_images i JOIN messages m USING(msg_id)
        JOIN web_chat_media f ON f.platform_message_id=m.external_msg_id AND f.chat_id=m.chat_id AND f.image_index=i.image_index
        WHERE i.msg_id=? ORDER BY i.image_index"
    ).bind(sent["msg_id"].as_i64().unwrap()).fetch_all(&mut *c).await.unwrap();
    assert_eq!(slots.len(), 3);
    for (index, (slot, media)) in slots.into_iter().enumerate() {
        assert_eq!(index as i64, slot);
        assert_eq!(
            messages[0]["images"][index],
            format!("/api/chat/media/{media}")
        );
    }
    assert_eq!(messages[0]["media"].as_array().unwrap().len(), 3);
    assert_eq!(messages[1]["images"].as_array().unwrap().len(), 1);
    assert!(!page.to_string().contains(png));
}

#[tokio::test]
async fn trace_latency_uses_the_first_real_delivery_in_the_same_chat() {
    let r = Rig::start().await;
    let mut c = db::connect(&r.dir.join("db.sqlite")).await.unwrap();
    sqlx::query("INSERT OR IGNORE INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1),('human',1,1)").execute(&mut *c).await.unwrap();
    sqlx::query(
        "INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,ts,reply_anchor_id) VALUES
        (10,'a','private','human',100,NULL),(11,'a','private','human',101,NULL),
        (12,'b','private','self',105,10),(13,'a','private','human',106,10),
        (14,'a','private','self',108,10),(15,'a','private','self',110,10)",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    for id in [10, 11] {
        sqlx::query("INSERT INTO events(kind,payload,ts) VALUES('DecisionMade',?,104)")
            .bind(json!({"chat_id":"a","chat_type":"private","anchor_msg_id":id,"action":"reply","elapsed_ms":314,"policy":{"review_requested":true}}).to_string())
            .execute(&mut *c).await.unwrap();
    }
    sqlx::query("INSERT INTO llm_call_metrics(chat_id,anchor_msg_id,role,provider,model,elapsed_ms,queue_ms,created_at)
        VALUES('a',10,'chat','mock','test',850,60,107),('b',10,'chat','mock','test',500,80,108),
              ('a',10,'router','mock','test',301,1,104),('a',10,'chat','mock','test',50,22,103),
              ('a',10,'agent','mock','test',555,821,108)").execute(&mut *c).await.unwrap();
    sqlx::query(
        "INSERT INTO message_images(msg_id,image_index,url,status,content_hash)
        VALUES(10,0,'','ready','source')",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    sqlx::query("INSERT INTO image_reviews(source_msg_id,image_index,review_msg_id,content_hash,region,observation)
        VALUES(10,0,11,'source','bottom_right','private-crop')").execute(&mut *c).await.unwrap();
    let items = r.get("/api/events?kind=DecisionMade").await;
    assert_eq!(
        items["events"][0]["payload"]["timing"]["first_reply_secs"],
        Value::Null
    );
    assert_eq!(
        items["events"][1]["payload"]["timing"],
        json!({"to_decision_secs":4,"first_reply_secs":8,"chat_ms":900,"longest_chat_ms":850,
            "router_ms":301,"queue_ms":60,"review_saved":false})
    );
    assert_eq!(
        items["events"][0]["payload"]["timing"]["review_saved"],
        true
    );
    assert!(items["events"][0]["payload"]["timing"]["queue_ms"].is_null());
    assert!(!items.to_string().contains("private-crop"));
    assert_eq!(items["events"][1]["payload"]["elapsed_ms"], 314);
    for (chat, id, code) in [("a",10,"timeout"), ("b",10,"image_source"), ("a",10,"private-detail"), ("a",11,"image_provider")] {
        sqlx::query("INSERT INTO events(kind,payload,ts) VALUES('RuntimeFailure',?,105)")
            .bind(json!({"chat_id":chat,"chat_type":"private","source_msg_id":id,"stage":"image_review","code":code}).to_string())
            .execute(&mut *c).await.unwrap();
    }
    let failed = r.get("/api/events?kind=DecisionMade").await;
    assert_eq!(failed["events"][1]["payload"]["timing"]["review_failure"], "timeout");
    assert!(failed["events"][0]["payload"]["timing"]["review_failure"].is_null());
    assert!(!failed.to_string().contains("private-detail"));
    for (kind, data) in [
        ("ChatLengthRecovery", json!({"source_msg_id":10,"recovered":false})),
        ("ChatLengthRecovery", json!({"source_msg_id":11,"recovered":true})),
        ("ChatLengthRecovery", json!({"source_msg_id":11,"recovered":"false"})),
        ("ImageReviewCompleted", json!({"source_msg_id":11,"attempts":0,"elapsed_ms":418})),
        ("ImageReviewCompleted", json!({"source_msg_id":11,"attempts":3,"elapsed_ms":1})),
        ("ImageReviewCompleted", json!({"source_msg_id":10,"attempts":1,"elapsed_ms":999})),
    ] {
        let mut payload = data;
        payload["chat_id"] = json!("a");
        payload["chat_type"] = json!("private");
        payload["text"] = json!("private-pixels");
        sqlx::query("INSERT INTO events(kind,payload,ts) VALUES(?,?,105)")
            .bind(kind).bind(payload.to_string()).execute(&mut *c).await.unwrap();
    }
    let page = r.get("/api/events?kind=DecisionMade").await;
    let done = &page["events"][0]["payload"]["timing"];
    let stopped = &page["events"][1]["payload"]["timing"];
    assert_eq!(done["review_attempts"], 0);
    assert_eq!(done["review_ms"], 418);
    assert_eq!(done["chat_recovery"], "recovered");
    assert_eq!(stopped["chat_recovery"], "failed");
    assert!(stopped["review_attempts"].is_null());
    assert!(!page.to_string().contains("private-pixels"));
    // Same source and second, different decision. Paging must not attach a
    // later retry to the older decision when the newer row isn't visible.
    let later = sqlx::query("INSERT INTO events(kind,payload,ts) VALUES('DecisionMade',?,105)")
        .bind(json!({"chat_id":"a","chat_type":"private","anchor_msg_id":10,"action":"reply"}).to_string())
        .execute(&mut *c).await.unwrap().last_insert_rowid();
    for (chat, ok) in [("a", true), ("b", false)] {
        sqlx::query("INSERT INTO events(kind,payload,ts) VALUES('ChatLengthRecovery',?,105)")
            .bind(json!({"chat_id":chat,"chat_type":"private","source_msg_id":10,"recovered":ok}).to_string())
            .execute(&mut *c).await.unwrap();
    }
    let latest = r.get("/api/events?kind=DecisionMade&limit=1").await;
    assert_eq!(latest["events"][0]["payload"]["timing"]["chat_recovery"], "recovered");
    let earlier = r.get(&format!("/api/events?kind=DecisionMade&before_id={later}")).await;
    assert_eq!(earlier["events"][1]["payload"]["timing"]["chat_recovery"], "failed");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM events WHERE payload LIKE '%timing%'")
            .fetch_one(&mut *c)
            .await
            .unwrap(),
        0
    );
}
