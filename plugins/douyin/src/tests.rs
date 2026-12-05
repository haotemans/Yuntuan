use super::*;
use std::{path::PathBuf, sync::Mutex};
struct Host {
    checked: Mutex<Vec<String>>,
}
#[async_trait]
impl HostServices for Host {
    fn is_account_owner(&self, ctx: &ToolCtx) -> bool {
        ctx.sender_pid == "official-confirmed-owner"
    }
    async fn chat(&self, _: &ToolCtx, _: &str, _: &str) -> Result<String> {
        Ok(json!({"name":"douyin.videos","arguments":{"count":3}}).to_string())
    }
    async fn authorize_tool_for_skill(&self, _: &ToolCtx, name: &str, _: &Value) -> Result<()> {
        self.checked.lock().unwrap().push(name.into());
        anyhow::bail!("fixture disabled tool")
    }
    async fn read_data(&self, _: &str) -> Result<Option<Value>> {
        Ok(None)
    }
    async fn write_data(&self, _: &str, _: Value) -> Result<()> {
        Ok(())
    }
    fn log(&self, _: &str) {}
}
fn ctx(sender: &str) -> ToolCtx {
    ToolCtx {
        task_id: None,
        chat_id: "official-room".into(),
        chat_type: "private".into(),
        sender_pid: sender.into(),
        locale: None,
    }
}
fn runtime(cli: &str) -> auth::Runtime {
    let root = std::env::temp_dir();
    auth::Runtime {
        cli: cli.into(),
        auth_dir: root.clone(),
        config_dir: root,
    }
}
#[test]
fn bounded_arguments_keep_ids_exact_and_do_not_accept_cli_flags() {
    assert_eq!(
        Op::Text
            .args(&json!({"video_id":"9223372036854775807"}))
            .unwrap()
            .last()
            .unwrap(),
        "9223372036854775807"
    );
    for value in [
        json!({"video_id":123}),
        json!({"video_id":"--debug-unsafe"}),
        json!({"video_id":"0"}),
        json!({"video_id":"9223372036854775808"}),
    ] {
        assert!(Op::Text.args(&value).is_err());
    }
    for value in [
        json!({"count":31}),
        json!({"count":0}),
        json!({"extra":"--debug"}),
        json!({"max_time":2,"min_time":3}),
        json!({"min_time":-1}),
        json!({"max_time":9223372036854775808_u64}),
    ] {
        assert!(Op::Favorites.args(&value).is_err());
    }
    assert_eq!(
        Op::Videos
            .args(&json!({"min_time":1700000000000_i64}))
            .unwrap(),
        [
            "video",
            "list",
            "--count",
            "10",
            "--min-time",
            "1700000000000"
        ]
    );
    assert!(Op::Account.args(&json!({"command":"auth logout"})).is_err());
}
#[test]
fn remote_business_errors_and_private_fields_do_not_become_successful_results() {
    let error = process::parse(
        br#"{"ok":false,"error":{"code":"AUTH_DEVICE_UNAVAILABLE","message":"private"}}"#,
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("AUTH_DEVICE_UNAVAILABLE"));
    assert!(!error.contains("private"));
    for bytes in [
        br#"{"ok":false,"error":{"access_token":"private"}}"#.as_slice(),
        br#"{"ok":true,"data":{"error_code":1,"access_token":"private"}}"#,
        br#"{"ok":true,"data":{"data":{"err_no":403}}}"#,
        b"not json",
    ] {
        let error = process::parse(bytes).unwrap_err().to_string();
        assert!(!error.contains("private"));
    }
    let mut data=process::parse(br#"{"ok":true,"data":{"error_code":0,"items":[{"id":"123","access_token":"private","title":"keep"}],"headers":{"authorization":"private"}}}"#).unwrap();
    process::redact(&mut data);
    assert!(!data.to_string().contains("private"));
    assert_eq!(data["items"][0]["title"], "keep");
    let view = auth::account_view(
        &json!({"logged_in":false,"access_token":"private","open_id":"private","qr_image_path":"private"}),
    );
    assert_eq!(view, json!({"logged_in":false}));
}
#[tokio::test]
async fn owner_and_shared_tool_switch_are_checked_before_any_process_starts() {
    let host = Arc::new(Host {
        checked: Mutex::new(vec![]),
    });
    let c = Arc::new(Connector {
        host: host.clone(),
        runtime: runtime("nonexistent-executable"),
    });
    assert!(c.allowed(&ctx("official-confirmed-owner")));
    assert!(!c.allowed(&ctx("unbound-openid")));
    let error = c
        .call(&ctx("unbound-openid"), Op::Account, json!({}))
        .await
        .unwrap_err();
    assert!(error.to_string().contains("管理员"));
    let skill = DouyinSkill(c);
    assert!(skill
        .invoke(
            &ctx("official-confirmed-owner"),
            json!({"user_text":"查看作品"})
        )
        .await
        .unwrap_err()
        .to_string()
        .contains("disabled tool"));
    assert_eq!(*host.checked.lock().unwrap(), vec!["douyin.videos"]);
}
#[tokio::test]
async fn subprocess_is_bounded_and_does_not_forward_stderr() {
    let r = runtime("node");
    let output=process::capture(&r,&["-e".into(),"console.log(JSON.stringify({ok:true,data:{auth:process.env.DOUYIN_OPEN_CLI_AUTH_DIR,stdin:process.stdin.isTTY===true}}))".into()]).await.unwrap();
    let v = process::parse(&output).unwrap();
    assert_eq!(
        PathBuf::from(v["auth"].as_str().unwrap()),
        std::env::temp_dir()
    );
    assert_eq!(v["stdin"], false);
    let error = process::capture(
        &r,
        &[
            "-e".into(),
            "console.error('private-token');process.exit(1)".into(),
        ],
    )
    .await
    .unwrap_err()
    .to_string();
    assert!(!error.contains("private-token"));
    assert!(process::capture(
        &r,
        &[
            "-e".into(),
            "process.stdout.write('a'.repeat(256001))".into()
        ]
    )
    .await
    .unwrap_err()
    .to_string()
    .contains("上限"));
}
