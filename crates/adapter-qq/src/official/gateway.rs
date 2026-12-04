use super::{ingest, OfficialQq};
use anyhow::{anyhow, bail, ensure, Context, Result};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::{
    net::TcpStream,
    time::{self, Instant},
};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{protocol::WebSocketConfig, Message},
    MaybeTlsStream, WebSocketStream,
};

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;
const HANDSHAKE: Duration = Duration::from_secs(20);
const INTENTS: u64 = 1 << 25;

#[derive(Default)]
pub(super) struct Session {
    id: Option<String>,
    sequence: Option<u64>,
    ready_at: Option<Instant>,
    resume_failures: u8,
}

impl Session {
    fn identify(&self, token: &str) -> Value {
        let token = format!("QQBot {token}");
        if let (Some(id), Some(seq)) = (&self.id, self.sequence) {
            json!({"op":6,"d":{"token":token,"session_id":id,"seq":seq}})
        } else {
            json!({"op":2,"d":{"token":token,"intents":INTENTS,"shard":[0,1]}})
        }
    }
}

#[derive(Debug)]
struct Closed(u16);
#[derive(Debug)]
struct Reconnect;
impl std::fmt::Display for Reconnect {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "QQ 官方网关请求续接")
    }
}
impl std::error::Error for Reconnect {}

impl std::fmt::Display for Closed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "QQ 官方网关断开（{}）", self.0)
    }
}

impl std::error::Error for Closed {}

impl OfficialQq {
    pub(super) async fn run_gateway(&self) {
        let mut session = Session::default();
        let mut delay = Duration::from_secs(2);
        loop {
            let Err(error) = self.connect_gateway(&mut session).await else {
                return;
            };
            let lived = session.ready_at.take().map(|v| v.elapsed());
            if lived.is_some_and(|v| v >= Duration::from_secs(60)) {
                delay = Duration::from_secs(2);
            }
            if lived.is_none() && session.id.is_some() {
                session.resume_failures = session.resume_failures.saturating_add(1);
                if session.resume_failures >= 3 {
                    session = Session::default();
                }
            }
            let code = error.downcast_ref::<Closed>().map(|e| e.0);
            if matches!(
                code,
                Some(4001 | 4002 | 4010 | 4011 | 4012 | 4013 | 4014 | 4914 | 4915)
            ) {
                self.set_status(
                    "error",
                    Some(format!(
                        "QQ 网关拒绝连接（{}），请核对账号、权限及连接参数",
                        code.unwrap()
                    )),
                );
                return;
            }
            if matches!(code, Some(4004 | 4006 | 4007 | 4900..=4913)) {
                session = Session::default();
            }
            if code == Some(4004) {
                self.0.token.lock().await.take();
            }
            let requested = error.is::<Reconnect>();
            let wait = if code == Some(4008) {
                Duration::from_secs(60)
            } else if requested && lived.is_some() {
                Duration::from_secs(1)
            } else {
                delay
            };
            if requested && lived.is_some() {
                tracing::info!(
                    online_secs = lived.unwrap().as_secs(),
                    "QQ 官方网关主动轮换，准备续接"
                );
            } else {
                tracing::warn!(error=%error,close_code=code,retry_secs=wait.as_secs(),"QQ 官方机器人将重连");
            }
            self.set_status("reconnecting", Some(error.to_string()));
            time::sleep(wait).await;
            delay = (delay * 2).min(Duration::from_secs(60));
        }
    }

    async fn connect_gateway(&self, session: &mut Session) -> Result<()> {
        let token = self.token().await?;
        let url = self.gateway_url(&token).await?;
        let options = WebSocketConfig::default()
            .max_message_size(Some(1024 * 1024))
            .max_frame_size(Some(1024 * 1024));
        let (mut socket, _) = time::timeout(
            HANDSHAKE,
            connect_async_with_config(url.as_str(), Some(options), false),
        )
        .await
        .context("QQ 官方网关握手超时")?
        .context("QQ 官方网关握手失败")?;
        self.run_socket(&mut socket, session, &token).await
    }

    pub(super) async fn run_socket(
        &self,
        socket: &mut Socket,
        session: &mut Session,
        token: &str,
    ) -> Result<()> {
        let hello = time::timeout(HANDSHAKE, next_payload(socket))
            .await
            .context("QQ 官方网关未发送握手信息")??;
        ensure!(hello["op"] == 10, "QQ 官方网关握手事件无效");
        let millis = hello["d"]["heartbeat_interval"]
            .as_u64()
            .filter(|v| (20..=120_000).contains(v))
            .context("QQ 官方网关的心跳周期无效")?;
        // A successful Resume replays dispatches BEFORE its final RESUMED event.
        // Fresh Identify still requires READY before accepting any business data.
        let replaying = session.id.is_some() && session.sequence.is_some();
        send_payload(socket, session.identify(token)).await?;
        let interval = Duration::from_millis(millis);
        let mut heartbeat = time::interval_at(Instant::now() + interval, interval);
        heartbeat.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
        let deadline = time::sleep(HANDSHAKE);
        tokio::pin!(deadline);
        let mut ready = false;
        let mut acknowledged = true;
        loop {
            tokio::select! {
                _ = &mut deadline, if !ready => bail!("QQ 官方网关未确认连接"),
                _ = heartbeat.tick() => {
                    ensure!(acknowledged, "QQ 官方网关未确认心跳");
                    send_payload(socket, json!({"op":1,"d":session.sequence})).await?;
                    acknowledged = false;
                }
                result = next_payload(socket) => {
                    let event = result?;
                    match event["op"].as_u64() {
                        Some(0) => {
                            let kind = event["t"].as_str().unwrap_or_default();
                            match kind {
                                "READY" => {
                                    session.id = Some(event["d"]["session_id"].as_str()
                                        .filter(|id| !id.is_empty() && id.len() <= 512)
                                        .context("QQ 官方网关会话编号无效")?.to_owned());
                                    ready = true;
                                }
                                "RESUMED" => ready = session.id.is_some(),
                                _ if ready || replaying => {
                                    // Event names only; never record raw payloads, tokens,
                                    // message_scene authentication data or chat contents.
                                    let event_name = if kind.len() <= 64
                                        && kind.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_') {
                                        kind
                                    } else {
                                        "UNRECOGNIZED"
                                    };
                                    tracing::info!(event=event_name,sequence=?event["s"].as_u64(),"QQ 官方网关事件已接收");
                                    if let Err(error) = ingest::accept(self, kind, &event["d"]).await {
                                        tracing::error!(event=event_name,error=%error,"QQ 官方消息处理失败");
                                        return Err(error);
                                    }
                                }
                                _ => {
                                    tracing::warn!("QQ 官方新连接在 READY 前收到业务事件，未处理");
                                    continue;
                                },
                            }
                            if let Some(seq) = event["s"].as_u64() { session.sequence = Some(seq); }
                            if replaying && !ready {
                                // A large but progressing backlog must not trip the
                                // initial handshake timeout while awaiting RESUMED.
                                deadline.as_mut().reset(Instant::now() + HANDSHAKE);
                            }
                            if ready && self.status().state != "online" {
                                session.ready_at=Some(Instant::now());
                                session.resume_failures=0;
                                tracing::info!(event=kind,"QQ 官方机器人网关已连接");
                                self.set_status("online", None);
                            }
                        }
                        Some(1) => {
                            send_payload(socket, json!({"op":1,"d":session.sequence})).await?;
                            acknowledged=false;
                            heartbeat.reset();
                        }
                        Some(7) => return Err(Reconnect.into()),
                        Some(9) => {
                            if event["d"] != true { *session = Session::default(); }
                            bail!("QQ 官方网关会话需要重新建立");
                        }
                        Some(11) => acknowledged = true,
                        _ => {}
                    }
                }
            }
        }
    }
}

async fn send_payload(socket: &mut Socket, value: Value) -> Result<()> {
    time::timeout(
        HANDSHAKE,
        socket.send(Message::Text(value.to_string().into())),
    )
    .await
    .context("QQ 官方网关写入超时")?
    .context("QQ 官方网关写入失败")
}

async fn next_payload(socket: &mut Socket) -> Result<Value> {
    loop {
        match socket.next().await {
            Some(Ok(Message::Text(text))) => {
                return serde_json::from_str(&text).context("QQ 官方网关事件格式无效");
            }
            Some(Ok(Message::Close(frame))) => {
                return Err(Closed(frame.map(|f| f.code.into()).unwrap_or(1000)).into());
            }
            Some(Ok(Message::Binary(bytes))) => {
                tracing::warn!(frame_bytes=bytes.len(),"QQ 官方网关收到不支持的二进制帧，未解析");
            }
            Some(Ok(_)) => {}
            Some(Err(_)) => bail!("QQ 官方网关读取失败"),
            None => return Err(anyhow!("QQ 官方网关已断开")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{extract::WebSocketUpgrade, routing::get, Router};

    #[tokio::test]
    async fn resume_dispatches_backlog_before_resumed_and_keeps_fresh_identify_gated() {
        use axum::extract::ws::Message;
        use yuantuan_core::{db, event::{Event, EventBus}};
        use crate::platform::OfficialQqConfig;
        let root = std::env::temp_dir().join(format!("qq-resume-replay-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("test.db");
        let mut c = db::connect(&path).await.unwrap();
        db::migrate(&mut c).await.unwrap();
        let timestamp: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')").fetch_one(&mut *c).await.unwrap();
        let database = c.database();
        drop(c);
        let bus = EventBus::default();
        let mut received = bus.subscribe();
        let release = std::sync::Arc::new(tokio::sync::Notify::new());
        let group = json!({"op":0,"t":"GROUP_MESSAGE_CREATE","s":18,"d":{
            "id":"replay-group","timestamp":timestamp,"content":"/QQ状态","group_openid":"room","author":{"member_openid":"member"}
        }});
        let app = Router::new()
            .route("/fresh", get({
                let mut premature = group.clone(); premature["d"]["id"] = json!("premature");
                move |upgrade: WebSocketUpgrade| {
                    let premature = premature.clone();
                    async move { upgrade.on_upgrade(move |mut ws| async move {
                        ws.send(Message::Text(json!({"op":10,"d":{"heartbeat_interval":1000}}).to_string().into())).await.unwrap();
                        let identify: Value = serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();
                        assert_eq!(identify["op"],2);
                        // Fresh Identify must still wait for READY before accepting messages.
                        ws.send(Message::Text(premature.to_string().into())).await.unwrap();
                        ws.send(Message::Text(json!({"op":0,"t":"READY","s":17,"d":{"session_id":"session"}}).to_string().into())).await.unwrap();
                        ws.send(Message::Text(json!({"op":7}).to_string().into())).await.unwrap();
                    }) }
                }
            }))
            .route("/resume", get({
                let release = release.clone();
                move |upgrade: WebSocketUpgrade| {
                    let group = group.clone(); let timestamp = timestamp.clone(); let release = release.clone();
                    async move { upgrade.on_upgrade(move |mut ws| async move {
                        ws.send(Message::Text(json!({"op":10,"d":{"heartbeat_interval":1000}}).to_string().into())).await.unwrap();
                        let resume: Value = serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();
                        assert_eq!(resume,json!({"op":6,"d":{"token":"QQBot refreshed","session_id":"session","seq":17}}));
                        ws.send(Message::Text(group.to_string().into())).await.unwrap();
                        // Tencent documents replay BEFORE RESUMED. Hold the acknowledgement
                        // until the test proves that the group message was actually committed.
                        release.notified().await;
                        ws.send(Message::Text(json!({"op":0,"t":"C2C_MESSAGE_CREATE","s":19,"d":{
                            "id":"replay-private","timestamp":timestamp,"content":"私聊补发","author":{"user_openid":"member"}
                        }}).to_string().into())).await.unwrap();
                        ws.send(Message::Text(json!({"op":0,"t":"RESUMED","s":20,"d":""}).to_string().into())).await.unwrap();
                        let mut duplicate = group; duplicate["s"] = json!(21);
                        ws.send(Message::Text(duplicate.to_string().into())).await.unwrap();
                        loop {
                            let beat: Value = serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();
                            assert_eq!(beat["op"],1);
                            ws.send(Message::Text(json!({"op":11}).to_string().into())).await.unwrap();
                            if beat["d"] == 21 { break; }
                        }
                        ws.send(Message::Text(json!({"op":7}).to_string().into())).await.unwrap();
                    }) }
                }
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let adapter = OfficialQq::new(OfficialQqConfig{enabled:true,app_id:"123".into(),app_secret:"fixture".into(),..Default::default()},path.clone(),bus).unwrap();
        let mut session = Session::default();
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{address}/fresh")).await.unwrap();
        assert!(adapter.run_socket(&mut ws,&mut session,"initial").await.unwrap_err().is::<Reconnect>());
        assert!(received.try_recv().is_err());
        adapter.set_status("reconnecting",None);
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{address}/resume")).await.unwrap();
        let runner = adapter.clone();
        let running = tokio::spawn(async move {
            let result = runner.run_socket(&mut ws,&mut session,"refreshed").await;
            (result,session)
        });
        let Event::MessageReceived(group) = time::timeout(Duration::from_secs(3),received.recv()).await.expect("replayed group event must arrive BEFORE RESUMED").unwrap() else { panic!("expected group replay") };
        assert_eq!(group.chat_id,"qq-official_group_123_room");
        assert!(!group.at_me);
        assert_eq!(adapter.status().state,"reconnecting");
        release.notify_one();
        let (result,session) = time::timeout(Duration::from_secs(8),running).await.unwrap().unwrap();
        assert!(result.unwrap_err().is::<Reconnect>());
        assert_eq!(session.sequence,Some(21));
        assert_eq!(adapter.status().state,"online");
        let Event::MessageReceived(private) = received.try_recv().unwrap() else { panic!("expected private replay") };
        assert_eq!(private.chat_type,"private");
        assert_eq!(private.sender_pid,group.sender_pid);
        assert!(received.try_recv().is_err());
        let mut c = db::connect(&path).await.unwrap();
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT COUNT(*) FROM messages").fetch_one(&mut *c).await.unwrap(),2);
        drop(c);server.abort();database.close().await;
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn requested_reconnect_preserves_sequence_and_resumes_with_a_fresh_token() {
        let app=Router::new()
            .route("/first",get(|ws:WebSocketUpgrade|async{ws.on_upgrade(|mut ws|async move{
                use axum::extract::ws::Message;
                ws.send(Message::Text(json!({"op":10,"d":{"heartbeat_interval":100}}).to_string().into())).await.unwrap();
                let identify:Value=serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();assert_eq!(identify["op"],2);
                ws.send(Message::Text(json!({"op":0,"t":"READY","s":17,"d":{"session_id":"session"}}).to_string().into())).await.unwrap();
                ws.send(Message::Text(json!({"op":7}).to_string().into())).await.unwrap();
            })}))
            .route("/resume",get(|ws:WebSocketUpgrade|async{ws.on_upgrade(|mut ws|async move{
                use axum::extract::ws::Message;
                ws.send(Message::Text(json!({"op":10,"d":{"heartbeat_interval":100}}).to_string().into())).await.unwrap();
                let resume:Value=serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();
                assert_eq!(resume,json!({"op":6,"d":{"token":"QQBot refreshed","session_id":"session","seq":17}}));
                ws.send(Message::Text(json!({"op":0,"t":"RESUMED","s":18,"d":{}}).to_string().into())).await.unwrap();
                let beat:Value=serde_json::from_str(ws.recv().await.unwrap().unwrap().to_text().unwrap()).unwrap();assert_eq!(beat,json!({"op":1,"d":18}));
                ws.send(Message::Text(json!({"op":11}).to_string().into())).await.unwrap();
                ws.send(Message::Text(json!({"op":7}).to_string().into())).await.unwrap();
            })}));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let adapter = OfficialQq::new(
            crate::platform::OfficialQqConfig {
                enabled: true,
                app_id: "123".into(),
                app_secret: "secret".into(),
                ..Default::default()
            },
            std::env::temp_dir().join("not-opened.db"),
            Default::default(),
        )
        .unwrap();
        let mut session = Session::default();
        for (path, token) in [("first", "initial"), ("resume", "refreshed")] {
            adapter.set_status("reconnecting", None);
            let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/{path}"))
                .await
                .unwrap();
            let error = adapter
                .run_socket(&mut ws, &mut session, token)
                .await
                .unwrap_err();
            assert!(error.is::<Reconnect>());
            assert_eq!(adapter.status().state, "online");
            assert!(session.ready_at.is_some());
        }
        assert_eq!(session.sequence, Some(18));
        server.abort();
    }
}
