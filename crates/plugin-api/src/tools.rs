use anyhow::Result;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// File retention applies only after the host confirms successful delivery.
/// Outputs that are only downloaded or recorded by an Agent are retained.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArtifactRetention {
    #[default]
    Keep,
    DeleteAfterSend,
}

/// 工具调用上下文：调用方所需的运行资料注入。
/// chat_id / sender_pid 用于配额与权限校验；产物由宿主发送。
/// task_id 由执行器注入，不能由模型通过工具参数选择其他任务的工作区。
#[derive(Debug, Clone)]
pub struct ToolCtx {
    pub task_id: Option<String>,
    pub chat_id: String,
    pub chat_type: String,
    pub sender_pid: String,
    /// 调用方 chat 的语言（后续 prompt 优化按此切换风格；Q010）
    pub locale: Option<String>,
}

impl ToolCtx {
    /// Maximum passive replies to one inbound message, when bounded by the transport.
    pub fn reply_limit(&self) -> Option<usize> {
        use crate::platform::qq;
        (self.inferred_platform() == qq::OFFICIAL.id).then_some(
            (if self.chat_type == "group" { qq::GROUP_LIMIT } else { qq::PRIVATE_LIMIT }) as usize
        )
    }

    /// All plugin entry points resolve the same channel, including legacy private chats.
    pub fn inferred_platform(&self) -> &'static str {
        crate::platform::channel(&self.chat_id).map_or("unknown", |spec| spec.id)
    }
}

#[cfg(test)]
mod context_tests {
    use super::*;
    #[test]
    fn registered_and_unknown_channels_never_fall_through_to_onebot() {
        crate::platform::register("tool-context-test_", "test_channel");
        let context = |id: &str| ToolCtx { task_id:None, chat_id:id.into(), chat_type:"private".into(), sender_pid:"p_42".into(), locale:None };
        assert_eq!(context("tool-context-test_room").inferred_platform(), "test_channel");
        assert_eq!(context("web-chat_private_unregistered").inferred_platform(), "unknown");
        assert_eq!(context("future-chat_room").inferred_platform(), "unknown");
        assert_eq!(context("").inferred_platform(), "unknown");
        assert_eq!(context("42").inferred_platform(), "onebot");
        assert_eq!(context("dm_42").inferred_platform(), "onebot");
        assert_eq!(context("dm_42_fake").inferred_platform(), "unknown");
        assert_eq!(context("qq-official_private_123_openid").inferred_platform(), "qq_official");
    }
    #[test]
    fn old_persisted_tool_contracts_keep_conservative_defaults() {
        let old = serde_json::json!({"name":"old","description":"old","input_schema":{"type":"object"},"output_schema":null,"policy":{},"artifact_retention":"keep"});
        let definition: ToolDefinition = serde_json::from_value(old).unwrap();
        assert_eq!(definition.category, crate::PluginCategory::Core);
        assert!(definition.owner.is_none());
        assert_eq!(definition.policy.effect, ToolEffect::Unknown);
    }
}

/// 单个工具调用结果。
/// 设计原则：Tool 不直接发消息，只返回结构化结果；由调用方（命令直派 / Agent / Bot）决定怎么发。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolOutput {
    /// 一句话给 LLM 或日志用的可读摘要
    pub summary: String,
    /// 附件（已落盘文件的绝对路径列表；例如生图成功的 png）
    pub artifacts: Vec<String>,
    /// 关键数据点（结构化结果，供调用方拼装 Bot 语言；如 seed/耗时/比例等）
    pub data: Value,
}

/// Tool trait：所有能力扩展必须实现。
/// send + sync 是因为 Registry 在 tokio 多任务间共享。
#[async_trait]
pub trait Tool: Send + Sync {
    /// Only declare features essential to producing the result. Optional delivery
    /// preferences (e.g. forward or recall) belong to DeliveryPolicy.
    fn required_capabilities(&self) -> &'static [crate::platform::Capability] { &[] }
    fn category(&self) -> crate::PluginCategory { crate::PluginCategory::Core }
    fn owner(&self) -> Option<&'static str> { None }
    /// 工具名（稳定 ID，Registry 用这个名字索引；命令与 Agent 都用同一份）
    fn name(&self) -> &'static str;
    /// 一句中文描述（给 WebUI 展示与 LLM prompt 用）
    fn description(&self) -> &'static str;

    /// Runtime capability switches are checked separately. This reports implementation readiness.
    fn available_in_chat(&self, _ctx: &ToolCtx) -> bool {
        true
    }

    /// Legacy tools remain conservative until their author declares stronger guarantees.
    fn policy(&self) -> ToolPolicy {
        ToolPolicy::default()
    }

    fn output_schema(&self) -> Option<Value> {
        None
    }

    fn artifact_retention(&self) -> ArtifactRetention {
        ArtifactRetention::Keep
    }

    /// 给 Agent 的 JSON Schema；旧插件可逐步补充，实际参数仍由工具校验。
    fn parameters_schema(&self) -> Value {
        serde_json::json!({"type": "object"})
    }

    /// 可选的任务回放数据；实现者必须限制体积，调用方勿在命令中携带凭据。
    fn audit_details(&self, _args: &Value, _output: &ToolOutput) -> Option<Value> {
        None
    }

    /// 执行。
    /// - `ctx` 是调用上下文（chat/sender 等）
    /// - `args` 是已 parse 的参数（命令直派管道已把 `-m/-r/--seed` 等转成结构化 Value）
    async fn call(&self, ctx: &ToolCtx, args: Value) -> Result<ToolOutput>;

    /// Only the task executor supplies the revision it admitted. It must never
    /// be inferred from model arguments or from a later revision after a pause.
    async fn call_for_task(&self, ctx: &ToolCtx, _revision: i64, args: Value) -> Result<ToolOutput> {
        self.call(ctx, args).await
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolProtocol {
    #[default]
    Json,
    Native,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolEffect {
    ReadOnly,
    WorkspaceWrite,
    ExternalWrite,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCancellation {
    #[default]
    AfterCall,
    DropFuture,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ToolPolicy {
    pub effect: ToolEffect,
    pub timeout_ms: u64,
    pub cancellation: ToolCancellation,
    /// Descriptive only; the current task executor remains serial.
    pub parallel_safe: bool,
}
impl Default for ToolPolicy {
    fn default() -> Self {
        Self {
            effect: ToolEffect::Unknown,
            timeout_ms: 120_000,
            cancellation: ToolCancellation::AfterCall,
            parallel_safe: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolDefinition {
    #[serde(default)]
    pub category: crate::PluginCategory,
    #[serde(default)]
    pub owner: Option<String>,
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub output_schema: Option<Value>,
    pub policy: ToolPolicy,
    pub artifact_retention: ArtifactRetention,
}
impl ToolDefinition {
    pub fn of(tool: &dyn Tool) -> Self {
        let mut policy = tool.policy();
        policy.timeout_ms = policy.timeout_ms.clamp(1, 120_000);
        let schema = tool.parameters_schema();
        Self {
            category: tool.category(),
            owner: tool.owner().map(str::to_owned),
            name: tool.name().into(),
            description: tool.description().into(),
            input_schema: if schema.is_null() {
                serde_json::json!({"type":"object"})
            } else {
                schema
            },
            output_schema: tool.output_schema(),
            policy,
            artifact_retention: tool.artifact_retention(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolCall {
    pub call_id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolErrorKind {
    InvalidArguments,
    InvalidOutput,
    Unavailable,
    PermissionDenied,
    Timeout,
    Cancelled,
    ExecutionFailed,
    Panic,
    Protocol,
    ResultUnknown,
}

/// Precondition kinds must only be returned before any external action has started.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolError {
    pub kind: ToolErrorKind,
    pub message: String,
}
impl ToolError {
    pub fn new(kind: ToolErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}
impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for ToolError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolStatus {
    Succeeded,
    Rejected,
    Failed,
    Unknown,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolResult {
    pub call_id: String,
    pub name: String,
    pub task_id: String,
    pub revision: i64,
    pub receipt_id: Option<String>,
    pub status: ToolStatus,
    pub output: Option<ToolOutput>,
    pub error: Option<ToolError>,
    /// No automatic retries. Only rejected arguments may be corrected in a later bounded round.
    pub retryable: bool,
    pub external_action_started: bool,
    pub elapsed_ms: u64,
}
