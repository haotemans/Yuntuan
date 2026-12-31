use super::*;
use crate::OfficialQqConfig;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
    Json, Router,
};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use yuantuan_core::event::EventBus;

const ACCOUNT: &str = "10001";
const BINDING: &str = "qq-official_user_123_receiver";

fn status(phase: &str) -> Value {
    json!({
        "isLogin": phase == "ready",
        "isOffline": false,
        "qrLoginAccepted": phase == "qrcode_scanned",
        "coreReady": phase == "ready",
        "loginPhase": phase,
        "qrcodeurl": "sensitive-qr-data",
        "loginError": "sensitive-detail"
    })
}

#[test]
fn incomplete_offline_or_in_progress_is_not_a_scan_request() {
    for name in ["reconnecting", "generating_qrcode", "qrcode_scanned", "initializing", "unknown"] {
        assert_eq!(Phase::parse(&status(name)).unwrap(), Phase::Busy);
    }
    for key in ["qrLoginAccepted", "isOffline", "isLogin", "coreReady"] {
        let mut data = status("waiting_qrcode");
        data[key] = json!(true);
        assert_eq!(Phase::parse(&data).unwrap(), Phase::Busy);
    }
    let mut data = status("waiting_qrcode");
    data["qrcodeurl"] = json!("");
    assert_eq!(Phase::parse(&data).unwrap(), Phase::Busy);
    assert!(Phase::parse(&json!({})).is_err());
    assert_eq!(Phase::parse(&status("offline")).unwrap(), Phase::LoggedOut);
    assert_eq!(Phase::parse(&status("ready")).unwrap(), Phase::Online);
}

struct Fixture {
    phase: Value,
    saved: String,
    eligible: bool,
    quick: Vec<Value>,
    alerts: Vec<Value>,
    response: StatusCode,
    unauthorized: bool,
    logins: usize,
    unexpected: Vec<String>,
}

async fn endpoint(
    State(state): State<Arc<Mutex<Fixture>>>,
    uri: Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> (StatusCode, Json<Value>) {
    let mut f = state.lock().unwrap();
    let auth = headers.get("authorization").and_then(|s| s.to_str().ok());
    let data = match uri.path() {
        "/auth/login" if auth.is_none() && body["hash"] == "a".repeat(64) => {
            f.logins += 1;
            json!({"Credential":"napcat-session"})
        }
        "/token" if auth.is_none() => {
            return (StatusCode::OK, Json(json!({"access_token":"official-session","expires_in":7200})));
        }
        "/v2/users/receiver/messages" if auth == Some("QQBot official-session") => {
            f.alerts.push(body);
            let reply = if f.response.is_success() { json!({"id":"ack"}) } else { json!({"code":123}) };
            return (f.response, Json(reply));
        }
        _ if auth != Some("Bearer napcat-session") => {
            f.unexpected.push(uri.path().to_owned());
            return (StatusCode::UNAUTHORIZED, Json(json!({})));
        }
        "/QQLogin/CheckLoginStatus" if f.unauthorized => {
            return (StatusCode::UNAUTHORIZED, Json(json!({"message":"sensitive-detail"})));
        }
        "/QQLogin/CheckLoginStatus" => f.phase.clone(),
        "/QQLogin/GetQuickLoginQQ" => json!(f.saved),
        "/QQLogin/GetQQLoginInfo" => json!({"uin":ACCOUNT,"online":true}),
        "/QQLogin/GetQuickLoginListNew" => json!([
            {"uin":"other","isQuickLogin":true},
            {"uin":ACCOUNT,"isQuickLogin":f.eligible}
        ]),
        "/QQLogin/SetQuickLogin" => {
            f.quick.push(body);
            Value::Null
        }
        _ => {
            f.unexpected.push(uri.path().to_owned());
            Value::Null
        }
    };
    (StatusCode::OK, Json(json!({"code":0,"data":data})))
}

struct Setup {
    monitor: LoginRecovery,
    state: Arc<Mutex<Fixture>>,
    samples: Observations,
    server: tokio::task::JoinHandle<()>,
    root: PathBuf,
}

impl Setup {
    async fn new() -> Self {
        let state = Arc::new(Mutex::new(Fixture {
            phase: status("waiting_qrcode"),
            saved: ACCOUNT.to_owned(),
            eligible: true,
            quick: Vec::new(),
            alerts: Vec::new(),
            response: StatusCode::OK,
            unauthorized: false,
            logins: 0,
            unexpected: Vec::new(),
        }));
        let router = Router::new().fallback(endpoint).with_state(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let url = format!("http://{address}");
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let root = std::env::temp_dir().join(format!("yt-napcat-{}-{}", std::process::id(), address.port()));
        std::fs::create_dir(&root).unwrap();
        let db_path = root.join("test.db");
        let mut db = db::connect(&db_path).await.unwrap();
        db::migrate(&mut db).await.unwrap();
        drop(db);
        let mut bot = OfficialQq::new(OfficialQqConfig {
            enabled: true, app_id: "123".into(), app_secret: "unused".into(), ..Default::default()
        }, db_path.clone(), EventBus::default()).unwrap();
        bot.use_test_server(&url);
        for invalid in ["qq-official_group_123_g/member", "qq-official_user_456_other", "dm_123",
                        "qq-official_user_123_../other", "qq-official_user_123_"] {
            assert!(bot.notify_login_required(invalid).await.is_err());
        }
        let path = root.join("recovery.json");
        assert!(LoginRecovery::load(&path, db_path.clone(), AdapterHandle::default(), bot.clone())
            .unwrap().is_none());
        std::fs::write(&path, json!({
            "uin": ACCOUNT, "webui_hash": "a".repeat(64), "notify": BINDING
        }).to_string()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert!(LoginRecovery::load(&path, db_path.clone(), AdapterHandle::default(), bot.clone()).is_err());
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        let mut monitor = LoginRecovery::load(&path, db_path, AdapterHandle::default(), bot).unwrap().unwrap();
        monitor.web.root = url;
        Self { monitor, state, samples: Observations::default(), server, root }
    }

    async fn observe(&mut self, times: &[i64]) {
        for &time in times {
            self.monitor.check(&mut self.samples, time).await.unwrap();
        }
    }

    async fn finish(self) {
        assert!(self.state.lock().unwrap().unexpected.is_empty());
        self.server.abort();
        let conn = db::connect(&self.monitor.db_path).await.unwrap();
        let database = conn.database();
        drop(conn);
        database.close().await;
        std::fs::remove_dir_all(self.root).unwrap();
    }
}

#[tokio::test]
async fn console_login_only_sends_fixed_codes_to_the_bound_private_application() {
    let t = Setup::new().await;
    let bot = &t.monitor.official;
    for target in ["qq-official_group_123_room/member", "qq-official_user_987_receiver", "dm_1"] {
        assert!(bot.send_console_code(target, "00123456").await.is_err());
    }
    assert!(bot.send_console_code(BINDING, "12345abc").await.is_err());
    bot.send_console_code(BINDING, "00123456").await.unwrap();
    {
        let f = t.state.lock().unwrap();
        assert_eq!(f.alerts.len(), 1);
        let payload = &f.alerts[0];
        assert_eq!(payload.as_object().unwrap().len(), 2);
        assert_eq!(payload["msg_type"], 0);
        assert!(payload["content"].as_str().unwrap().contains("登录验证码 00123456"));
    }
    t.finish().await;
}

#[tokio::test]
async fn native_recovery_and_manual_confirmation_suppress_alerts() {
    let mut t = Setup::new().await;
    t.observe(&[0, 30]).await;
    t.state.lock().unwrap().phase = status("reconnecting");
    t.observe(&[60, 90, 120]).await;
    t.state.lock().unwrap().phase = status("ready");
    t.observe(&[150, 180, 210]).await; // No WS, but QQ is online.
    assert!(t.state.lock().unwrap().quick.is_empty());
    t.state.lock().unwrap().phase = status("waiting_qrcode");
    t.observe(&[240, 270, 300, 330]).await;
    assert_eq!(t.state.lock().unwrap().quick, vec![json!({"uin":ACCOUNT})]);
    t.state.lock().unwrap().phase = status("qrcode_scanned");
    t.observe(&[360, 390, 420]).await;
    t.state.lock().unwrap().phase = status("ready");
    t.observe(&[450, 480, 510]).await;
    assert!(t.state.lock().unwrap().alerts.is_empty());
    t.finish().await;
}

#[tokio::test]
async fn one_fixed_private_alert_survives_restart_and_rearms_after_stable_login() {
    let mut t = Setup::new().await;
    t.observe(&[0, 30, 60, 90]).await;
    assert!(t.state.lock().unwrap().alerts.is_empty());
    t.observe(&[120, 150]).await;
    t.samples = Observations::default();
    t.observe(&[180, 210, 240, 3600]).await;
    {
        let f = t.state.lock().unwrap();
        assert_eq!(f.quick.len(), 1);
        assert_eq!(f.alerts.len(), 1);
        let alert = &f.alerts[0];
        assert_eq!(alert.as_object().unwrap().len(), 2);
        assert_eq!(alert["msg_type"], 0);
        assert!(alert["content"].as_str().unwrap().contains("扫码"));
        for secret in ["sensitive", "session", "token", ACCOUNT, BINDING, "http:"] {
            assert!(!alert.to_string().contains(secret));
        }
    }
    t.state.lock().unwrap().phase = status("ready");
    t.observe(&[3630, 3660, 3690]).await;
    {
        let mut f = t.state.lock().unwrap();
        f.phase = status("waiting_qrcode");
        f.eligible = false;
    }
    t.observe(&[3720, 3750, 3780]).await;
    assert_eq!(t.state.lock().unwrap().alerts.len(), 2);
    assert_eq!(t.state.lock().unwrap().quick.len(), 1);
    t.finish().await;
}

#[tokio::test]
async fn no_login_on_account_change_and_no_retry_after_ambiguous_delivery() {
    let mut t = Setup::new().await;
    t.state.lock().unwrap().unauthorized = true;
    let error = t.monitor.check(&mut t.samples, 0).await.unwrap_err();
    assert!(!error.to_string().contains("sensitive"));
    {
        let mut f = t.state.lock().unwrap();
        f.unauthorized = false;
        f.saved = "other".to_owned();
        f.eligible = false;
    }
    t.observe(&[30, 60]).await;
    assert!(t.monitor.check(&mut t.samples, 90).await.is_err());
    {
        let mut f = t.state.lock().unwrap();
        assert_eq!(f.logins, 2);
        assert!(f.alerts.is_empty() && f.quick.is_empty());
        f.saved = ACCOUNT.to_owned();
        f.response = StatusCode::BAD_GATEWAY;
    }
    t.observe(&[120, 150, 180, 3600]).await;
    assert_eq!(t.state.lock().unwrap().alerts.len(), 1);
    t.finish().await;
}

#[tokio::test]
async fn definitive_rejection_gets_one_deferred_retry_only_while_waiting() {
    let mut t = Setup::new().await;
    {
        let mut f = t.state.lock().unwrap();
        f.eligible = false;
        f.response = StatusCode::FORBIDDEN;
    }
    t.observe(&[0, 30, 60, 359]).await;
    assert_eq!(t.state.lock().unwrap().alerts.len(), 1);
    t.observe(&[360, 660, 9999]).await;
    assert_eq!(t.state.lock().unwrap().alerts.len(), 2);
    t.finish().await;
}
