//! Optional WebUI login by a private official Bot message. Never reuse alert recipients,
//! conversation history or raw owner lists as an enrollment source.
use crate::{auth::{epoch_secs, err, issue}, config_api, owner_auth::random_id, AppState};
use argon2::password_hash::PasswordHash;
use axum::{extract::State, http::StatusCode, response::{IntoResponse, Response}, Json};
use rand::Rng;
use serde::Deserialize;
use serde_json::json;
use std::{collections::VecDeque, time::{Duration, Instant}};
use yuantuan_core::platform::qq;

const TTL: Duration = Duration::from_secs(300);
const COOLDOWN: Duration = Duration::from_secs(60);
const LIMIT: usize = 5;

// Binding to the administrator's password salt also invalidates enrollment after a password reset.
fn salt(hash: &str) -> Option<String> {
    Some(PasswordHash::new(hash).ok()?.salt?.as_str().to_owned())
}

pub(crate) async fn binding(s: &AppState) -> Option<String> {
    let mut conn = s.open_db().await.ok()?;
    let (saved, hash): (String, String) = sqlx::query_as(
        "SELECT b.value, p.value FROM state_kv b, state_kv p
         WHERE b.key='admin_qq_login' AND p.key='admin_pass_hash'"
    ).fetch_optional(&mut *conn).await.ok()??;
    let (enrolled, owner) = saved.split_once(':')?;
    (enrolled == salt(&hash)?).then(|| owner.to_owned())
}

pub(crate) async fn enable(s: &AppState, owner: &str) -> anyhow::Result<()> {
    let changed = binding(s).await.as_deref() != Some(owner);
    let mut conn = s.open_db().await?;
    let hash: String = sqlx::query_scalar("SELECT value FROM state_kv WHERE key='admin_pass_hash'")
        .fetch_one(&mut *conn).await?;
    let salt = salt(&hash).ok_or_else(|| anyhow::anyhow!("管理员密码未设置"))?;
    sqlx::query("INSERT INTO state_kv(key,value,updated_at) VALUES('admin_qq_login',?,?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
        .bind(format!("{salt}:{owner}")).bind(epoch_secs()).execute(&mut *conn).await?;
    s.login_codes.lock().unwrap().active = None;
    if changed { s.revoke_qq_sessions(); }
    Ok(())
}

pub(crate) async fn revoke(s: &AppState, owner: &str) -> Result<bool, &'static str> {
    let mut conn = s.open_db().await.map_err(|_| "无法打开登录设置")?;
    let removed = sqlx::query("DELETE FROM state_kv WHERE key='admin_qq_login'
        AND substr(value,instr(value,':')+1)=?")
        .bind(owner).execute(&mut *conn).await.map_err(|_| "无法关闭 QQ 登录")?.rows_affected() > 0;
    if removed {
        s.login_codes.lock().unwrap().active = None;
        s.revoke_qq_sessions();
    }
    Ok(removed)
}

pub(crate) async fn target(s: &AppState) -> Option<String> {
    s.extras.owner_auth.send_code.as_ref()?;
    let config = config_api::read_toml_as_json(&s.extras.config_path)?;
    let app = config["qq_official"]["app_id"].as_str()?;
    if config["qq_official"]["enabled"] != true || !(s.extras.platform_status)().iter()
        .any(|p| p.id == qq::OFFICIAL.id && p.account.as_deref() == Some(app) && p.state == "online")
    {
        return None;
    }
    let owner = binding(s).await?;
    let keys: Vec<String> = serde_json::from_value(config["security"]["qq_official_owners"].clone()).ok()?;
    qq::validate_owners(app, &keys).ok()?;
    (owner.starts_with("qq-official_user_") && keys.contains(&owner)).then_some(owner)
}

struct Code {
    ticket: String,
    number: u32,
    owner: String,
    expires: Instant,
    attempts: usize,
    sent: bool,
}

#[derive(Default)]
pub(crate) struct Codes {
    active: Option<Code>,
    sends: VecDeque<Instant>,
}

impl Codes {
    fn reserve(&mut self, owner: &str, now: Instant) -> Result<(String, String), u64> {
        let hour = Duration::from_secs(3600);
        self.sends.retain(|t| now.duration_since(*t) < hour);
        if let Some(until) = self.sends.front().filter(|_| self.sends.len() >= LIMIT)
            .map(|first| *first + hour)
            .or_else(|| self.sends.back().map(|last| *last + COOLDOWN).filter(|t| *t > now))
        {
            return Err((until - now).as_secs_f64().ceil() as u64);
        }
        self.sends.push_back(now);
        let ticket = random_id();
        let number = rand::rng().random_range(0u32..100_000_000);
        self.active = Some(Code {
            number, ticket:ticket.clone(), owner:owner.to_owned(), expires:now + TTL,
            attempts:LIMIT, sent:false,
        });
        Ok((ticket, format!("{number:08}")))
    }

    fn delivered(&mut self, ticket: &str, sent: bool) -> bool {
        let Some(code) = self.active.as_mut().filter(|v| v.ticket == ticket) else { return false };
        if sent { code.sent = true; } else { self.active = None; }
        sent
    }

    fn consume(&mut self, owner: &str, req: &Login, now: Instant) -> bool {
        let Some(code) = &mut self.active else { return false };
        if now >= code.expires || code.owner != owner {
            self.active = None;
            return false;
        }
        if !code.sent || code.ticket != req.ticket { return false; }
        let matched = req.code.len() == 8 && req.code.bytes().all(|c| c.is_ascii_digit())
            && req.code.parse::<u32>().ok() == Some(code.number);
        code.attempts -= 1;
        if matched || code.attempts == 0 { self.active = None; }
        matched
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendRequest {}

pub async fn send(State(s): State<AppState>, Json(_): Json<SendRequest>) -> Response {
    let Some(sender) = &s.extras.owner_auth.send_code else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "QQ 登录不可用，请使用密码");
    };
    let (owner, ticket, code) = {
        let _guard = s.config_lock.lock().await;
        let Some(owner) = target(&s).await else {
            return err(StatusCode::SERVICE_UNAVAILABLE, "QQ 登录不可用，请使用密码");
        };
        let (ticket, code) = match s.login_codes.lock().unwrap().reserve(&owner, Instant::now()) {
            Ok(pair) => pair,
            Err(wait) => return (StatusCode::TOO_MANY_REQUESTS, Json(json!({
                "error":"发送过于频繁，请稍后再试或使用密码", "retry_after":wait
            }))).into_response(),
        };
        (owner, ticket, code)
    };
    let sent = tokio::time::timeout(Duration::from_secs(25), sender(owner, code)).await.unwrap_or(false);
    if !s.login_codes.lock().unwrap().delivered(&ticket, sent) {
        return err(StatusCode::SERVICE_UNAVAILABLE, "QQ 未确认发送，验证码已失效。请稍后再试或使用密码");
    }
    Json(json!({"ticket":ticket, "expires_in":TTL.as_secs(), "retry_after":COOLDOWN.as_secs()})).into_response()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Login { ticket: String, code: String }

pub async fn login(State(s): State<AppState>, Json(req): Json<Login>) -> Response {
    let _guard = s.config_lock.lock().await;
    if let Some(owner) = target(&s).await {
        if s.login_codes.lock().unwrap().consume(&owner, &req, Instant::now()) {
            return issue(&s, true);
        }
    }
    err(StatusCode::UNAUTHORIZED, "验证码不正确或已失效，请在发起登录的页面重试")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_codes_are_ticket_bound_short_lived_and_single_use() {
        let now = Instant::now();
        let mut codes = Codes::default();
        let (ticket, code) = codes.reserve("one", now).unwrap();
        let req = Login { ticket, code };
        assert!(!codes.consume("one", &req, now));
        assert!(codes.delivered(&req.ticket, true));
        let mut other = Login { ticket:"stale".into(), code:req.code.clone() };
        assert!(!codes.consume("one", &other, now));
        assert!(codes.consume("one", &req, now));
        assert!(!codes.consume("one", &req, now));
        assert!(codes.reserve("one", now).is_err());
        (other.ticket, other.code) = codes.reserve("one", now + COOLDOWN).unwrap();
        assert!(codes.delivered(&other.ticket, true));
        assert!(!codes.consume("one", &other, now + COOLDOWN + TTL));
        let later = now + TTL + COOLDOWN;
        (other.ticket, other.code) = codes.reserve("one", later).unwrap();
        assert!(!codes.delivered(&other.ticket, false));
        assert!(!codes.consume("one", &other, later));
        (other.ticket, other.code) = codes.reserve("one", later + COOLDOWN).unwrap();
        assert!(codes.delivered(&other.ticket, true));
        assert!(!codes.consume("two", &other, later + COOLDOWN));
    }

    #[test]
    fn attempts_resend_and_hourly_quota_are_global_to_the_console() {
        let mut codes = Codes::default();
        let mut now = Instant::now();
        for _ in 0..LIMIT {
            let (ticket, code) = codes.reserve("me", now).unwrap();
            assert!(codes.delivered(&ticket, true));
            let mut req = Login { ticket, code:"invalid".into() };
            for _ in 0..LIMIT { assert!(!codes.consume("me", &req, now)); }
            req.code = code;
            assert!(!codes.consume("me", &req, now));
            now += COOLDOWN;
        }
        assert!(codes.reserve("me", now).is_err());
        assert!(codes.reserve("me", now + Duration::from_secs(3600)).is_ok());
    }
}
