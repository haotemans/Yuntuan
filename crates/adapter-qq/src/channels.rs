//! Independent QQ transports installed through the common channel plugin contract.
use crate::{official::OfficialQq, AdapterHandle};
use std::{path::PathBuf, sync::Arc};
use yuantuan_core::{
    platform::{qq, ChannelPlugin, ChannelSpec, PlatformStatus, ServiceRegistry},
    reply_engine::SendFn,
};
use yuantuan_plugin_api::{GroupModeration, QzoneService};

pub struct OneBotChannel {
    pub handle: Option<AdapterHandle>,
    pub db_path: PathBuf,
    pub owner: Option<u64>,
}

impl ChannelPlugin for OneBotChannel {
    fn spec(&self) -> ChannelSpec { qq::ONEBOT }

    fn sender(&self) -> Option<SendFn> {
        self.handle.clone().map(crate::send_fn)
    }

    fn status(&self) -> PlatformStatus {
        let state = match &self.handle {
            Some(h) if h.is_connected() => "online",
            Some(_) => "offline",
            None => "disabled",
        };
        PlatformStatus {
            id: self.spec().id,
            state,
            account: self.handle.as_ref().map(|h| h.self_qq())
                .filter(|id| *id != 0).map(|id| id.to_string()),
            detail: None,
        }
    }

    fn install_services(&self, services: &mut ServiceRegistry) {
        let Some(handle) = &self.handle else { return };
        services.register_protocol(crate::onebot_gateway(handle.clone()));
        services.register_for::<dyn GroupModeration>(self.spec().id,
            crate::moderation_service(handle.clone(), self.db_path.clone(), self.owner));
        services.register_for::<dyn QzoneService>(self.spec().id,
            crate::qzone_service(handle.clone(), self.owner));
    }
}

pub struct OfficialChannel {
    pub handle: Option<OfficialQq>,
    pub error: Option<String>,
}

impl ChannelPlugin for OfficialChannel {
    fn spec(&self) -> ChannelSpec { qq::OFFICIAL }

    fn sender(&self) -> Option<SendFn> {
        let handle = self.handle.clone()?;
        Some(Arc::new(move |request| {
            let handle = handle.clone();
            Box::pin(async move { handle.send(request).await })
        }))
    }

    fn status(&self) -> PlatformStatus {
        self.handle.as_ref().map(OfficialQq::status).unwrap_or_else(|| PlatformStatus {
            id: self.spec().id, state: "error", account: None, detail: self.error.clone(),
        })
    }

    fn install_services(&self, services: &mut ServiceRegistry) {
        if let Some(handle) = &self.handle {
            services.register_protocol(crate::official_gateway(handle.clone()));
        }
    }
}
