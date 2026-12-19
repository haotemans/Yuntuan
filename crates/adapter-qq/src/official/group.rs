//! All targets belong to the authenticated app and incoming group.
use super::*;
use reqwest::Method;
use yuantuan_plugin_api::{platform::qq, ToolCtx};

impl OfficialQq {
    pub(super) async fn group_action(&self, ctx: &ToolCtx, action: &str, args: Value) -> Result<Value> {
        let app = &self.0.cfg.app_id;
        ensure!(self.0.cfg.enabled && ctx.chat_type == "group" && qq::official_owner_key(ctx).is_some(),
            "需要有效的 QQ 官群上下文");
        let group = ctx.chat_id.strip_prefix(&format!("{QQ_OFFICIAL_PREFIX}group_{app}_"))
            .filter(|id| valid_openid(id)).context("群与当前 AppID 不匹配")?;
        let base = format!("/v2/groups/{group}");
        let (method, path, body) = match action {
            "get_group_info" => (Method::GET, format!("{base}/info"), None),
            "get_group_member_info" | "official_mute" => {
                let prefix = format!("{QQ_OFFICIAL_PREFIX}user_{app}_");
                let actor = ctx.sender_pid.strip_prefix(&prefix).context("发送者身份无效")?;
                let member = match args.get("member_openid") {
                    None if action == "get_group_member_info" => actor,
                    Some(id) => id.as_str().filter(|s| valid_openid(s) && *s != "all")
                        .context("成员 OpenID 无效")?,
                    _ => anyhow::bail!("缺少成员 OpenID"),
                };
                if member != actor {
                    let mut c = db::connect(&self.0.db_path).await?;
                    let seen: i64 = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM messages WHERE chat_id=? AND chat_type='group' AND sender_pid=?)"
                    ).bind(&ctx.chat_id).bind(format!("{prefix}{member}")).fetch_one(&mut *c).await?;
                    ensure!(seen == 1, "未在本群记录中找到该成员，请核对本群 OpenID");
                }
                if action == "get_group_member_info" {
                    (Method::GET, format!("{base}/members/{member}"), None)
                } else {
                    ensure!(member != actor, "不能对自己执行禁言操作");
                    let minutes = args["minutes"].as_i64().filter(|n| (0..=43200).contains(n))
                        .context("禁言时长无效")?;
                    let mut item = json!({"op":"del","member_openid":member});
                    if minutes > 0 {
                        let mut c = db::connect(&self.0.db_path).await?;
                        let expiry: String = sqlx::query_scalar(
                            "SELECT strftime('%Y-%m-%dT%H:%M:%SZ',unixepoch()+?,'unixepoch')"
                        ).bind(minutes * 60).fetch_one(&mut *c).await?;
                        item["op"] = json!("add");
                        item["mute_expire_at"] = json!(expiry);
                    }
                    (Method::POST, format!("{base}/restrict_chat_setting"), Some(json!({"members":[item]})))
                }
            }
            "official_recall" => {
                let id = args["reply_to"].as_i64().context("请引用要撤回的本群消息")?;
                let mut c = db::connect(&self.0.db_path).await?;
                let key: String = sqlx::query_scalar(
                    "SELECT q.message_key FROM messages m JOIN platform_quote_keys q USING(msg_id)
                     WHERE m.msg_id=? AND m.chat_id=? AND m.chat_type='group' AND m.ts>=unixepoch()-120
                     AND length(q.message_key)>0"
                ).bind(id).bind(&ctx.chat_id).fetch_optional(&mut *c).await?
                    .context("仅支持引用本群两分钟内有平台消息标识的消息")?;
                ensure!(key.len() <= 512 && key.bytes().all(|b| b.is_ascii_alphanumeric()
                    || matches!(b, b'_' | b'-' | b'=')), "平台消息标识无效");
                (Method::DELETE, format!("{base}/messages/{key}"), None)
            }
            "official_review" => {
                let id = args["request_id"].as_str().filter(|s| !s.is_empty() && s.len() <= 256)
                    .context("入群申请 ID 无效")?;
                let op = args["op"].as_str().filter(|s| matches!(*s, "approve" | "decline"))
                    .context("审核操作无效")?;
                let token = self.token().await?;
                let response = self.request(Method::GET, &format!("{base}/join_request_list"), &token)
                    .query(&[("limit","100")]).send().await.map_err(|_| anyhow!("获取入群申请失败"))?;
                let page = response_json(response, "获取入群申请").await?;
                let mut matching = page["list"].as_array().context("申请列表格式无效")?
                    .iter().filter(|v| v["join_request_id"].as_str() == Some(id));
                let member = matching.next().and_then(|v| v["member_openid"].as_str())
                    .filter(|s| valid_openid(s)).context("未在本群当前申请列表找到该 ID")?;
                ensure!(matching.next().is_none(), "入群申请标识重复，已取消操作");
                (Method::POST, format!("{base}/approval_join_request/{member}"),
                    Some(json!({"join_request_id":id,"op":op})))
            }
            _ => anyhow::bail!("未知的官方群操作"),
        };
        let token = self.token().await?;
        let read = method == Method::GET;
        let mut req = self.request(method, &path, &token);
        if let Some(body) = body { req = req.json(&body); }
        let res = req.send().await.map_err(|_| anyhow!("QQ 官群请求未获得确认"))?;
        if !read && res.status() == reqwest::StatusCode::NO_CONTENT {
            return Ok(json!({"accepted":true}));
        }
        let value = response_json(res, "QQ 官群接口").await?;
        if !read { return Ok(json!({"accepted":true})); }
        let raw = value.get("data").unwrap_or(&value);
        Ok(if action == "get_group_info" {
            json!({"group_name":raw.get("group_name").unwrap_or(&raw["name"]),
                "member_count":raw["member_count"],"max_member_count":raw["max_member_count"]})
        } else {
            json!({"card":raw.get("member_nickname").unwrap_or(&raw["nick"]),
                "nickname":raw["nickname"],"role":raw["role"]})
        })
    }
}
