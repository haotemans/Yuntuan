//! Channel declarations shared by adapters, the host and business plugins.
pub mod qq;

use serde::Serialize;
use std::sync::RwLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    Image,
    Video,
    VideoCaption,
    RecallSource,
    Forward,
    IndexedQuotes,
    DirectMention,
    MentionSource,
    GroupModeration,
    SocialFeed,
    /// Plain text reaches this channel by committing a local transcript row.
    LocalTranscript,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChannelSpec {
    pub id: &'static str,
    /// Nonempty for anchored routes. The empty prefix is reserved for legacy numeric targets.
    pub prefix: &'static str,
    pub capabilities: &'static [Capability],
}

impl ChannelSpec {
    pub fn supports(self, capability: Capability) -> bool {
        self.capabilities.contains(&capability)
    }
}

static CHANNELS: RwLock<Vec<ChannelSpec>> = RwLock::new(Vec::new());

pub fn register_channel(spec: ChannelSpec) {
    if spec.id.is_empty() || spec.prefix.is_empty() { return; }
    let mut channels = CHANNELS.write().unwrap_or_else(|e| e.into_inner());
    channels.retain(|known| known.prefix != spec.prefix);
    channels.push(spec);
}

/// Compatibility for adapters that previously registered only an ID and prefix.
pub fn register(prefix: &'static str, platform: &'static str) {
    let spec = if (prefix, platform) == (qq::OFFICIAL.prefix, qq::OFFICIAL.id) {
        qq::OFFICIAL
    } else {
        ChannelSpec { id: platform, prefix, capabilities: &[] }
    };
    register_channel(spec);
}

pub fn channel(chat: &str) -> Option<ChannelSpec> {
    CHANNELS.read().unwrap_or_else(|e| e.into_inner()).iter()
        .filter(|spec| chat.starts_with(spec.prefix))
        .max_by_key(|spec| spec.prefix.len()).copied()
        .or_else(|| chat.starts_with(qq::OFFICIAL.prefix).then_some(qq::OFFICIAL))
        .or_else(|| qq::numeric_chat(chat).then_some(qq::ONEBOT))
}

/// The old routing API returns only anchored channels.
pub fn chat_platform(chat: &str) -> Option<&'static str> {
    channel(chat).filter(|spec| !spec.prefix.is_empty()).map(|spec| spec.id)
}

pub fn supports(chat: &str, capability: Capability) -> bool {
    channel(chat).is_some_and(|spec| spec.supports(capability))
}

pub fn supports_all(chat: &str, required: &[Capability]) -> bool {
    required.is_empty() || channel(chat).is_some_and(|spec| required.iter().all(|c| spec.supports(*c)))
}

/// Resolve an adapter's declarations even when its connection is offline.
/// A declaration says nothing about live readiness or a caller's permissions.
pub fn declared(id: &str) -> Option<ChannelSpec> {
    CHANNELS
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .find(|spec| spec.id == id)
        .copied()
        .or_else(|| {
            [qq::OFFICIAL, qq::ONEBOT]
                .into_iter()
                .find(|spec| spec.id == id)
        })
}

pub fn registered() -> Vec<(&'static str, &'static str)> {
    CHANNELS.read().unwrap_or_else(|e| e.into_inner()).iter()
        .map(|c| (c.prefix, c.id)).collect()
}

#[derive(Clone, Serialize)]
pub struct PlatformStatus {
    pub id: &'static str,
    pub state: &'static str,
    pub account: Option<String>,
    pub detail: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_plugins_are_portable_but_native_services_are_scoped() {
        use Capability::*;
        for id in ["42", "dm_42", "qq-official_group_123_room", "qq-official_private_123_member"] {
            assert!(supports_all(id, &[Image, Video]));
            assert_eq!(supports(id, GroupModeration), qq::numeric_chat(id));
            assert_eq!(supports(id, SocialFeed), qq::numeric_chat(id));
            assert_eq!(supports(id, VideoCaption), !qq::numeric_chat(id));
        }
        assert!(!supports_all("unregistered_room", &[Image]));
        assert!(supports_all("unregistered_room", &[]));
        assert!(!supports("dm_42_extra", GroupModeration));
        assert!(!supports("0", SocialFeed));
    }

    #[test]
    fn prefixes_resolve_by_longest_match_and_ignore_unknown_chats() {
        register("unit-a_", "unit_a");
        register("unit-a_deep_", "unit_a_deep");
        assert_eq!(chat_platform("unit-a_room"), Some("unit_a"));
        assert_eq!(chat_platform("unit-a_deep_room"), Some("unit_a_deep"));
        assert_eq!(chat_platform("plain-room"), None);
        // 重新登记同一前缀以最后一次为准。
        register("unit-a_", "unit_a_v2");
        assert_eq!(chat_platform("unit-a_room"), Some("unit_a_v2"));
        assert!(registered().iter().any(|(prefix, _)| *prefix == "unit-a_"));
        register("", "ignored");
        assert_eq!(chat_platform(""), None);
    }
}
