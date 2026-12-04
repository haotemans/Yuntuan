use serde_json::{json, Value};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};
use yuantuan_adapter_webchat::WebChat;
use yuantuan_core::db;
use yuantuan_webui::{serve_on, Extras};

struct Rig {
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
