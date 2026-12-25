//! Shared QQ channel contracts. Adapters and QQ-only tools use the same IDs and limits.
use super::{ChannelSpec, Capability::*};

pub const ONEBOT: ChannelSpec = ChannelSpec {
    id: "onebot",
    prefix: "",
    capabilities: &[Image, Video, RecallSource, Forward, GroupModeration, SocialFeed],
};
pub const OFFICIAL: ChannelSpec = ChannelSpec {
    id: "qq_official",
    prefix: "qq-official_",
    capabilities: &[Image, Video, VideoCaption, IndexedQuotes, DirectMention, MentionSource],
};

pub const REPLY_TTL_SECONDS: i64 = 3600;
pub const GROUP_LIMIT: i64 = 5;
pub const PRIVATE_LIMIT: i64 = 4;
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_VIDEO_BYTES: usize = 100 * 1024 * 1024;
pub const VIDEO_CHUNK_THRESHOLD: usize = 5 * 1024 * 1024;

/// Legacy OneBot group and private session IDs, including persisted dm_<QQ> keys.
pub fn numeric_chat(chat: &str) -> bool {
    let id = chat.strip_prefix("dm_").unwrap_or(chat);
    !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit()) && id.parse::<u64>().is_ok_and(|n| n > 0)
}

pub fn valid_openid(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

/// OpenIDs are app-specific. A member identity also belongs to a single group.
pub fn official_owner_key(ctx: &crate::ToolCtx) -> Option<String> {
    if ctx.inferred_platform() != OFFICIAL.id { return None; }
    let (app, member) = ctx.sender_pid.strip_prefix("qq-official_user_")?.split_once('_')?;
    if !valid_app(app) || !valid_openid(member) { return None; }
    match ctx.chat_type.as_str() {
        "private" if ctx.chat_id == format!("qq-official_private_{app}_{member}") =>
            Some(ctx.sender_pid.clone()),
        "group" => {
            let group = ctx.chat_id.strip_prefix(&format!("qq-official_group_{app}_"))?;
            valid_openid(group).then(|| format!("{}/{member}", ctx.chat_id))
        }
        _ => None,
    }
}

fn valid_app(app: &str) -> bool {
    !app.is_empty() && app.len() <= 32 && app.bytes().all(|b| b.is_ascii_digit())
}

pub fn validate_owners(app: &str, keys: &[String]) -> anyhow::Result<()> {
    anyhow::ensure!(keys.len() <= 32, "最多绑定 32 个官方身份");
    let mut seen = std::collections::HashSet::new();
    for key in keys {
        let private = key.strip_prefix(&format!("qq-official_user_{app}_")).is_some_and(valid_openid);
        let group = key.strip_prefix(&format!("qq-official_group_{app}_"))
            .and_then(|v| v.split_once('/'))
            .is_some_and(|(group, member)| valid_openid(group) && valid_openid(member));
        anyhow::ensure!(valid_app(app) && (private || group) && seen.insert(key),
            "官方主人身份无效、重复或与当前 AppID 不匹配，请复制 /我的身份 返回的完整绑定标识");
    }
    Ok(())
}

#[cfg(test)]
mod identity_tests {
    use super::*;
    #[test]
    fn owner_is_bound_to_app_scope_and_conversation() {
        let mut ctx = crate::ToolCtx { task_id:None, chat_type:"private".into(), locale:None,
            chat_id:"qq-official_private_123_a_b".into(), sender_pid:"qq-official_user_123_a_b".into() };
        let private = official_owner_key(&ctx).unwrap();
        assert!(validate_owners("123", std::slice::from_ref(&private)).is_ok());
        ctx.chat_id = "qq-official_private_123_other".into();
        assert!(official_owner_key(&ctx).is_none());
        ctx.chat_type = "group".into();
        ctx.chat_id = "qq-official_group_123_g_1".into();
        let group = official_owner_key(&ctx).unwrap();
        assert_ne!(group, private);
        assert!(validate_owners("123", &[group.clone(),private]).is_ok());
        assert!(validate_owners("124", std::slice::from_ref(&group)).is_err());
        assert!(validate_owners("123", &[group.clone(),group]).is_err());
        ctx.chat_id = "qq-official_group_124_g_1".into();
        assert!(official_owner_key(&ctx).is_none());
        ctx.chat_id = "42".into();
        assert!(official_owner_key(&ctx).is_none());
    }
}
