//! QQ 渠道的标识、前缀与配置：全部属于适配层，核心层不再持有任何 QQ 概念。
use anyhow::{ensure, Result};
use serde::Deserialize;
use std::collections::BTreeMap;

/// OneBot/NapCat 渠道标识（会话 ID 无前缀）。
pub const ONEBOT_ID: &str = yuantuan_plugin_api::platform::qq::ONEBOT.id;
/// QQ 官方机器人渠道标识。
pub const QQ_OFFICIAL_ID: &str = yuantuan_plugin_api::platform::qq::OFFICIAL.id;
/// QQ 官方机器人会话/人物标识前缀。
pub const QQ_OFFICIAL_PREFIX: &str = yuantuan_plugin_api::platform::qq::OFFICIAL.prefix;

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
