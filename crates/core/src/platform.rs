//! Shared channel registry used by adapters and tool contexts.
pub use yuantuan_plugin_api::platform::*;

use crate::reply_engine::{SendFn, SendOperation, SendRequest};
use anyhow::{ensure, Result};
use std::sync::Arc;
pub use yuantuan_plugin_api::ServiceRegistry;

/// Only the current protocol enters a model prompt. Connection metadata,
/// admin switches, users and other channels stay in the admin ledger.
pub(crate) fn profile(chat_id: &str) -> serde_json::Value {
    match channel(chat_id) {
        Some(spec) => serde_json::json!({"id":spec.id,"declared":spec.capabilities}),
        None => serde_json::Value::Null,
    }
}

/// A channel owns transport, runtime probes and any protocol-only host services.
/// Business plugins never select a transport for a reply.
pub trait ChannelPlugin: Send + Sync {
    fn spec(&self) -> ChannelSpec;
    fn sender(&self) -> Option<SendFn>;
    fn status(&self) -> PlatformStatus;
    fn install_services(&self, _services: &mut ServiceRegistry) {}
}

#[derive(Default)]
pub struct Channels {
    plugins: Vec<Box<dyn ChannelPlugin>>,
    senders: std::collections::HashMap<&'static str, (ChannelSpec, SendFn)>,
    numeric: Option<&'static str>,
    services: ServiceRegistry,
}

impl Channels {
    pub fn install(&mut self, plugin: impl ChannelPlugin + 'static) -> Result<()> {
        let spec = plugin.spec();
        ensure!(!spec.id.is_empty(), "渠道标识为空");
        ensure!(self.plugins.iter().all(|p| {
            let other = p.spec();
            other.id != spec.id && other.prefix != spec.prefix
        }), "重复的渠道或会话前缀 {}", spec.id);
        if spec.prefix.is_empty() {
            self.numeric = Some(spec.id);
        } else {
            register_channel(spec);
        }
        if let Some(sender) = plugin.sender() {
            self.senders.insert(spec.id, (spec, sender));
        }
        plugin.install_services(&mut self.services);
        self.plugins.push(Box::new(plugin));
        Ok(())
    }

    pub fn services(&self) -> ServiceRegistry {
        self.services.clone()
    }

    pub fn statuses(&self) -> Vec<PlatformStatus> {
        self.plugins.iter().map(|p| p.status()).collect()
    }

    pub fn sender(self: &Arc<Self>) -> SendFn {
        let channels = self.clone();
        Arc::new(move |request| {
            let channels = channels.clone();
            Box::pin(async move {
                let id = if let Some(route) = &request.platform_reply {
                    ensure!(chat_platform(&route.chat_id) == Some(route.platform), "消息来源与渠道不匹配");
                    route.platform
                } else {
                    ensure!(request.target > 0, "缺少有效的数字发送目标");
                    channels.numeric.ok_or_else(|| anyhow::anyhow!("未接入数字目标渠道"))?
                };
                let (spec, send) = channels.senders.get(id)
                    .ok_or_else(|| anyhow::anyhow!("消息平台 {id} 未接入"))?;
                validate_delivery(*spec, &request)?;
                send(request).await
            })
        })
    }
}

fn validate_delivery(spec: ChannelSpec, request: &SendRequest) -> Result<()> {
    use Capability::*;
    match request.operation {
        SendOperation::RecallSource { .. } => ensure!(spec.supports(RecallSource), "当前渠道不支持撤回"),
        SendOperation::Forward => ensure!(spec.supports(Forward), "当前渠道不支持合并转发"),
        SendOperation::Message => {
            for segment in request.segments.as_array().into_iter().flatten() {
                match segment["type"].as_str() {
                    Some("image") => ensure!(spec.supports(Image), "当前渠道不支持图片"),
                    Some("video") => ensure!(spec.supports(Video), "当前渠道不支持视频"),
                    _ => {}
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reply_engine::{ChatType, PlatformReply};
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TestChannel(ChannelSpec, Arc<AtomicUsize>);

    impl ChannelPlugin for TestChannel {
        fn spec(&self) -> ChannelSpec { self.0 }
        fn sender(&self) -> Option<SendFn> {
            let calls = self.1.clone();
            Some(Arc::new(move |_| {
                calls.fetch_add(1, Ordering::SeqCst);
                Box::pin(async { Ok(json!({"platform_message_id":"ok"})) })
            }))
        }
        fn status(&self) -> PlatformStatus {
            PlatformStatus { id: self.0.id, state: "online", account: None, detail: None }
        }
    }

    #[tokio::test]
    async fn new_channel_requires_no_core_branch_and_cannot_borrow_a_transport() {
        let text = ChannelSpec { id: "text-test", prefix: "text-test_", capabilities: &[] };
        let media = ChannelSpec { id: "video-test", prefix: "video-test_", capabilities: &[Capability::Video] };
        let mut channels = Channels::default();
        let calls = Arc::new(AtomicUsize::new(0));
        for spec in [text, media] {
            channels.install(TestChannel(spec, calls.clone())).unwrap();
        }
        assert!(channels.install(TestChannel(text, calls.clone())).is_err());
        assert!(channels.install(TestChannel(ChannelSpec { prefix: text.prefix, ..media }, calls.clone())).is_err());
        assert_eq!(channels.statuses().len(), 2);
        let send = Arc::new(channels).sender();
        let mut req = SendRequest {
            chat_type: ChatType::Private, target: 0,
            platform_reply: Some(PlatformReply {
                platform: text.id, chat_id: "text-test_room".into(), anchor_msg_id: 1,
            }),
            operation: SendOperation::Message,
            segments: json!([{"type":"video","data":{"file":"fixture"}}]),
        };
        assert!(send(req.clone()).await.is_err());
        req.platform_reply.as_mut().unwrap().platform = media.id;
        assert!(send(req.clone()).await.is_err());
        req.platform_reply.as_mut().unwrap().chat_id = "video-test_room".into();
        assert_eq!(send(req.clone()).await.unwrap()["platform_message_id"], "ok");
        req.operation = SendOperation::Forward;
        assert!(send(req.clone()).await.is_err());
        req.platform_reply = None;
        assert!(send(req).await.is_err());
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }
}
