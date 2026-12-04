use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const ONEBOT_ID: &str = "onebot";
pub const QQ_OFFICIAL_ID: &str = "qq_official";
pub const QQ_OFFICIAL_PREFIX: &str = "qq-official_";
pub const WEB_CHAT_ID: &str = "web_chat";
pub const WEB_CHAT_PREFIX: &str = "web-chat_";
/// Web 聊天渠道的会话 ID 前缀：`web-chat_private_<session>`。
pub const WEB_CHAT_CHAT_PREFIX: &str = "web-chat_private_";

/// 渠道归属只由 chat_id 前缀决定；无前缀即 OneBot。
pub fn chat_platform(id: &str) -> Option<&'static str> {
    if id.starts_with(QQ_OFFICIAL_PREFIX) {
        Some(QQ_OFFICIAL_ID)
    } else if id.starts_with(WEB_CHAT_PREFIX) {
        Some(WEB_CHAT_ID)
    } else {
        None
    }
}

pub fn web_chat_chat_id(session: &str) -> String {
    format!("{WEB_CHAT_CHAT_PREFIX}{session}")
}

pub fn web_chat_session(chat_id: &str) -> Option<&str> {
    chat_id
        .strip_prefix(WEB_CHAT_CHAT_PREFIX)
        .filter(|session| valid_session_id(session))
}

/// 会话标识：小写十六进制或短横线，1..=32 字节。
pub fn valid_session_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 32
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn valid_openid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub fn official_person_id(app_id: &str, openid: &str) -> String {
    format!("{QQ_OFFICIAL_PREFIX}user_{app_id}_{openid}")
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct OfficialQqConfig {
    pub enabled: bool,
    pub app_id: String,
    pub app_secret: String,
    /// 已废弃：跨渠道记忆关联不再支持。仅为兼容既有 config.toml 解析，值被忽略。
    pub memory_links: BTreeMap<String, String>,
}

impl std::fmt::Debug for OfficialQqConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OfficialQqConfig")
            .field("enabled", &self.enabled)
            .field("app_id", &self.app_id)
            .finish_non_exhaustive()
    }
}

impl OfficialQqConfig {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            (!self.enabled || !self.app_id.is_empty())
                && self.app_id.len() <= 32
                && self.app_id.bytes().all(|b| b.is_ascii_digit()),
            "QQ 官方机器人 AppID 应为数字"
        );
        ensure!(
            (!self.enabled || !self.app_secret.is_empty())
                && self.app_secret.len() <= 256
                && self.app_secret.bytes().all(|b| b.is_ascii_graphic())
                && self.app_secret != "***",
            "请填写有效的 QQ 官方机器人 AppSecret"
        );
        Ok(())
    }
}

#[derive(Clone, Serialize)]
pub struct PlatformStatus {
    pub id: &'static str,
    pub state: &'static str,
    pub account: Option<String>,
    pub detail: Option<String>,
}
