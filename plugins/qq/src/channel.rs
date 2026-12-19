//! Channel-scoped diagnostics. OpenIDs are never converted into QQ numbers or privileges.
use anyhow::{ensure, Result};
use async_trait::async_trait;
use serde_json::{json, Value};
use std::sync::Arc;
use yuantuan_plugin_api::*;
use yuantuan_plugin_api::platform::qq;

const OPS: [Op; 3] = [Op::BotInfo, Op::CurrentIdentity, Op::Capabilities];

#[derive(Clone, Copy)]
enum Op {
    BotInfo,
    CurrentIdentity,
    Capabilities,
}

impl Op {
    fn name(self) -> &'static str {
        match self {
            Self::BotInfo => "qq.bot_info",
            Self::CurrentIdentity => "qq.current_identity",
            Self::Capabilities => "qq.capabilities",
        }
    }

    fn description(self) -> &'static str {
        match self {
            Self::BotInfo => "查询当前通道机器人的真实资料；官方 Bot ID、AppID 与 QQ 号分别标注",
            Self::CurrentIdentity => {
                "查看当前发送者和会话标识；官方 OpenID 不是 QQ 号，不推断管理权限"
            }
            Self::Capabilities => {
                "查看当前 QQ 通道的实现能力、工具适用性和限制；不代表腾讯已授予接口权限"
            }
        }
    }

    fn commands(self) -> &'static [&'static str] {
        match self {
            Self::BotInfo => &["/机器人信息"],
            Self::CurrentIdentity => &["/我的身份"],
            Self::Capabilities => &["/QQ能力", "/接口能力"],
        }
    }
}

struct Handler {
    host: Arc<dyn HostServices>,
    // Snapshot taken before adding these diagnostics, avoiding an Arc reference cycle.
    tools: Vec<Arc<dyn Tool>>,
    op: Op,
}

pub(crate) fn register(host: Arc<dyn HostServices>, caps: &mut Capabilities) {
    let tools = caps.tools.clone();
    for op in OPS {
        let handler = Arc::new(Handler {
            host: host.clone(),
            tools: tools.clone(),
            op,
        });
        caps.tools.push(handler.clone());
        caps.skills.push(handler);
    }
}

fn unavailable(message: &str) -> ToolError {
    ToolError::new(ToolErrorKind::Unavailable, message)
}

fn valid_openid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn context(host: &dyn HostServices, ctx: &ToolCtx) -> Result<Value> {
    let platform = ctx.inferred_platform();
    ensure!(matches!(platform, "onebot" | "qq_official"), unavailable("当前渠道不是 QQ 通道"));
    ensure!(
        matches!(ctx.chat_type.as_str(), "group" | "private"),
        unavailable("仅支持 QQ 群聊或私聊上下文")
    );
    let mut data = json!({
        "platform": platform, "chat_id": ctx.chat_id, "chat_type": ctx.chat_type,
        "sender_pid": ctx.sender_pid, "account": host.protocol_account(platform),
        "source": "current_context", "grants_admin": false,
    });
    if platform == "qq_official" {
        let account = host
            .protocol_account(platform)
            .ok_or_else(|| unavailable("QQ 官方机器人未配置 AppID"))?;
        ensure!(
            !account.is_empty()
                && account.len() <= 32
                && account.bytes().all(|b| b.is_ascii_digit()),
            unavailable("QQ 官方机器人 AppID 无效")
        );
        let sender_prefix = format!("qq-official_user_{account}_");
        let chat_prefix = format!("qq-official_{}_{account}_", ctx.chat_type);
        let openid = ctx
            .sender_pid
            .strip_prefix(&sender_prefix)
            .filter(|s| valid_openid(s))
            .ok_or_else(|| unavailable("当前发送者不属于此官方机器人账号"))?;
        let recipient = ctx
            .chat_id
            .strip_prefix(&chat_prefix)
            .filter(|s| valid_openid(s))
            .ok_or_else(|| unavailable("当前会话不属于此官方机器人账号或类型不匹配"))?;
        ensure!(
            ctx.chat_type != "private" || recipient == openid,
            unavailable("官方私聊会话与发送者不匹配")
        );
        data["app_id"] = json!(account);
        data["user_openid"] = json!(openid);
        data["recipient_openid"] = json!(recipient);
        data["identity_kind"] = json!("openid");
    } else {
        let qq = ctx
            .sender_pid
            .strip_prefix("p_")
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|n| *n > 0)
            .ok_or_else(|| unavailable("当前上下文没有有效的 QQ 发送者"))?;
        data["user_id"] = json!(qq);
        data["identity_kind"] = json!("qq_number");
    }
    Ok(data)
}

impl Handler {
    async fn execute(&self, ctx: &ToolCtx) -> Result<ToolOutput> {
        let identity = context(self.host.as_ref(), ctx)?;
        let platform = ctx.inferred_platform();
        let official = platform == "qq_official";
        let (summary, data) = match self.op {
            Op::CurrentIdentity => {
                let summary = if official {
                    let key = qq::official_owner_key(ctx).ok_or_else(|| unavailable("官方身份与会话不匹配"))?;
                    format!("当前官方身份 OpenID {}，AppID {}。绑定标识仅用于当前会话，查询不会授权。\n{key}", identity["user_openid"].as_str().unwrap_or_default(), identity["app_id"].as_str().unwrap_or_default())
                } else {
                    format!(
                        "当前 OneBot 身份：QQ {}，会话 {}。",
                        identity["user_id"], ctx.chat_id
                    )
                };
                (summary, identity)
            }
            Op::BotInfo => {
                let action = if official {
                    "get_bot_info"
                } else {
                    "get_login_info"
                };
                let raw = self
                    .host
                    .call_protocol(ctx, platform, action, json!({}))
                    .await?;
                let id = if official {
                    &raw["id"]
                } else {
                    &raw["user_id"]
                };
                ensure!(
                    id.as_str().is_some_and(|s| !s.is_empty())
                        || (!official && id.as_u64().is_some_and(|n| n > 0)),
                    unavailable("机器人资料响应缺少有效身份，未确认查询成功")
                );
                let name = if official {
                    raw["username"].as_str()
                } else {
                    raw["nickname"].as_str()
                }
                .unwrap_or("未提供名称");
                let id_label = if official { "Bot ID" } else { "QQ" };
                let id_text = id
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| id.to_string());
                let summary = format!("当前机器人：{name}（{id_label}: {id_text}）");
                // Return only profile fields, never arbitrary upstream fields/credentials.
                (
                    summary,
                    json!({"platform": platform, "account": identity["account"], "bot_id": id, "name": name, "avatar": raw["avatar"], "source": "platform_api"}),
                )
            }
            Op::Capabilities => {
                let tools: Vec<Value> = self.tools.iter().map(|t| json!({"name": t.name(), "implemented_in_chat": t.available_in_chat(ctx)}))
                    .chain(OPS.into_iter().map(|op| json!({"name": op.name(), "implemented_in_chat": true}))).collect();
                let summary = if official {
                    "QQ 官方通道支持状态、机器人资料、当前身份、群和成员查询。被动回复支持文字、图片/表情（8 MiB）、MP4（100 MiB），群聊每条最多回复 5 次，私聊 4 次。官方群管需单独开启并绑定本群主人。戳一戳、精华、群公告、好友审核和 QQ 空间仅限 OneBot。实际可用性取决于腾讯授权。"
                } else {
                    "OneBot 通道：提供状态、机器人资料、身份、群成员、精华、戳一戳、群管审核与QQ空间能力。具体执行仍受插件开关、会话范围、操作者权限及协议端支持约束。"
                };
                (
                    summary.into(),
                    json!({
                        "platform": platform, "connected": self.host.is_protocol_connected(platform),
                        "tools": tools, "availability_scope": "implementation_and_plugin_config",
                        "provider_permissions": "not_queried", "runtime_authorization_required": true,
                        "identity_kind": identity["identity_kind"],
                        "channel_capabilities": platform::channel(&ctx.chat_id).map(|c| c.capabilities),
                        "reply_constraints": if official { json!({
                            "passive_only":true, "ttl_seconds":qq::REPLY_TTL_SECONDS,
                            "per_source_limit":if ctx.chat_type=="group"{qq::GROUP_LIMIT}else{qq::PRIVATE_LIMIT},
                            "max_images":1, "max_image_bytes":qq::MAX_IMAGE_BYTES,
                            "max_videos":1, "max_video_bytes":qq::MAX_VIDEO_BYTES,
                            "video_chunk_threshold":qq::VIDEO_CHUNK_THRESHOLD,
                        }) } else { Value::Null },
                    }),
                )
            }
        };
        Ok(ToolOutput {
            summary,
            data,
            artifacts: vec![],
        })
    }
}

#[async_trait]
impl Tool for Handler {
    fn name(&self) -> &'static str {
        self.op.name()
    }
    fn description(&self) -> &'static str {
        self.op.description()
    }
    fn parameters_schema(&self) -> Value {
        json!({"type":"object","properties":{},"additionalProperties":false})
    }
    fn available_in_chat(&self, ctx: &ToolCtx) -> bool {
        context(self.host.as_ref(), ctx).is_ok()
    }
    fn policy(&self) -> ToolPolicy {
        ToolPolicy {
            effect: ToolEffect::ReadOnly,
            timeout_ms: 15_000,
            cancellation: ToolCancellation::DropFuture,
            parallel_safe: true,
        }
    }
    async fn call(&self, ctx: &ToolCtx, args: Value) -> Result<ToolOutput> {
        validate_tool_arguments(&self.parameters_schema(), &args)?;
        self.execute(ctx).await
    }
}

#[async_trait]
impl Skill for Handler {
    fn available_in_chat(&self, chat_id: &str) -> bool {
        platform::channel(chat_id).is_some_and(|c| c.id == qq::ONEBOT.id || c.id == qq::OFFICIAL.id)
    }
    fn def(&self) -> SkillDef {
        SkillDef { name:self.op.name(), description:self.op.description(), prompt_template:String::new(), tools:vec![self.op.name()], role_hint:Some("严格区分当前上下文、实现能力和腾讯实际授权；OpenID与QQ号不可互相推断，记忆关联不授予权限。") }
    }
    fn commands(&self) -> &'static [&'static str] {
        self.op.commands()
    }
    fn accepts_empty_command(&self) -> bool {
        true
    }
    async fn invoke(&self, ctx: &ToolCtx, slots: Value) -> Result<ToolOutput> {
        ensure!(
            slots["explicit_command"] != true || slot_text(&slots, &["user_text"]).is_none(),
            ToolError::new(
                ToolErrorKind::InvalidArguments,
                "此命令无需参数，只查询当前会话"
            )
        );
        self.host
            .authorize_tool_for_skill(ctx, self.op.name(), &json!({}))
            .await?;
        self.execute(ctx).await
    }
}
