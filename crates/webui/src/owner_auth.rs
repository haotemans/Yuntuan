//! A short-lived proof belongs to one console session and one connected bot.
//! Only an adapter callback can supply the sender. A separate confirmation changes permissions.
use crate::{
    config_api::{self, WriteBody},
    management_api::{error, service, Response},
    qq_login, AppState,
};
use axum::{extract::State, http::{header, HeaderMap}, Json};
use rand::{distr::Alphanumeric, Rng};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{future::Future, pin::Pin, sync::{Arc, Mutex}, time::{Duration, Instant}};
use yuantuan_core::platform::qq;

type Sender = Arc<dyn Fn(String, String) -> Pin<Box<dyn Future<Output = bool> + Send>> + Send + Sync>;
type Receiver = Arc<dyn Fn(&str, &str, &str) + Send + Sync>;

#[derive(Default, Clone)]
pub struct OwnerAuth {
    pending: Arc<Mutex<Option<Proof>>>,
    pub send_code: Option<Sender>,
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scope { Onebot, Official, Group }

impl Scope {
    fn channel(self) -> &'static str {
        if self == Self::Onebot { "onebot" } else { "qq_official" }
    }

    fn accepts(self, account: &str, sender: &str) -> bool {
        if self == Self::Onebot {
            return sender != account && sender.parse::<u64>()
                .is_ok_and(|v| v > 0 && v.to_string() == sender);
        }
        let prefix = if self == Self::Official { "qq-official_user_" } else { "qq-official_group_" };
        sender.starts_with(prefix) && qq::validate_owners(account, &[sender.to_owned()]).is_ok()
    }
}

struct Proof {
    session: String,
    id: String,
    scope: Scope,
    account: String,
    command: String,
    sender: Option<String>,
    expires: Instant,
    initial: Value,
}

impl OwnerAuth {
    pub fn receiver(&self, channel: &'static str) -> Receiver {
        let pending = self.pending.clone();
        Arc::new(move |account, sender, text| {
            let mut lock = pending.lock().unwrap();
            let Some(p) = lock.as_mut() else { return };
            if p.expires <= Instant::now() {
                *lock = None;
            } else if p.sender.is_none() && p.scope.channel() == channel && p.account == account
                && p.command == text && p.scope.accepts(account, sender)
            {
                p.sender = Some(sender.to_owned());
                p.command.clear();
            }
        })
    }
}

pub(crate) fn random_id() -> String {
    rand::rng().sample_iter(&Alphanumeric).take(24).map(char::from).collect()
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Start { scope: Scope },
    Check { id: String },
    Cancel { id: String },
    Confirm { id: String, sender: String, enable_login: bool },
    Remove { sender: String },
    DisableLogin { sender: String },
}

fn connected(s: &AppState, scope: Scope, config: &Value) -> Result<String, &'static str> {
    let account = (s.extras.platform_status)().into_iter()
        .find(|p| p.id == scope.channel() && p.state == "online")
        .and_then(|p| p.account).filter(|id| !id.is_empty())
        .ok_or("渠道未连接，请检查连接信息")?;
    if scope == Scope::Onebot {
        if !config["napcat"]["token"].as_str().is_some_and(|t| !t.trim().is_empty()) {
            return Err("请先设置 OneBot 连接令牌并重新连接");
        }
    } else if config["qq_official"]["app_id"].as_str() != Some(account.as_str())
        || config["qq_official"]["enabled"] != true
    {
        return Err("QQ 官方 Bot 配置与当前连接不一致，请先重启云团");
    }
    Ok(account)
}

fn proof<'a>(pending: &'a Option<Proof>, session: &str, id: &str) -> Result<&'a Proof, &'static str> {
    pending.as_ref().filter(|p| p.session == session && p.id == id && p.expires > Instant::now())
        .ok_or("验证已过期或已取消，请重新发起")
}

fn security(config: &Value) -> Value {
    json!([config["security"]["super_admin_qq"], config["security"]["qq_official_owners"]])
}

pub async fn owner(State(s): State<AppState>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    service(&s)?;
    let session = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer ")).ok_or_else(|| error("请先登录"))?;
    let action: Request = serde_json::from_value(body).map_err(|_| error("请通过本人发送验证消息绑定主人"))?;
    let inbox = &s.extras.owner_auth.pending;
    if let Request::Check { id } | Request::Cancel { id } = &action {
        let mut lock = inbox.lock().unwrap();
        let p = proof(&lock, session, id).map_err(error)?;
        if matches!(action, Request::Cancel { .. }) {
            *lock = None;
            return Ok(Json(json!({"ok":true})));
        }
        return Ok(Json(json!({"sender":p.sender,"account":p.account,
            "expires_in":p.expires.saturating_duration_since(Instant::now()).as_secs()})));
    }
    let _guard = s.config_lock.lock().await;
    let mut config = config_api::read_toml_as_json(&s.extras.config_path)
        .ok_or_else(|| error("无法读取当前配置，未写入"))?;
    if config.get("security").is_none() {
        config["security"] = json!({});
    }
    if !config["security"].is_object() { return Err(error("权限配置无效")); }
    let mut owners: Vec<String> = serde_json::from_value(
        config.pointer("/security/qq_official_owners").cloned().unwrap_or_else(|| json!([]))
    ).map_err(|_| error("官方主人配置无效"))?;
    let initial = security(&config);
    let mut login = None;
    match action {
        Request::Start { scope } => {
            let account = connected(&s, scope, &config).map_err(error)?;
            let id = random_id();
            let prefix = if scope == Scope::Group { "/验证群身份" } else { "/验证主人" };
            let command = format!("{prefix} {}", random_id());
            let response = json!({"id":id, "command":command, "account":account, "expires_in":180});
            *inbox.lock().unwrap() = Some(Proof {
                session:session.to_owned(), id, scope, account, command, sender:None, initial,
                expires:Instant::now() + Duration::from_secs(180),
            });
            return Ok(Json(response));
        }
        Request::Confirm { id, sender, enable_login } => {
            let mut lock = inbox.lock().unwrap();
            let p = proof(&lock, session, &id).map_err(error)?;
            if p.sender.as_ref() != Some(&sender) || p.initial != initial
                || connected(&s, p.scope, &config).map_err(error)? != p.account
            {
                return Err(error("发信人、连接或主人配置有变动，请重新验证"));
            }
            if enable_login && (p.scope != Scope::Official || s.extras.owner_auth.send_code.is_none()) {
                return Err(error("只有已验证的 QQ 官方 Bot 私聊可开通登录"));
            }
            if p.scope == Scope::Onebot {
                config["security"]["super_admin_qq"] = json!(sender.parse::<u64>().map_err(error)?);
            } else {
                if !owners.contains(&sender) { owners.push(sender.clone()); }
                config["security"]["qq_official_owners"] = json!(owners);
                if enable_login { login = Some(sender); }
            }
            *lock = None;
        }
        Request::Remove { sender } => {
            if !owners.contains(&sender) { return Err(error("该身份已移除，请刷新")); }
            owners.retain(|key| key != &sender);
            config["security"]["qq_official_owners"] = json!(owners);
            qq_login::revoke(&s, &sender).await.map_err(error)?;
        }
        Request::DisableLogin { sender } => {
            if !qq_login::revoke(&s, &sender).await.map_err(error)? {
                return Err(error("收码账号已变动，请刷新"));
            }
            return Ok(Json(json!({"ok":true})));
        }
        _ => unreachable!(),
    }
    let result = if security(&config) == initial {
        Json(json!({"ok":true,"requires_restart":[]}))
    } else {
        config_api::save_config(&s, WriteBody {config:Some(config), providers:None}, true).await?
    };
    if let Some(sender) = login {
        qq_login::enable(&s, &sender).await.map_err(|_| error("主人已保存，登录绑定未写入，请重新验证"))?;
    }
    Ok(result)
}
