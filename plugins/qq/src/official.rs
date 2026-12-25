//! Explicit commands only. Never translate numeric QQ operators to OpenIDs.
use super::*;
use anyhow::{bail, ensure};
use yuantuan_plugin_api::platform::qq;

pub(super) struct Admin {
    pub host: Arc<dyn HostServices>,
    pub max_minutes: u64,
}

#[async_trait]
impl Skill for Admin {
    fn available_in_chat(&self, chat: &str) -> bool {
        chat.starts_with("qq-official_group_")
    }

    fn def(&self) -> SkillDef {
        SkillDef {
            name: "qq.official_admin",
            description: "仅接受已授权本群主人输入的 /官方群管 明确命令，禁止代拟或补全",
            prompt_template: String::new(), tools: vec![], role_hint: None,
        }
    }

    fn commands(&self) -> &'static [&'static str] { &["/官方群管"] }

    async fn invoke(&self, ctx: &ToolCtx, slots: Value) -> Result<ToolOutput> {
        ensure!(ctx.chat_type == "group" && ctx.task_id.is_none()
            && qq::official_owner_key(ctx).is_some() && self.host.is_account_owner(ctx),
            "仅允许已绑定的本群主人使用");
        ensure!(slots["explicit_command"] == true, "仅接受明确的官方群管命令");
        let words = slots["original_user_text"].as_str().unwrap_or_default()
            .split_whitespace().collect::<Vec<_>>();
        let (action, args) = match words.as_slice() {
            ["/官方群管", "禁言", member, duration] => {
                let minutes = duration.parse::<u64>().ok().filter(|n| (1..=self.max_minutes).contains(n))
                    .ok_or_else(|| anyhow::anyhow!("禁言时长需为 1 至 {} 分钟", self.max_minutes))?;
                ("official_mute", json!({"member_openid":member,"minutes":minutes}))
            }
            ["/官方群管", "解禁", member] =>
                ("official_mute", json!({"member_openid":member,"minutes":0})),
            ["/官方群管", "撤回"] if slots["reply_to"].is_i64() =>
                ("official_recall", json!({"reply_to":slots["reply_to"]})),
            ["/官方群管", op, id] if matches!(*op, "同意" | "拒绝") =>
                ("official_review", json!({"request_id":id,"op":if *op == "同意" {"approve"} else {"decline"}})),
            _ => bail!("请使用 /官方群管 禁言 本群OpenID 分钟、解禁 本群OpenID、引用消息后撤回、同意或拒绝 入群申请ID"),
        };
        let data = self.host.call_protocol(ctx, qq::OFFICIAL.id, action, args).await?;
        ensure!(data["accepted"] == true, "官方群管操作未获得确认");
        Ok(ToolOutput { summary:"QQ 已受理本次群管操作。".into(), artifacts:vec![], data })
    }
}
