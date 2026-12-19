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
    capabilities: &[Image, Video, VideoCaption, IndexedQuotes, DirectMention],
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
