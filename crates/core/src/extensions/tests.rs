use super::*;
#[derive(Default)]
struct Host {
    data: tokio::sync::Mutex<Option<Value>>,
}
#[async_trait]
impl HostServices for Host {
    fn account_owner_qq(&self) -> Option<u64> {
        Some(42)
    }
    async fn chat(&self, _: &ToolCtx, _: &str, _: &str) -> Result<String> {
        unreachable!()
    }
    async fn read_data(&self, _: &str) -> Result<Option<Value>> {
        Ok(self.data.lock().await.clone())
    }
    async fn write_data(&self, _: &str, v: Value) -> Result<()> {
        *self.data.lock().await = Some(v);
        Ok(())
    }
    fn log(&self, _: &str) {}
}
fn ctx(sender: &str, chat: &str) -> ToolCtx {
    ToolCtx {
        task_id: Some("test".into()),
        chat_id: chat.into(),
        chat_type: "private".into(),
        sender_pid: sender.into(),
        locale: None,
    }
}
async fn service() -> (Arc<Extensions>, Arc<Host>) {
    let service = Extensions::new(
        Default::default(),
        PathBuf::from("missing"),
        Registry::new(),
        SkillRegistry::new(),
    );
    let host = Arc::new(Host::default());
    service
        .plugin()
        .start(PluginContext { host: host.clone() }, json!({}))
        .await
        .unwrap();
    (service, host)
}
#[tokio::test]
async fn real_owner_only_and_no_scheduled_or_group_escalation() {
    let (s, _) = service().await;
    let tool = ExtensionTool(s.clone(), true);
    assert!(tool.available_in_chat(&ctx("p_42", "42")));
    yuantuan_plugin_api::platform::register("web-chat_", "web_chat");
    assert!(tool.available_in_chat(&ctx("web-chat_user_admin", "web-chat_private_test")));
    assert!(!tool.available_in_chat(&ctx("web-chat_user_admin", "42")));
    assert!(!tool.available_in_chat(&ctx("web-chat_user_other", "web-chat_private_test")));
    for mut c in [
        ctx("p_43", "42"),
        ctx("p_42", "scheduled"),
        ctx(
            "qq-official_user_app_openid",
            "qq-official_private_app_openid",
        ),
    ] {
        assert!(!tool.available_in_chat(&c));
        assert!(tool
            .call(&c, json!({"operation":"disable","id":"test"}))
            .await
            .is_err());
        c.sender_pid = "p_42".into();
        c.chat_type = "group".into();
        assert!(!tool.available_in_chat(&c));
    }
    assert!(s.web_action(json!({"operation":"install","id":"test","kind":"skill","source":{"content_base64":"dGVzdA==","filename":"SKILL.md"}})).await.unwrap_err().to_string().contains("沙箱"));
    assert_eq!(s.inventory()["extensions"], json!({}));
    assert_eq!(s.inventory()["history"][0]["status"], "failed");
}
#[tokio::test]
async fn persistent_toggle_rollback_and_stop_dont_discard_assets() {
    let (s, host) = service().await;
    let version = |rev: &str| Version {
        revision: rev.into(),
        kind: "skill".into(),
        description: "test".into(),
        entrypoint: "SKILL.md".into(),
        source: "upload".into(),
        sha256: "test".into(),
        installed_at: 1,
    };
    s.store.write().unwrap().entries.insert(
        "test".into(),
        Entry {
            enabled: true,
            current: version("new"),
            previous: Some(version("old")),
        },
    );
    s.web_action(json!({"operation":"disable","id":"test"}))
        .await
        .unwrap();
    s.web_action(json!({"operation":"rollback","id":"test"}))
        .await
        .unwrap();
    assert_eq!(
        s.inventory()["extensions"]["test"]["current"]["revision"],
        "old"
    );
    let fresh = Extensions::new(
        Default::default(),
        PathBuf::new(),
        Registry::new(),
        SkillRegistry::new(),
    );
    fresh
        .plugin()
        .start(PluginContext { host }, json!({}))
        .await
        .unwrap();
    assert_eq!(fresh.inventory()["extensions"]["test"]["enabled"], false);
    assert_eq!(
        fresh.inventory()["extensions"]["test"]["previous"]["revision"],
        "new"
    );
    fresh.plugin().stop().await.unwrap();
    assert!(fresh
        .web_action(json!({"operation":"enable","id":"test"}))
        .await
        .is_err());
}
#[tokio::test]
async fn uploaded_source_is_bounded_hashed_and_local_paths_cannot_escape() {
    let source = |value| serde_json::from_value::<source::Source>(value).unwrap();
    assert!(source::resolve(
        source(json!({"content_base64":"dGVzdA==","filename":"SKILL.md","sha256":"wrong"})),
        &PathBuf::new()
    )
    .await
    .is_err());
    assert!(
        source::resolve(source(json!({"local":"../config.toml"})), &PathBuf::new())
            .await
            .is_err()
    );
    assert!(source::resolve(
        source(json!({"url":"https://example.org/file","local":"x"})),
        &PathBuf::new()
    )
    .await
    .is_err());
    assert_eq!(
        source::resolve(
            source(json!({"content_base64":"dGVzdA==","filename":"SKILL.md"})),
            &PathBuf::new()
        )
        .await
        .unwrap()
        .0,
        b"test"
    );
    assert!(relative("../../config.toml").is_err());
    assert!(!identifier("../other"));
}
