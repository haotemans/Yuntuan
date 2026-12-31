//! Read only the NapCat login state, except for a bounded quick login of the pinned account.
use anyhow::{anyhow, ensure, Context, Result};
use reqwest::Client;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Phase {
    Online,
    WaitingForScan,
    LoggedOut,
    Busy,
}

impl Phase {
    pub(super) fn parse(data: &Value) -> Result<Self> {
        let flag = |name: &str| data[name].as_bool().context("NapCat 登录状态字段缺失");
        let logged_in = flag("isLogin")?;
        let ready = flag("coreReady")?;
        if flag("isOffline")? || flag("qrLoginAccepted")? {
            // An existing QQ session is temporarily offline, or the user is confirming a scan.
            return Ok(Self::Busy);
        }
        Ok(match data["loginPhase"].as_str() {
            Some("ready") if logged_in && ready => Self::Online,
            _ if logged_in || ready => Self::Busy,
            Some("waiting_qrcode") if data["qrcodeurl"].as_str().is_some_and(|s| !s.is_empty()) => {
                Self::WaitingForScan
            }
            Some("offline") => Self::LoggedOut,
            _ => Self::Busy,
        })
    }
}

#[derive(Clone)]
pub(super) struct WebUi {
    client: Client,
    pub(super) root: String,
    login_hash: String,
    credential: Option<String>,
}

impl WebUi {
    pub(super) fn new(login_hash: String) -> Result<Self> {
        ensure!(
            login_hash.len() == 64 && login_hash.bytes().all(|b| b.is_ascii_hexdigit()),
            "NapCat WebUI 登录配置无效"
        );
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()?;
        Ok(Self {
            client,
            root: "http://napcat:6099/api".into(),
            login_hash,
            credential: None,
        })
    }

    async fn post(&self, action: &str, body: Value) -> Result<Value> {
        let mut request = self.client.post(format!("{}/{action}", self.root)).json(&body);
        if let Some(credential) = &self.credential {
            request = request.bearer_auth(credential);
        }
        let mut response = request.send().await.map_err(|_| anyhow!("NapCat WebUI 无法连接"))?;
        ensure!(response.status().is_success(), "NapCat WebUI HTTP {}", response.status());
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| anyhow!("NapCat 响应中断"))? {
            ensure!(bytes.len() + chunk.len() <= 256 * 1024, "NapCat 响应过大");
            bytes.extend_from_slice(&chunk);
        }
        // The upstream message may contain account data, authorization material or QR URLs.
        let mut value: Value = serde_json::from_slice(&bytes).context("NapCat WebUI 响应格式错误")?;
        ensure!(value["code"].as_i64() == Some(0), "NapCat WebUI 拒绝请求");
        Ok(value["data"].take())
    }

    async fn call(&mut self, action: &str, body: Value) -> Result<Value> {
        if self.credential.is_none() {
            let login = self.post("auth/login", json!({"hash": self.login_hash})).await?;
            let token = login["Credential"].as_str().filter(|s| !s.is_empty())
                .context("未取得 NapCat WebUI 会话")?;
            self.credential = Some(token.to_owned());
        }
        let result = self.post(action, body).await;
        if result.is_err() {
            // Re-authenticate on the next observation. Never replay a login on a lost response.
            self.credential = None;
        }
        result
    }

    pub(super) async fn phase(&mut self) -> Result<Phase> {
        Phase::parse(&self.call("QQLogin/CheckLoginStatus", json!({})).await?)
    }

    pub(super) async fn verify_online(&mut self, account: &str) -> Result<()> {
        let info = self.call("QQLogin/GetQQLoginInfo", json!({})).await?;
        ensure!(info["online"] == true && info["uin"] == account, "NapCat 在线账号不匹配");
        Ok(())
    }

    pub(super) async fn verify_target(&mut self, account: &str) -> Result<()> {
        let saved = self.call("QQLogin/GetQuickLoginQQ", json!({})).await?;
        ensure!(saved == account, "NapCat 自动登录账号已更改，暂停恢复");
        Ok(())
    }

    pub(super) async fn can_login(&mut self, account: &str) -> Result<bool> {
        self.verify_target(account).await?;
        let data = self.call("QQLogin/GetQuickLoginListNew", json!({})).await?;
        let accounts = data.as_array().context("NapCat 快速登录列表格式错误")?;
        Ok(accounts.iter().any(|item| item["uin"] == account && item["isQuickLogin"] == true))
    }

    pub(super) async fn quick_login(&mut self, account: &str) -> Result<()> {
        self.call("QQLogin/SetQuickLogin", json!({"uin": account})).await?;
        Ok(())
    }
}
