//! Conversation-local Chat selection and measured successful model calls.
//! No provider secrets or prompts are included in the public catalog/metrics.
use super::*;
use anyhow::ensure;
use crate::db;
use sqlx::Row;

#[derive(Clone)]
pub(super) struct CallScope { pub chat_id: String, pub anchor_msg_id: i64 }

#[derive(Clone, Debug, Serialize)]
pub struct CallMetric {
    pub chat_id: String,
    pub anchor_msg_id: i64,
    pub role: String,
    pub provider: String,
    pub model: String,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub elapsed_ms: u64,
    pub queue_ms: u64,
    pub context_window: Option<u64>,
}
pub type CallSink = Arc<dyn Fn(CallMetric) + Send + Sync>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ChatModel {
    pub provider: String,
    pub model: String,
    pub context_window: Option<u64>,
}

impl LlmGateway {
    pub fn model_catalog(&self) -> Vec<Value> {
        let mut choices = std::collections::BTreeSet::new();
        for (name, provider) in &self.providers {
            if !provider.available { continue; }
            for model in &provider.models { choices.insert((name.clone(), model.clone())); }
        }
        for binding in self.roles.values() { choices.insert((binding.provider.clone(), binding.model.clone())); }
        choices.into_iter().map(|(provider,model)|json!({"provider":provider,"model":model})).collect()
    }

    pub fn validate_chat_model(&self, choice: &ChatModel) -> Result<()> {
        ensure!(!choice.model.trim().is_empty() && choice.model.len() <= 256 && choice.provider.len() <= 128, "模型参数无效");
        ensure!(choice.context_window.is_none_or(|v| (16_384..=2_097_152).contains(&v)), "上下文窗口须为16384至2097152，或留空");
        ensure!(self.model_catalog().iter().any(|m|m["provider"]==choice.provider && m["model"]==choice.model), "模型不在已配置的可用模型目录中，请先在模型服务添加");
        Ok(())
    }

    fn scoped(&self, chat_id: &str, anchor_msg_id: i64, choice: Option<&ChatModel>) -> Result<Self> {
        let mut roles = self.roles.clone();
        if let Some(choice) = choice {
            self.validate_chat_model(choice)?;
            let provider = &self.providers[&choice.provider];
            let defaults = self.role(Role::BotChat);
            roles.insert(Role::BotChat, ResolvedRole {
                provider: choice.provider.clone(), model: choice.model.clone(),
                reasoning_effort: defaults.and_then(|r|r.reasoning_effort), tool_protocol: ToolProtocol::Json,
                base_url: provider.base_url.clone(), api_key: provider.api_key.clone(),
            });
        }
        Ok(Self {
            roles, providers: self.providers.clone(), http: self.http.clone(), gate: self.gate.clone(),
            attachments: self.attachments.clone(),
            concurrency: self.concurrency.clone(), usage_sink: self.usage_sink.clone(),
            decision_blocked: self.decision_blocked.clone(),
            scope: Some(CallScope {chat_id:chat_id.into(),anchor_msg_id}),
            context_window: choice.and_then(|c|c.context_window), call_sink: self.call_sink.clone(),
        })
    }
}

pub async fn selection(db_path: &Path, chat_id: &str) -> Result<Option<ChatModel>> {
    let mut c = db::connect(db_path).await?;
    let row = sqlx::query("SELECT provider,model,context_window FROM chat_model_settings WHERE chat_id=?")
        .bind(chat_id).fetch_optional(&mut *c).await?;
    row.map(|r| Ok(ChatModel {provider:r.try_get("provider")?,model:r.try_get("model")?,context_window:r.try_get::<Option<i64>,_>("context_window")?.map(|v|v as u64)})).transpose()
}

pub async fn for_chat(db_path: &Path, gateway: &Arc<LlmGateway>, chat_id: &str, anchor_msg_id: i64) -> Result<Arc<LlmGateway>> {
    let choice = selection(db_path, chat_id).await?;
    Ok(Arc::new(gateway.scoped(chat_id,anchor_msg_id,choice.as_ref())?))
}

/// Install both at startup and provider hot reload. Shared rate/concurrency gates
/// remain shared across conversation-specific gateway views.
pub fn attach_metrics(gateway: &mut LlmGateway, db_path: std::path::PathBuf) {
    gateway.call_sink = Some(Arc::new(move |metric| {
        let path = db_path.clone();
        tokio::spawn(async move {
            let result = async {
                let mut c = db::connect(&path).await?;
                sqlx::query("INSERT INTO llm_call_metrics(chat_id,anchor_msg_id,role,provider,model,prompt_tokens,completion_tokens,elapsed_ms,queue_ms,context_window,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,unixepoch())")
                    .bind(metric.chat_id).bind(metric.anchor_msg_id).bind(metric.role).bind(metric.provider).bind(metric.model)
                    .bind(metric.prompt_tokens.map(|v|v as i64)).bind(metric.completion_tokens.map(|v|v as i64))
                    .bind(metric.elapsed_ms as i64).bind(metric.queue_ms as i64).bind(metric.context_window.map(|v|v as i64))
                    .execute(&mut *c).await?;
                sqlx::query("DELETE FROM llm_call_metrics WHERE created_at<unixepoch()-2592000").execute(&mut *c).await?;
                Ok::<_,anyhow::Error>(())
            }.await;
            if let Err(error) = result { tracing::warn!(%error,"模型调用指标保存失败"); }
        });
    }));
}

#[cfg(test)]
mod tests;
