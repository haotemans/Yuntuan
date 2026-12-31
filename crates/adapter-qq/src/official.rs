//! QQ Open Platform gateway, passive replies and fixed private security messages.
mod gateway;
mod group;
mod ingest;
mod media;
mod video;

use anyhow::{anyhow, ensure, Context, Result};
use reqwest::{Client, Response, Url};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use yuantuan_core::{
    db,
    event::EventBus,
    platform::PlatformStatus,
    reply_engine::{ChatType, DeliveryUnconfirmed, SendOperation, SendRequest},
};

use crate::platform::{valid_openid, OfficialQqConfig, QQ_OFFICIAL_ID, QQ_OFFICIAL_PREFIX};

const TOKEN_URL: &str = "https://api.bot.qq.com/app/getAppAccessToken";
const API_ROOT: &str = "https://api.bot.qq.com";
use yuantuan_plugin_api::platform::qq::{GROUP_LIMIT, PRIVATE_LIMIT, REPLY_TTL_SECONDS};

#[derive(Clone)]
pub struct OfficialQq(Arc<Inner>);

struct Inner {
    owner_receiver: crate::verification::ReceiverSlot,
    cfg: OfficialQqConfig,
    http: Client,
    db_path: PathBuf,
    bus: EventBus,
    token: Mutex<Option<Token>>,
    status: RwLock<PlatformStatus>,
    token_url: String,
    api_root: String,
}

struct Token {
    value: String,
    refresh_at: Instant,
}

impl OfficialQq {
    pub fn on_owner_command(&self, receiver: crate::OwnerReceiver) {
        let _ = self.0.owner_receiver.set(receiver);
    }

    pub fn new(cfg: OfficialQqConfig, db_path: PathBuf, bus: EventBus) -> Result<Self> {
        cfg.validate()?;
        // 渠道归属由适配器登记，核心层不再内置任何渠道前缀。
        yuantuan_core::platform::register(QQ_OFFICIAL_PREFIX, QQ_OFFICIAL_ID);
        let http = Client::builder()
            .timeout(Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let status = PlatformStatus {
            id: QQ_OFFICIAL_ID,
            state: if cfg.enabled {
                "connecting"
            } else {
                "disabled"
            },
            account: (!cfg.app_id.is_empty()).then(|| cfg.app_id.clone()),
            detail: None,
        };
        Ok(Self(Arc::new(Inner {
            owner_receiver: Default::default(),
            cfg,
            http,
            db_path,
            bus,
            token: Mutex::new(None),
            status: RwLock::new(status),
            token_url: TOKEN_URL.into(),
            api_root: API_ROOT.into(),
        })))
    }

    pub fn status(&self) -> PlatformStatus {
        self.0.status.read().unwrap().clone()
    }

    #[cfg(test)]
    pub(crate) fn use_test_server(&mut self, root: &str) {
        let inner = Arc::get_mut(&mut self.0).unwrap();
        inner.token_url = format!("{root}/token");
        inner.api_root = root.to_owned();
    }

    /// 仅更新状态说明（如群消息接收开关），不改变连接状态。
    pub fn set_detail(&self, detail: Option<String>) {
        self.0.status.write().unwrap().detail = detail;
    }

    fn set_status(&self, state: &'static str, detail: Option<String>) {
        let mut status = self.0.status.write().unwrap();
        status.state = state;
        status.detail = detail;
    }

    pub fn spawn(&self) -> tokio::task::JoinHandle<()> {
        let adapter = self.clone();
        tokio::spawn(async move {
            if adapter.0.cfg.enabled {
                adapter.run_gateway().await;
            }
        })
    }

    async fn token(&self) -> Result<String> {
        let mut cached = self.0.token.lock().await;
        if let Some(token) = cached.as_ref().filter(|t| t.refresh_at > Instant::now()) {
            return Ok(token.value.clone());
        }
        let response = self
            .0
            .http
            .post(&self.0.token_url)
            .json(&json!({"appId":self.0.cfg.app_id,"clientSecret":self.0.cfg.app_secret}))
            .send()
            .await
            .map_err(|_| anyhow!("QQ 官方机器人令牌服务连接失败"))?;
        let value = response_json(response, "获取 QQ 官方机器人访问令牌").await?;
        let token = value["access_token"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 4096 && s.bytes().all(|b| b.is_ascii_graphic()))
            .context("QQ 未返回有效访问令牌，请核对 AppID 和 AppSecret")?;
        let expires = value["expires_in"]
            .as_u64()
            .or_else(|| value["expires_in"].as_str()?.parse().ok())
            .filter(|s| *s > 0)
            .context("QQ 访问令牌有效期无效")?
            .min(86_400);
        *cached = Some(Token {
            value: token.to_owned(),
            refresh_at: Instant::now() + Duration::from_secs(expires - (expires / 3).min(300)),
        });
        Ok(token.to_owned())
    }

    fn request(&self, method: reqwest::Method, path: &str, token: &str) -> reqwest::RequestBuilder {
        self.0
            .http
            .request(method, format!("{}{path}", self.0.api_root))
            .header(reqwest::header::AUTHORIZATION, format!("QQBot {token}"))
            .header("X-Union-Appid", &self.0.cfg.app_id)
    }

    async fn gateway_url(&self, token: &str) -> Result<String> {
        let response = self
            .request(reqwest::Method::GET, "/gateway", token)
            .send()
            .await
            .map_err(|_| anyhow!("无法连接 QQ 官方网关入口"))?;
        if response.status().as_u16() == 401 {
            self.0.token.lock().await.take();
        }
        let value = response_json(response, "获取 QQ 官方网关地址").await?;
        let url = Url::parse(value["url"].as_str().context("QQ 未返回网关地址")?)
            .map_err(|_| anyhow!("QQ 官方网关地址无效"))?;
        ensure!(
            url.scheme() == "wss"
                && url.host_str().is_some_and(|host| {
                    host == "api.bot.qq.com" || host.ends_with(".sgroup.qq.com")
                })
                && url.username().is_empty()
                && url.password().is_none()
                && url.port_or_known_default() == Some(443),
            "QQ 返回了非官方安全网关地址"
        );
        Ok(url.into())
    }

    pub async fn send(&self, req: SendRequest) -> Result<Value> {
        ensure!(self.0.cfg.enabled, "QQ 官方机器人未启用");
        ensure!(
            req.operation == SendOperation::Message,
            "QQ 官方被动回复不支持合并转发或自动撤回"
        );
        let source = req.platform_reply.context("缺少 QQ 官方机器人回复来源")?;
        ensure!(
            source.platform == QQ_OFFICIAL_ID,
            "QQ 官方机器人回复通道不匹配"
        );
        // Validate the complete payload before token requests, sequence allocation or uploads.
        let mention = req.segments == json!([{"type":"mention_source"}]);
        let prepared = if mention {
            ensure!(req.chat_type == ChatType::Group, "仅群聊可提醒原发送者");
            media::Prepared { content: String::new(), media: None }
        } else {
            media::prepare(&self.0.db_path, &req.segments).await?
        };
        let (scope, kind, limit) = match req.chat_type {
            ChatType::Group => ("groups", "group", GROUP_LIMIT),
            ChatType::Private => ("users", "private", PRIVATE_LIMIT),
        };
        let token = self.token().await?;
        let mut c = db::connect(&self.0.db_path).await?;
        let (recipient, msg_id, seq): (String, String, i64) = sqlx::query_as(
            "UPDATE platform_messages SET next_seq=next_seq+1
             WHERE platform=?1 AND account=?2 AND msg_id=?3 AND next_seq<=?7
             AND EXISTS(SELECT 1 FROM messages m WHERE m.msg_id=?3 AND m.chat_id=?4
                 AND m.chat_type=?5 AND m.ts>=unixepoch()-?6 AND m.sender_pid!='self')
             RETURNING recipient,message_key,next_seq-1",
        )
        .bind(QQ_OFFICIAL_ID)
        .bind(&self.0.cfg.app_id)
        .bind(source.anchor_msg_id)
        .bind(&source.chat_id)
        .bind(kind)
        .bind(REPLY_TTL_SECONDS)
        .bind(limit)
        .fetch_optional(&mut *c)
        .await?
        .context("QQ 官方回复来源不匹配、已过期或达到回复次数上限")?;
        ensure!(valid_openid(&recipient), "QQ 官方回复目标无效");
        let member = if mention {
            let pid: String = sqlx::query_scalar(
                "SELECT sender_pid FROM messages WHERE msg_id=? AND chat_id=? AND chat_type='group'"
            ).bind(source.anchor_msg_id).bind(&source.chat_id).fetch_one(&mut *c).await?;
            let prefix = format!("{QQ_OFFICIAL_PREFIX}user_{}_", self.0.cfg.app_id);
            let member = pid.strip_prefix(&prefix).filter(|id| valid_openid(id) && *id != "all")
                .context("原发送者身份不匹配")?;
            Some(member.to_owned())
        } else { None };
        drop(c);
        let uploaded = if let Some(media) = prepared.media {
            Some(self.upload_media(scope, &recipient, &token, media).await?)
        } else { None };
        let mut payload=json!({"content":prepared.content,"msg_type":0,"msg_id":msg_id,"msg_seq":seq});
        if let Some(member) = member {
            payload = json!({"msg_type":2, "msg_id":msg_id, "msg_seq":seq,
                "markdown":{"content":format!(r#"<qqbot-at-user id="{member}" /> 附件已发送。"#)}});
        }
        if let Some(file_info)=uploaded {
            payload["msg_type"]=json!(7);
            payload["media"]=json!({"file_info":file_info});
        }
        self.post_message(scope, &recipient, payload, token).await
    }

    /// A deployment binding is private and scoped to this bot. It grants no chat permissions.
    pub(crate) fn login_alert_target<'a>(&self, binding: &'a str) -> Result<&'a str> {
        ensure!(self.0.cfg.enabled, "QQ 官方机器人未启用");
        binding
            .strip_prefix(&format!("{QQ_OFFICIAL_PREFIX}user_{}_", self.0.cfg.app_id))
            .filter(|id| valid_openid(id))
            .context("需要本应用的官方私聊绑定")
    }

    /// Deliberately not exposed through SendRequest, ProtocolGateway or an LLM tool.
    pub(crate) async fn notify_login_required(&self, binding: &str) -> Result<()> {
        let recipient = self.login_alert_target(binding)?;
        let content = "云团的 NapCat 正在等待扫码，OneBot 暂时无法收发消息。请在自己的电脑上打开 NapCat 管理页，用手机 QQ 扫码确认登录。";
        let payload = json!({"msg_type": 0, "content": content});
        self.post_message("users", recipient, payload, self.token().await?).await?;
        Ok(())
    }

    /// Only the WebUI login flow gets this sender. Never use the chat queue or record the code.
    pub async fn send_console_code(&self, binding: &str, code: &str) -> Result<()> {
        ensure!(code.len() == 8 && code.bytes().all(|b| b.is_ascii_digit()), "验证码格式错误");
        let recipient = self.login_alert_target(binding)?;
        let content = format!("云团控制台登录验证码 {code}，5 分钟内有效。请在本人打开的登录页填写，不要转发或回复。如果不是你发起的，请忽略。");
        let payload = json!({"msg_type": 0, "content": content});
        self.post_message("users", recipient, payload, self.token().await?).await?;
        Ok(())
    }

    async fn post_message(
        &self,
        scope: &str,
        recipient: &str,
        payload: Value,
        mut token: String,
    ) -> Result<Value> {
        // 明确被拒绝（限流或令牌失效）时重试一次；送达状态不明的响应绝不重发。
        let mut retried = false;
        let response = loop {
            let response = self
                .request(
                    reqwest::Method::POST,
                    &format!("/v2/{scope}/{recipient}/messages"),
                    &token,
                )
                .json(&payload)
                .send()
                .await
                .map_err(|_| DeliveryUnconfirmed("QQ 官方回复未收到确认".into()))?;
            let status = response.status().as_u16();
            if retried || !matches!(status, 401 | 429) {
                break response;
            }
            retried = true;
            if status == 401 {
                self.0.token.lock().await.take();
                token = self.token().await?;
            } else {
                tokio::time::sleep(retry_after(response.headers())).await;
            }
        };
        if response.status().as_u16() == 401 {
            self.0.token.lock().await.take();
        }
        let accepted=response.status().is_success()||response.status().is_server_error();
        let result = response_json(response, "发送 QQ 官方回复").await.map_err(|e| {
            if accepted {anyhow!(DeliveryUnconfirmed("QQ 官方回复响应不完整，送达待确认".into()))}else{e}
        })?;
        let id = result["id"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 512)
            .ok_or_else(|| DeliveryUnconfirmed("QQ 官方回复缺少消息回执".into()))?;
        let mut receipt = json!({"platform_message_id":id});
        if let Some(index) = result["ext_info"]["ref_idx"].as_str()
            .filter(|s| !s.is_empty() && s.len() <= 512)
        {
            receipt["platform_ref_idx"] = json!(index);
        }
        Ok(receipt)
    }
}

/// Expose QQ Official Bot Open Platform API as a `ProtocolGateway` for plugins.
pub fn official_gateway(official: OfficialQq) -> Arc<dyn yuantuan_plugin_api::ProtocolGateway> {
    Arc::new(OfficialGateway { official })
}

struct OfficialGateway {
    official: OfficialQq,
}

#[async_trait::async_trait]
impl yuantuan_plugin_api::ProtocolGateway for OfficialGateway {
    fn protocol_id(&self) -> &'static str {
        QQ_OFFICIAL_ID
    }

    fn account_id(&self) -> Option<String> {
        (!self.official.0.cfg.app_id.is_empty()).then(|| self.official.0.cfg.app_id.clone())
    }

    fn is_connected(&self) -> bool {
        self.official.status().state == "online"
    }

    async fn call_action(
        &self,
        ctx: &yuantuan_plugin_api::ToolCtx,
        action: &str,
        params: Value,
    ) -> Result<Value> {
        use yuantuan_plugin_api::{ToolError, ToolErrorKind};
        match action {
            "get_group_info" | "get_group_member_info" | "official_mute" | "official_review"
            | "official_recall" => self.official.group_action(ctx, action, params).await,
            "get_status" => {
                let st = self.official.status();
                Ok(json!({
                    "platform": QQ_OFFICIAL_ID,
                    "app_id": st.account,
                    "state": st.state,
                    "connected": st.state == "online",
                    "detail": st.detail,
                }))
            }
            "get_bot_info" | "get_login_info" => {
                if !self.official.0.cfg.enabled {
                    return Err(ToolError::new(
                        ToolErrorKind::Unavailable,
                        "QQ 官方机器人未启用",
                    )
                    .into());
                }
                let token = self.official.token().await?;
                let response = self
                    .official
                    .request(reqwest::Method::GET, "/users/@me", &token)
                    .send()
                    .await
                    .map_err(|_| anyhow!("查询 QQ 官方机器人资料失败"))?;
                if response.status().as_u16() == 401 {
                    self.official.0.token.lock().await.take();
                }
                response_json(response, "查询 QQ 官方机器人资料").await
            }
            _ => Err(ToolError::new(
                ToolErrorKind::Unavailable,
                format!("QQ 官方机器人开放平台暂不支持动作：{action}"),
            )
            .into()),
        }
    }
}

/// 限流重试等待：遵循 Retry-After 秒数，最多 3 秒，缺失时按 1 秒。
fn retry_after(headers: &reqwest::header::HeaderMap) -> Duration {
    let seconds = headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(1)
        .min(3);
    Duration::from_secs(seconds)
}

async fn response_json(mut response: Response, action: &str) -> Result<Value> {    let status = response.status();
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| anyhow!("{action}：未能读取响应"))?
    {
        ensure!(body.len() + chunk.len() <= 64 * 1024, "{action}：响应过大");
        body.extend_from_slice(&chunk);
    }
    let value: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if let Some(code) = value["code"].as_i64().filter(|code| *code != 0) {
        return Err(anyhow!("{action}失败（QQ 错误码 {code}，HTTP {status}）"));
    }
    ensure!(
        status.is_success() && value.is_object(),
        "{action}失败（HTTP {status}）"
    );
    Ok(value)
}

#[cfg(test)]
mod tests;
