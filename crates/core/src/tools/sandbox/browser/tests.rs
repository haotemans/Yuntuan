use super::*;
use crate::{
    agent::{self, runtime},
    db,
    event::EventBus,
    tools::{executor, Registry, ToolCall, ToolProtocol},
};

/// Only linked into the Rust unit test binary, before DNS resolution.
pub(super) fn fixture(req: &network::Request, url: &reqwest::Url) -> Result<(Value, usize)> {
    let content = match (req.method.as_str(), url.path()) {
        ("GET", "/") => {
            r#"<!doctype html><meta charset="utf-8"><title>Offline fixture</title>
          <a href="/report.csv">Report</a><a href="/login">Sign in</a>
          <input type="file" aria-label="Choose" onchange="document.title=this.files[0].name">
          <img src="http://127.0.0.1/denied">
          <div style="margin-top:1000px">End</div>"#
        }
        ("GET", "/login") => {
            r#"<!doctype html><title>Private</title>
            <input type="password" placeholder="Password"><button onclick="fetch('/accept',{method:'POST',body:'approved'}).then(()=>document.title='Confirmed').catch(()=>document.title='Denied')">Submit</button>"#
        }
        ("GET", "/report.csv") => "column\nrow\n",
        ("GET", "/qr") => "<!doctype html><p>请扫码登录</p>",
        ("POST", "/accept") => "ok",
        _ => bail!("unexpected fixture"),
    };
    Ok((
        json!({"seq":req.seq,"status":200,"headers":{"content-type":"text/html;charset=utf-8"},
        "body":STANDARD.encode(content)}),
        content.len(),
    ))
}

fn command(args: Value) -> Command {
    serde_json::from_value(args).unwrap()
}

#[test]
fn model_never_sends_admin_fields_or_identity_urls() {
    for args in [
        json!({"op":"fill","text":"example"}),
        json!({"op":"open","url":"https://example.org/?token=test"}),
        json!({"op":"click","reference":1,"allow_post":true}),
        json!({"op":"claim"}),
        json!({"op":"open","url":"https://example.org","headers":{}}),
        json!({"op":"upload","artifact_id":"wrong"}),
    ] {
        assert!(!valid_model_request(&args));
    }
    assert!(valid_model_request(
        &json!({"op":"open","url":"https://example.org/"})
    ));
    assert!(valid_model_request(
        &json!({"op":"handoff","reason":"upload"})
    ));
}

#[tokio::test]
async fn projection_hides_login_controls_and_page_private_fields() {
    let grant = Grant {
        id: "a".into(),
        revision: 1,
        phase: "executing".into(),
        ctx: ToolCtx {
            task_id: Some("a".into()),
            chat_type: "private".into(),
            chat_id: "a".into(),
            sender_pid: "u".into(),
            locale: None,
        },
        from_agent: true,
        human_wait: false,
    };
    let mut page = json!({"preview":"sensitive","text":"Bearer sensitive","title":"test","cookies":"sensitive",
        "controls":[{"kind":"field","label":"sensitive"}],"needsInput":true});
    let result = project(
        Path::new(""),
        &grant,
        "observe",
        "https://fixture.example".into(),
        page.clone(),
    )
    .await
    .unwrap();
    assert_eq!(result, json!({"requires_input":true,"reason":"login"}));
    page["needsInput"] = json!(false);
    page["controls"] = json!([]);
    let result = project(
        Path::new(""),
        &grant,
        "observe",
        "https://fixture.example".into(),
        page,
    )
    .await
    .unwrap();
    assert!(!result.to_string().contains("sensitive"));
}

async fn step(browser: &Browser, g: &Grant, prior: &Value, args: Value) -> Value {
    let result = browser
        .admin(g, b"admin-one", prior["ticket"].as_str(), command(args))
        .await
        .unwrap();
    assert!(
        result["error"].is_null(),
        "worker failed: {}",
        result["error"]
    );
    result
}

#[tokio::test]
#[ignore = "CI builds the protocol-pinned Chromium image"]
async fn isolated_chromium() {
    let root = std::env::temp_dir().join(format!("browser-{:032x}", rand::random::<u128>()));
    std::fs::create_dir(&root).unwrap();
    let path = root.join("test.db");
    let mut c = db::connect(&path).await.unwrap();
    db::migrate(&mut c).await.unwrap();
    let b = Browser::new(
        &path,
        &SandboxConfig {
            enabled: true,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let id = workbench::create(&path, "Browser").await.unwrap();
    let g = Grant::load(&path, &id, 1, None).await.unwrap();
    let first = step(&b, &g, &Value::Null, json!({"op":"claim"})).await;
    let page = step(
        &b,
        &g,
        &first,
        json!({"op":"open","url":"https://fixture.example/"}),
    )
    .await;
    assert_eq!(page["title"], "Offline fixture");
    assert!(page["blocked"].as_u64().unwrap() > 0);
    assert!(page["preview"].as_str().unwrap().starts_with("/9j/"));
    assert_eq!(page["controls"][2]["kind"], "file");
    let observe = || command(json!({"op":"observe"}));
    assert!(b
        .admin(&g, b"admin-one", first["ticket"].as_str(), observe())
        .await
        .is_err());
    assert!(b
        .admin(&g, b"admin-two", page["ticket"].as_str(), observe())
        .await
        .is_err());
    let other = workbench::create(&path, "Other").await.unwrap();
    let other = Grant::load(&path, &other, 1, None).await.unwrap();
    assert!(b
        .admin(&other, b"admin-one", page["ticket"].as_str(), observe())
        .await
        .is_err());
    let file = step(&b, &g, &page, json!({"op":"download","reference":1})).await;
    let artifact = file["artifact"]["artifact_id"].as_str().unwrap();
    assert!(artifacts::download(&path, &other.id, artifact)
        .await
        .is_err());
    assert_eq!(
        artifacts::download(&path, &id, artifact).await.unwrap().1,
        b"column\nrow\n"
    );
    let upload = step(
        &b,
        &g,
        &file,
        json!({"op":"upload","reference":3,"artifact_id":artifact}),
    )
    .await;
    assert_eq!(upload["title"], "report.csv");
    let shot = step(&b, &g, &upload, json!({"op":"screenshot"})).await;
    assert_eq!(shot["artifact"]["media_type"], "image/jpeg");
    let scrolled = step(&b, &g, &shot, json!({"op":"scroll","direction":"down"})).await;
    assert!(scrolled["controls"].as_array().unwrap().is_empty());
    let qr = step(
        &b,
        &g,
        &scrolled,
        json!({"op":"open","url":"https://fixture.example/qr"}),
    )
    .await;
    assert_eq!(qr["login"], true);
    let denied = b
        .admin(
            &g,
            b"admin-one",
            qr["ticket"].as_str(),
            command(json!({"op":"screenshot"})),
        )
        .await
        .unwrap();
    assert!(denied["error"].is_string() && denied["artifact"].is_null());
    step(&b, &g, &denied, json!({"op":"close"})).await;

    let task = agent::create_task(&path, &EventBus::default(), "111", "alice", "Check")
        .await
        .unwrap();
    sqlx::query("UPDATE task_runtime SET phase='executing' WHERE task_id=?")
        .bind(&task)
        .execute(&mut *c)
        .await
        .unwrap();
    let ctx = Grant::load(&path, &task, 1, None).await.unwrap().ctx;
    let observed = b
        .call_for_task(
            &ctx,
            1,
            json!({"op":"open","url":"https://fixture.example/"}),
        )
        .await
        .unwrap();
    let link = observed.data["controls"][0]["reference"].as_u64().unwrap();
    let second = b
        .call_for_task(&ctx, 1, json!({"op":"observe"}))
        .await
        .unwrap();
    assert_ne!(second.data["controls"][0]["reference"], link);
    assert!(b
        .call_for_task(&ctx, 1, json!({"op":"click","reference":link}))
        .await
        .is_err());
    let doc = b
        .call_for_task(
            &ctx,
            1,
            json!({"op":"download","reference":second.data["controls"][0]["reference"]}),
        )
        .await
        .unwrap();
    assert_eq!(doc.data["artifact"]["original_name"], "report.csv");
    assert!(doc.data.get("preview").is_none());
    let mut checkpoint = runtime::load(&path, &task).await.unwrap().unwrap();
    let registry = Registry::new();
    registry.register_arc(b.clone());
    let execution = executor::execute(
        &path,
        &registry,
        &ctx,
        &checkpoint,
        ToolCall {
            call_id: "open_login".into(),
            name: NAME.into(),
            arguments: json!({"op":"open","url":"https://fixture.example/login"}),
        },
        ToolProtocol::Json,
    )
    .await
    .unwrap();
    checkpoint.history.push(execution.history_record());
    assert!(!json!(checkpoint.history).to_string().contains("Private"));
    executor::commit(&path, &task, &checkpoint, &execution)
        .await
        .unwrap();
    let wait = Grant::load(&path, &task, 1, None).await.unwrap();
    assert!(wait.human_wait);
    assert_eq!(wait.phase, "waiting_input");
    assert!(
        runtime::control(&path, &task, "alice", "111", &ctx.chat_type, "resume", "")
            .await
            .is_err()
    );
    let login = step(&b, &wait, &Value::Null, json!({"op":"claim"})).await;
    assert_eq!(login["login"], true);
    let refused = b
        .admin(
            &wait,
            b"admin-one",
            login["ticket"].as_str(),
            command(json!({"op":"screenshot"})),
        )
        .await
        .unwrap();
    assert!(refused["error"].is_string() && refused["artifact"].is_null());
    let input = step(
        &b,
        &wait,
        &refused,
        json!({"op":"fill","reference":1,"text":"fixture-human-only"}),
    )
    .await;
    let denied = step(&b, &wait, &input, json!({"op":"click","reference":2})).await;
    assert_eq!(denied["title"], "Denied");
    let accepted = step(
        &b,
        &wait,
        &denied,
        json!({"op":"click","reference":2,"allow_post":true}),
    )
    .await;
    assert_eq!(accepted["title"], "Confirmed");
    step(&b, &wait, &accepted, json!({"op":"complete"})).await;
    let resumed = Grant::load(&path, &task, 1, None).await.unwrap();
    assert_eq!(resumed.phase, "queued");
    assert!(!resumed.human_wait);
    assert!(workbench::resolve_wait(&path, &wait, true).await.is_err());
    let resumed = runtime::load(&path, &task).await.unwrap().unwrap();
    assert!(!json!(resumed.history)
        .to_string()
        .contains("fixture-human-only"));
    let db = c.database();
    drop(c);
    db.close().await;
    std::fs::remove_dir_all(root).unwrap();
}
