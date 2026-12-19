use super::*;
use std::sync::Mutex;

struct MockHost {
    owner: Option<u64>,
    profile: Option<Value>,
    calls: Mutex<Vec<(String, String, Value)>>,
}

impl MockHost {
    fn new(owner: Option<u64>) -> Self {
        Self {
            owner,
            profile: None,
            calls: Mutex::new(vec![]),
        }
    }
}

#[async_trait]
impl HostServices for MockHost {
    fn account_owner_qq(&self) -> Option<u64> {
        self.owner
    }
    fn protocol_account(&self, protocol: &str) -> Option<String> {
        match protocol {
            "onebot" => Some("10001".into()),
            "qq_official" => Some("102030".into()),
            _ => None,
        }
    }
    fn is_protocol_connected(&self, protocol: &str) -> bool {
        matches!(protocol, "onebot" | "qq_official")
    }
    async fn call_protocol(
        &self,
        _ctx: &ToolCtx,
        protocol: &str,
        action: &str,
        params: Value,
    ) -> Result<Value> {
        self.calls
            .lock()
            .unwrap()
            .push((protocol.to_string(), action.to_string(), params.clone()));
        if action == "get_bot_info" {
            if let Some(profile) = &self.profile {
                return Ok(profile.clone());
            }
        }
        Ok(match (protocol, action) {
            ("qq_official", "get_status") => json!({
                "platform": "qq_official",
                "app_id": "102030",
                "state": "online",
                "connected": true
            }),
            ("qq_official", "get_bot_info") => {
                json!({"id":"opaque-bot-id","username":"云团官方","avatar":"https://example.invalid/avatar","access_token":"must-not-return"})
            }
            ("onebot", "get_login_info") => json!({"user_id":10001,"nickname":"云团OneBot"}),
            (_, "get_group_info") => json!({
                "group_id": params["group_id"],
                "group_name": "云团测试群",
                "member_count": 12,
                "max_member_count": 500
            }),
            (_, "get_group_member_info") => json!({
                "user_id": params["user_id"],
                "nickname": "小团",
                "card": "群友小团",
                "role": "member"
            }),
            (_, "get_essence_msg_list") => json!([{"message_id": 1}]),
            _ => json!({"ok": true}),
        })
    }
    async fn chat(&self, _ctx: &ToolCtx, _system: &str, _user: &str) -> Result<String> {
        Ok(String::new())
    }
    async fn authorize_tool_for_skill(
        &self,
        _ctx: &ToolCtx,
        _name: &str,
        _args: &Value,
    ) -> Result<()> {
        Ok(())
    }
    async fn moderate(&self, _ctx: &ToolCtx, _action: ModerationAction) -> Result<()> {
        panic!("official context must not reach OneBot moderation")
    }
    async fn membership(&self, _ctx: &ToolCtx, _action: MembershipAction) -> Result<Value> {
        panic!("official context must not reach OneBot membership")
    }
    async fn qzone(&self, _ctx: &ToolCtx, _action: QzoneAction) -> Result<Value> {
        panic!("official context must not reach OneBot Qzone")
    }
    async fn read_data(&self, _key: &str) -> Result<Option<Value>> {
        Ok(None)
    }
    async fn write_data(&self, _key: &str, _value: Value) -> Result<()> {
        Ok(())
    }
    fn log(&self, _message: &str) {}
}

fn official_ctx(kind: &str) -> ToolCtx {
    ToolCtx {
        task_id: None,
        chat_id: format!(
            "qq-official_{kind}_102030_{}",
            if kind == "private" {
                "member_A-1"
            } else {
                "room_B-2"
            }
        ),
        chat_type: kind.into(),
        sender_pid: "qq-official_user_102030_member_A-1".into(),
        locale: None,
    }
}

#[tokio::test]
async fn official_channel_tools_preserve_scoped_identity_and_do_not_claim_provider_grants() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin()
        .start(PluginContext { host: host.clone() }, json!({}))
        .await
        .unwrap();
    let identity = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.current_identity")
        .unwrap();
    let capabilities = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.capabilities")
        .unwrap();
    for kind in ["group", "private"] {
        let ctx = official_ctx(kind);
        let out = identity.call(&ctx, json!({})).await.unwrap();
        assert_eq!(out.data["user_openid"], "member_A-1");
        assert_eq!(out.data["grants_admin"], false);
        assert!(out.data.get("user_id").is_none());
        let out = capabilities.call(&ctx, json!({})).await.unwrap();
        assert_eq!(out.data["provider_permissions"], "not_queried");
        assert_eq!(out.data["reply_constraints"]["max_video_bytes"], 100 * 1024 * 1024);
        assert!(out.data["channel_capabilities"].as_array().unwrap().contains(&json!("video")));
        assert!(!out.data["channel_capabilities"].as_array().unwrap().contains(&json!("forward")));
        assert_eq!(
            out.data["reply_constraints"]["per_source_limit"],
            if kind == "group" { 5 } else { 4 }
        );
        for entry in out.data["tools"].as_array().unwrap() {
            let tool = caps
                .tools
                .iter()
                .find(|t| t.name() == entry["name"].as_str().unwrap())
                .unwrap();
            assert_eq!(
                entry["implemented_in_chat"],
                tool.available_in_chat(&ctx),
                "{}",
                tool.name()
            );
        }
    }
    let onebot = identity
        .call(&group_ctx("p_10001"), json!({}))
        .await
        .unwrap();
    assert_eq!(onebot.data["user_id"], 10001);
    assert_eq!(onebot.data["grants_admin"], false);
    assert!(host.calls.lock().unwrap().is_empty());
    // Each command alias works with no model and empty arguments.
    for name in ["qq.current_identity", "qq.capabilities"] {
        let skill = caps.skills.iter().find(|s| s.def().name == name).unwrap();
        assert!(skill.accepts_empty_command());
        assert!(!skill.commands().is_empty());
        assert!(skill
            .invoke(
                &official_ctx("private"),
                json!({"explicit_command":true,"user_text":""})
            )
            .await
            .is_ok());
        assert!(skill
            .invoke(
                &official_ctx("private"),
                json!({"explicit_command":true,"user_text":"other-user"})
            )
            .await
            .is_err());
        assert!(skill
            .invoke(
                &official_ctx("private"),
                json!({"user_text":"查询当前通道"})
            )
            .await
            .is_ok());
    }
}

#[tokio::test]
async fn official_context_rejects_cross_account_mixed_identities_and_argument_spoofing() {
    let host = Arc::new(MockHost::new(None));
    let caps = plugin()
        .start(PluginContext { host: host.clone() }, json!({}))
        .await
        .unwrap();
    let mut invalid = vec![];
    let mut ctx = official_ctx("private");
    ctx.sender_pid = "p_10001".into();
    invalid.push(ctx);
    let mut ctx = official_ctx("private");
    ctx.sender_pid = "qq-official_user_999_member_A-1".into();
    invalid.push(ctx);
    let mut ctx = official_ctx("private");
    ctx.chat_id = "qq-official_private_999_member_A-1".into();
    invalid.push(ctx);
    let mut ctx = official_ctx("private");
    ctx.chat_id = "qq-official_private_102030_other".into();
    invalid.push(ctx);
    let mut ctx = official_ctx("group");
    ctx.chat_type = "private".into();
    invalid.push(ctx);
    let mut ctx = official_ctx("group");
    ctx.sender_pid = "qq-official_user_102030_../escape".into();
    invalid.push(ctx);
    for tool in caps.tools.iter().filter(|t| {
        matches!(
            t.name(),
            "qq.bot_info" | "qq.current_identity" | "qq.capabilities"
        )
    }) {
        for ctx in &invalid {
            assert!(!tool.available_in_chat(ctx));
            assert!(tool.call(ctx, json!({})).await.is_err());
        }
        assert!(tool
            .call(&official_ctx("private"), json!({"user_id":10001}))
            .await
            .is_err());
    }
    assert!(host.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn bot_profiles_use_current_protocol_and_return_only_profile_fields() {
    let host = Arc::new(MockHost::new(None));
    let caps = plugin()
        .start(PluginContext { host: host.clone() }, json!({}))
        .await
        .unwrap();
    let tool = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.bot_info")
        .unwrap();
    let out = tool
        .call(&official_ctx("private"), json!({}))
        .await
        .unwrap();
    assert!(out.summary.contains("云团官方"));
    assert_eq!(out.data["bot_id"], "opaque-bot-id");
    assert_eq!(out.data["account"], "102030");
    assert!(!out.data.to_string().contains("must-not-return"));
    let out = tool.call(&group_ctx("p_10001"), json!({})).await.unwrap();
    assert_eq!(out.data["bot_id"], 10001);
    let calls = host.calls.lock().unwrap();
    assert_eq!(
        (&*calls[0].0, &*calls[0].1),
        ("qq_official", "get_bot_info")
    );
    assert_eq!((&*calls[1].0, &*calls[1].1), ("onebot", "get_login_info"));
}

#[tokio::test]
async fn missing_bot_receipt_and_disabled_queries_are_not_reported_as_available() {
    let mut mock = MockHost::new(None);
    mock.profile = Some(json!({"username":"missing identity"}));
    let caps = plugin()
        .start(
            PluginContext {
                host: Arc::new(mock),
            },
            json!({"allow_group_queries":false,"allow_poke":false}),
        )
        .await
        .unwrap();
    assert!(caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.bot_info")
        .unwrap()
        .call(&official_ctx("private"), json!({}))
        .await
        .is_err());
    for kind in ["group", "private"] {
        let ctx = official_ctx(kind);
        assert!(!caps
            .skills
            .iter()
            .find(|s| s.def().name == "qq.group_info")
            .unwrap()
            .available_in_chat(&ctx.chat_id));
        let out = caps
            .tools
            .iter()
            .find(|t| t.name() == "qq.capabilities")
            .unwrap()
            .call(&ctx, json!({}))
            .await
            .unwrap();
        let entry = out.data["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "qq.group_info")
            .unwrap();
        assert_eq!(entry["implemented_in_chat"], false);
    }
}

#[tokio::test]
async fn unsupported_official_operations_fail_before_any_onebot_service_call() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin()
        .start(
            PluginContext { host: host.clone() },
            json!({"allow_owner_notice":true}),
        )
        .await
        .unwrap();
    for chat in ["web-chat_private_demo", "future-channel_123", ""] {
        assert!(caps.skills.iter().all(|s| !s.available_in_chat(chat)));
        let ctx = ToolCtx { chat_id: chat.into(), ..official_ctx("private") };
        for tool in &caps.tools {
            assert!(!tool.available_in_chat(&ctx));
            assert!(tool.call(&ctx, json!({})).await.is_err());
        }
    }
    for kind in ["group", "private"] {
        let expected = if kind == "group" {
            vec![
                "qq.bot_info",
                "qq.capabilities",
                "qq.channel_status",
                "qq.current_identity",
                "qq.group_info",
                "qq.member_info",
            ]
        } else {
            vec![
                "qq.bot_info",
                "qq.capabilities",
                "qq.channel_status",
                "qq.current_identity",
            ]
        };
        let mut visible: Vec<_> = caps
            .skills
            .iter()
            .filter(|s| s.available_in_chat(&official_ctx(kind).chat_id))
            .map(|s| s.def().name)
            .collect();
        visible.sort_unstable();
        assert_eq!(visible, expected);
        // Even a numeric owner-looking sender must not bypass the channel boundary.
        let mut ctx = official_ctx(kind);
        ctx.sender_pid = "p_10001".into();
        for tool in caps.tools.iter().filter(|t| !t.available_in_chat(&ctx)) {
            let args = json!({"user_id":20002,"message_id":10,"duration_minutes":1,"request_id":1,"reason":"test","content":"test"});
            assert!(tool.call(&ctx, args).await.is_err(), "{}", tool.name());
        }
    }
    assert!(host.calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn official_queries_use_member_openids_and_numeric_owner_cannot_moderate() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin().start(PluginContext { host:host.clone() },
        json!({"official_group_admin":true})).await.unwrap();
    let ctx = official_ctx("group");
    let member = caps.tools.iter().find(|t| t.name()=="qq.member_info").unwrap();
    assert!(member.available_in_chat(&ctx));
    assert!(member.call(&ctx,json!({"user_id":10001})).await.is_err());
    let out = member.call(&ctx,json!({"member_openid":"member_A-1"})).await.unwrap();
    assert!(out.summary.contains("群友小团"));
    let admin = caps.skills.iter().find(|s| s.def().name=="qq.official_admin").unwrap();
    assert!(!admin.available_in_chat(&official_ctx("private").chat_id));
    assert!(admin.invoke(&ctx,json!({"explicit_command":true,"original_user_text":"/官方群管 解禁 member"})).await.is_err());
    let calls = host.calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0], ("qq_official".into(), "get_group_member_info".into(), json!({"member_openid":"member_A-1"})));
}

fn group_ctx(sender: &str) -> ToolCtx {
    ToolCtx {
        task_id: None,
        chat_id: "888888".into(),
        chat_type: "group".into(),
        sender_pid: sender.into(),
        locale: None,
    }
}

#[tokio::test]
async fn qq_plugin_calls_onebot_protocol_for_group_info_and_poke() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin()
        .start(
            PluginContext { host: host.clone() },
            json!({"allow_poke": true, "allow_group_queries": true, "allow_owner_notice": false}),
        )
        .await
        .unwrap();

    let group_info = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.group_info")
        .unwrap();
    let out = group_info
        .call(&group_ctx("p_20002"), json!({}))
        .await
        .unwrap();
    assert!(out.summary.contains("云团测试群"));

    let poke = caps.tools.iter().find(|t| t.name() == "qq.poke").unwrap();
    let out = poke
        .call(&group_ctx("p_20002"), json!({"user_id": 30003}))
        .await
        .unwrap();
    assert!(out.summary.contains("30003"));

    let calls = host.calls.lock().unwrap();
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].0, "onebot");
    assert_eq!(calls[0].1, "get_group_info");
    assert_eq!(calls[0].2["group_id"], 888888);
    assert_eq!(calls[1].1, "send_poke");
    assert_eq!(calls[1].2, json!({"group_id": 888888, "user_id": 30003}));
}

#[tokio::test]
async fn qq_notice_requires_config_flag_and_account_owner() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin()
        .start(
            PluginContext { host: host.clone() },
            json!({"allow_poke": false, "allow_group_queries": true, "allow_owner_notice": true}),
        )
        .await
        .unwrap();

    let notice = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.group_notice")
        .unwrap();
    assert!(notice
        .call(&group_ctx("p_20002"), json!({"content": "hi"}))
        .await
        .is_err());
    assert!(notice
        .call(&group_ctx("p_10001"), json!({"content": "群规更新"}))
        .await
        .is_ok());

    let poke = caps.tools.iter().find(|t| t.name() == "qq.poke").unwrap();
    assert!(poke.call(&group_ctx("p_10001"), json!({})).await.is_err());
}

#[tokio::test]
async fn qq_plugin_rejects_non_onebot_channel() {
    let host = Arc::new(MockHost::new(Some(10001)));
    let caps = plugin()
        .start(
            PluginContext { host },
            json!({"allow_poke": true, "allow_group_queries": true, "allow_owner_notice": false}),
        )
        .await
        .unwrap();

    let official_ctx = ToolCtx {
        task_id: None,
        chat_id: "qq-official_group_abc".into(),
        chat_type: "group".into(),
        sender_pid: "p_10001".into(),
        locale: None,
    };
    let poke = caps.tools.iter().find(|t| t.name() == "qq.poke").unwrap();
    assert!(!poke.available_in_chat(&official_ctx));
    assert!(poke
        .call(&official_ctx, json!({"user_id": 10001}))
        .await
        .is_err());

    let qzone_pub = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.qzone_publish")
        .unwrap();
    assert!(!qzone_pub.available_in_chat(&official_ctx));

    let recall = caps.tools.iter().find(|t| t.name() == "qq.recall").unwrap();
    assert!(!recall.available_in_chat(&official_ctx));

    let status = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.channel_status")
        .unwrap();
    assert!(status.available_in_chat(&official_ctx));
    let official_status = status.call(&official_ctx, json!({})).await.unwrap();
    assert!(official_status.summary.contains("QQ 官方机器人"));
    assert_eq!(official_status.data["app_id"], "102030");

    let group_info = caps
        .tools
        .iter()
        .find(|t| t.name() == "qq.group_info")
        .unwrap();
    assert!(group_info.available_in_chat(&official_ctx));
    let official_group = group_info.call(&official_ctx, json!({})).await.unwrap();
    assert_eq!(official_group.data["platform"], "qq_official");

    let onebot_status = status.call(&group_ctx("p_10001"), json!({})).await.unwrap();
    assert!(onebot_status.summary.contains("OneBot QQ"));
}
