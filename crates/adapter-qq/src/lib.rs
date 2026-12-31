//! yuantuan-adapter-qq：OneBot 11 反向 WS 服务器（与 AstrBot 的 aiocqhttp 同形态）。
//! yuantuan 起 axum 监听 `GET /ws`（默认 127.0.0.1:6199），NapCat 作为 Websockets客户端连入。
//! core 不见 CQ 码、echo 回执和 NapCat 登录凭据。反向 WS 由 NapCat 拨入。

mod channels;
pub use channels::{OfficialChannel, OneBotChannel};
mod client;
mod ingest;
mod moderation;
pub mod official;
mod platform;
mod qzone;
mod recovery;
mod server;
mod verification;
pub use verification::OwnerReceiver;
pub use recovery::LoginRecovery;
pub use moderation::moderation_service;
pub use official::official_gateway;
pub use platform::{official_person_id, valid_openid, OfficialQqConfig, ONEBOT_ID, QQ_OFFICIAL_ID};
pub use qzone::qzone_service;

pub use client::{
    onebot_gateway, send_fn, shared_token, AdapterHandle, NapcatConfig, NapcatSender, SharedToken,
};
pub use server::spawn;

/// Platform-specific avatar URL formatter registered into the core/webui memory interface.
pub fn avatar_resolver() -> yuantuan_core::memory::AvatarResolver {
    std::sync::Arc::new(|platform, uid| {
        if platform == "qq" && !uid.is_empty() && uid.bytes().all(|c| c.is_ascii_digit()) {
            Some(format!("https://q1.qlogo.cn/g?b=qq&nk={uid}&s=100"))
        } else {
            None
        }
    })
}
