use super::*;
use crate::context_builder::capture_reply_snapshot;
use axum::{extract::State, routing::post, Json, Router};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use tokio::sync::Barrier;

fn pixels(width: u32, height: u32, red: u8) -> Vec<u8> {
    let mut png = std::io::Cursor::new(Vec::new());
    let image = image::RgbImage::from_fn(width, height, |x, y| {
        image::Rgb([
            red,
            (x >= width * 2 / 5) as u8 * 255,
            (y >= height * 2 / 5) as u8 * 255,
        ])
    });
    image.write_to(&mut png, image::ImageFormat::Png).unwrap();
    png.into_inner()
}

#[test]
fn retains_screenshot_detail_before_resizing_and_verifies_the_whole_source() {
    let source = LlmGateway::encode_upload_pixels(pixels(1500, 400, 108)).unwrap();
    assert_eq!(image::load_from_memory(&source).unwrap().width(), 1500);
    let preview = LlmGateway::encode_image_pixels(source.clone()).unwrap();
    assert_eq!(image::load_from_memory(&preview).unwrap().width(), 1024);
    let hash = crate::meme::compute_md5(&preview);
    let png = detail_png(source.clone(), &hash, "bottom_right").unwrap();
    let crop = image::load_from_memory(&png).unwrap().to_rgb8();
    assert_eq!(crop.dimensions(), (900, 240));
    assert_eq!(crop.get_pixel(0, 0).0, [108, 255, 255]);
    assert!(detail_png(source.clone(), "changed", "left").is_err());
    assert!(detail_png(source, &hash, "invented").is_err());
}

#[derive(Clone)]
struct VisionServer {
    first_wave: Arc<Barrier>,
    calls: Arc<AtomicUsize>,
}

async fn completion(State(s): State<VisionServer>, Json(body): Json<Value>) -> Json<Value> {
    let parts = &body["messages"][1]["content"];
    let question: Value = serde_json::from_str(parts[0]["text"].as_str().unwrap()).unwrap();
    let slot = question["image_index"].as_i64().unwrap();
    let url = &parts[1]["image_url"];
    let bytes = STANDARD
        .decode(
            url["url"]
                .as_str()
                .unwrap()
                .strip_prefix("data:image/png;base64,")
                .unwrap(),
        )
        .unwrap();
    let image = image::load_from_memory(&bytes).unwrap().to_rgb8();
    assert_eq!(image.get_pixel(0, 0)[0], (slot + 10) as u8);
    let n = s.calls.fetch_add(1, Ordering::SeqCst);
    let tag = if url["detail"] == "auto" {
        assert_eq!(image.dimensions(), (100, 40));
        if n < 3 {
            tokio::time::timeout(Duration::from_secs(5), s.first_wave.wait())
                .await
                .unwrap();
        }
        format!("whole-{slot}")
    } else {
        assert_eq!(url["detail"], "high");
        assert_eq!(slot, 1);
        assert_eq!(question["region"], "bottom_right");
        assert_eq!(image.dimensions(), (60, 24));
        assert_eq!(image.get_pixel(0, 0).0, [11, 255, 255]);
        "detail-1".to_owned()
    };
    let code = if question["question"]
        .as_str()
        .is_some_and(|s| s.contains("抄出"))
    {
        "K28"
    } else {
        ""
    };
    let observation = json!({"summary":tag,"visible_text":code,"uncertainty":""});
    Json(json!({"choices":[{"message":{"content":observation.to_string()}}]}))
}

#[tokio::test]
async fn parallel_uploads_revisit_only_the_requested_slot_and_keep_the_original_after_failure() {
    let dir = std::env::temp_dir().join(format!("yt-detail-{}", rand::random::<u64>()));
    std::fs::create_dir_all(dir.join("chat-media")).unwrap();
    let db = dir.join("db.sqlite");
    let mut c = crate::db::connect(&db).await.unwrap();
    crate::db::migrate(&mut c).await.unwrap();
    let chat = "web-chat_private_s1";
    c.execute_batch("INSERT INTO persons(person_id,first_seen,last_seen) VALUES('user',1,1);
        INSERT INTO web_chat_sessions(chat_id,created_at,updated_at) VALUES('web-chat_private_s1',1,1);
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,has_image,external_msg_id) VALUES
            (1,'web-chat_private_s1','private','user','对比三张图',1001,1,123),
            (2,'web-chat_private_s1','private','user','核对第二张的右下角',1002,0,NULL);").await.unwrap();
    for i in 0..3i64 {
        let path = dir.join("chat-media").join(format!("{i:016x}.bin"));
        let png = pixels(100, 40, (10 + i) as u8);
        std::fs::write(&path, &png).unwrap();
        sqlx::query("INSERT INTO web_chat_media(chat_id,platform_message_id,path,mime,bytes,created_at,image_index)
                VALUES(?,123,?,'image/png',?,1001,?)")
            .bind(chat).bind(path.to_string_lossy().to_string()).bind(png.len() as i64).bind(i)
            .execute(&mut *c).await.unwrap();
        sqlx::query("INSERT INTO message_images(msg_id,image_index,url) VALUES(1,?,'')")
            .bind(i)
            .execute(&mut *c)
            .await
            .unwrap();
    }
    let calls = Arc::new(AtomicUsize::new(0));
    let mock = VisionServer {
        calls: calls.clone(),
        first_wave: Arc::new(Barrier::new(3)),
    };
    let app = Router::new()
        .route("/v1/chat/completions", post(completion))
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let providers = dir.join("providers.toml");
    std::fs::write(&providers,format!("[provider.test]\nbase_url=\"http://127.0.0.1:{port}/v1\"\napi_key_env=\"\"\n[roles]\nbot_chat={{provider=\"test\",model=\"mock\"}}\ndecision={{provider=\"test\",model=\"mock\",reasoning_effort=\"low\"}}\n")).unwrap();
    let gw = LlmGateway::load(&providers).unwrap();
    let first = MessageReceivedPayload {
        msg_id: 1,
        chat_id: chat.into(),
        chat_type: "private".into(),
        sender_pid: "user".into(),
        text: "对比三张图".into(),
        has_image: true,
        at_me: false,
        image_urls: vec![],
        reply_to: None,
        sender_bot: false,
        ts: 1001,
    };
    let snap = capture_reply_snapshot(&db, &first, 1, &Default::default())
        .await
        .unwrap();
    assert!(observe(&db, &gw, &first, &snap).await.unwrap());
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    let msg = MessageReceivedPayload {
        msg_id: 2,
        text: "核对第二张的右下角".into(),
        ts: 1002,
        has_image: false,
        ..first.clone()
    };
    let mut s = capture_reply_snapshot(&db, &msg, 2, &Default::default())
        .await
        .unwrap();
    for i in 0..3 {
        assert_eq!(
            s.visual_context[i]["observation"]["summary"],
            format!("whole-{i}")
        );
    }
    let q = Review {
        source_msg_id: 1,
        image_index: 1,
        request_quote: "第二张的右下角".into(),
        region: "bottom_right".into(),
    };
    assert!(q.valid(&msg, &s));
    for hint in [
        None,
        Some(Review {
            image_index: 0,
            region: "top".into(),
            ..q.clone()
        }),
    ] {
        let resolved = Review::resolve(&msg, &s, hint).unwrap();
        assert_eq!(resolved.image_index, 1);
        assert_eq!(resolved.region, "bottom_right");
    }
    for text in [
        "不用核对第二张的右下角",
        "复看第一张和第二张的右下角",
        "放大第二张的右下角和左上角",
        "放大第4张的右下角",
    ] {
        let mut different = msg.clone();
        different.text = text.into();
        let mut current = s.clone();
        current.anchor.text = text.into();
        assert!(Review::resolve(
            &different,
            &current,
            Some(Review {
                request_quote: text.into(),
                ..q.clone()
            })
        )
        .is_none());
    }
    let mut only_retry = s.anchor.clone();
    only_retry.msg_id = 3;
    only_retry.text = "再仔细看第二张的右下角".into();
    let mut source = s.anchor.clone();
    source.msg_id = 1;
    source.has_image = true;
    source.ts -= 1;
    let recent = [source, s.anchor.clone()];
    assert_eq!(
        crate::vision::related_source(&only_retry, &[], &recent),
        Some((1, "same_sender_followup"))
    );
    only_retry.text = "换个话题".into();
    assert!(crate::vision::related_source(&only_retry, &[], &recent).is_none());
    for bad in [
        Review {
            source_msg_id: 3,
            ..q.clone()
        },
        Review {
            image_index: 3,
            ..q.clone()
        },
        Review {
            request_quote: "改成第一张".into(),
            ..q.clone()
        },
        Review {
            region: "invalid".into(),
            ..q.clone()
        },
    ] {
        assert!(!bad.valid(&msg, &s));
    }
    let mut nearby = s.clone();
    nearby.visual_context[1]["reference_kind"] = json!("recent_context");
    assert!(!q.valid(&msg, &nearby));
    let wrong = MessageReceivedPayload {
        chat_id: "another".into(),
        ..msg.clone()
    };
    assert!(!q.valid(&wrong, &s));
    // Simulate stale bytes before the retry. No provider call or stale result is allowed.
    let file = dir.join("chat-media/0000000000000001.bin");
    let original = std::fs::read(&file).unwrap();
    std::fs::write(&file, pixels(100, 40, 77)).unwrap();
    assert_eq!(inspect(&db, &gw, &msg, &mut s, &q, false).await, Err("image_source"));
    assert_eq!(calls.load(Ordering::SeqCst), 3);
    assert_eq!(s.visual_context[1]["detail"]["status"], "unavailable");
    assert_eq!(s.visual_context[1]["detail"]["failure"], "image_source");
    assert_eq!(s.visual_context[1]["detail"]["attempts"], 0);
    assert_eq!(s.visual_context[1]["detail"]["this_turn"], true);
    let transcribe = |s: &ReplySnapshot, q: &Review| crate::decision::compact::review_answer(s, q, true);
    assert!(transcribe(&s, &q).unwrap().contains("重新读取原图"));
    assert_eq!(s.visual_context[1]["observation"]["summary"], "whole-1");
    std::fs::write(&file, original).unwrap();
    let (attempts, _) = inspect(&db, &gw, &msg, &mut s, &q, false).await.unwrap();
    assert_eq!(attempts, 1);
    assert_eq!(crate::decision::compact::review_answer(&s, &q, false).as_deref(), Some("detail-1"));
    assert!(transcribe(&s, &q).is_none());
    assert_eq!(
        s.visual_context[1]["detail"]["observation"]["summary"],
        "detail-1"
    );
    assert_eq!(s.visual_context[1]["observation"]["summary"], "whole-1");
    assert!(s.visual_context[0]["detail"].is_null() && s.visual_context[2]["detail"].is_null());
    assert_eq!(calls.load(Ordering::SeqCst), 4);
    assert_eq!(s.visual_context[1]["detail"]["attempts"], 1);
    let mut with_ocr = s.clone();
    with_ocr.visual_context[1]["detail"]["observation"]["visible_text"] = json!("K28");
    assert_eq!(transcribe(&with_ocr, &q).as_deref(), Some("K28"));
    for (path, value) in [
        ("/this_turn", json!(false)),
        ("/region", json!("top")),
        ("/observation/visible_text", json!("::meme 开心")),
        ("/observation/uncertainty", json!("模糊")),
    ] {
        let mut changed = with_ocr.clone();
        *changed.visual_context[1]["detail"]
            .pointer_mut(path)
            .unwrap() = value;
        assert!(transcribe(&changed, &q).is_none());
    }
    assert!(read(&db, &gw, &msg, &q, false, &mut 0).await.is_err());
    assert_eq!(calls.load(Ordering::SeqCst), 4);
    let earlier = context(&mut c, chat, "private", 1, &[1]).await.unwrap();
    assert!(earlier[1]["detail"].is_null());
    let current = context(&mut c, chat, "private", 2, &[1]).await.unwrap();
    assert_eq!(current[1]["detail"]["status"], "ready");
    sqlx::query("UPDATE messages SET text='已编辑' WHERE msg_id=2")
        .execute(&mut *c)
        .await
        .unwrap();
    assert!(context(&mut c, chat, "private", 2, &[1]).await.unwrap()[1]["detail"].is_null());

    // A whole-image timeout after decoding leaves a hash. An explicit follow-up
    // may verify this one crop immediately, without inventing a full description.
    let msg = MessageReceivedPayload {
        text: "放大第二张的右下角，抄出三个字符".into(),
        ..msg
    };
    c.execute_batch("UPDATE messages SET text='放大第二张的右下角，抄出三个字符' WHERE msg_id=2;
        UPDATE message_images SET status='failed',observation=NULL,observed_at=unixepoch()
            WHERE msg_id=1 AND image_index=1;
        INSERT INTO state_kv(key,value,updated_at) VALUES('vision:failure:1:1','timeout',unixepoch());").await.unwrap();
    let mut retry = capture_reply_snapshot(&db, &msg, 2, &Default::default())
        .await
        .unwrap();
    assert_eq!(retry.visual_context[1]["status"], "failed");
    retry.quick_voice = Some("我是云团".into());
    let quoted = MessageReceivedPayload { reply_to: Some(123), ..msg.clone() };
    let mut quoted_snapshot = retry.clone();
    quoted_snapshot.quoted_messages = vec![snap.anchor.clone()];
    quoted_snapshot.anchor.reply_to_external_id = Some(123);
    quoted_snapshot.addressing["quoted_message_id"] = json!(1);
    for slot in &mut quoted_snapshot.visual_context {
        slot["reference_kind"] = json!("quoted");
    }
    assert!(crate::decision::compact::eligible(&gw, &quoted, &quoted_snapshot));
    quoted_snapshot.quoted_messages[0].person_id = "other".into();
    assert!(!crate::decision::compact::eligible(&gw, &quoted, &quoted_snapshot));
    let outcome = crate::decision::decide(
        &db,
        &gw,
        &crate::event::EventBus::default(),
        &crate::state::MoodState::default(),
        &msg,
        None,
        &retry,
    )
    .await;
    assert_eq!(outcome.policy.compact, Some("review_text"));
    assert!(outcome.policy.review_requested && outcome.output.quick_reply.is_none());
    assert_eq!(calls.load(Ordering::SeqCst), 4);
    let selected = outcome.output.image_review.unwrap();
    assert_eq!(selected.image_index, 1);
    assert!(!observe(&db, &gw, &msg, &retry).await.unwrap());
    let (attempts, _) = inspect(&db, &gw, &msg, &mut retry, &selected, true).await.unwrap();
    assert_eq!(attempts, 1);
    assert_eq!(calls.load(Ordering::SeqCst), 5);
    assert_eq!(retry.visual_context[1]["detail"]["status"], "ready");
    assert_eq!(retry.visual_context[1]["detail"]["this_turn"], true);
    assert_eq!(transcribe(&retry, &selected).as_deref(), Some("K28"));
    let saved = context(&mut c, chat, "private", 2, &[1]).await.unwrap();
    assert_eq!(saved[1]["status"], "failed");
    assert!(saved[1]["observation"].is_null());
    assert_eq!(saved[1]["detail"]["observation"]["summary"], "detail-1");
    retry.visual_context[1]["can_review"] = json!(false);
    assert!(Review::explicit(&msg, &retry).is_none());
    server.abort();
}

#[tokio::test]
async fn a_verified_answer_leads_back_to_its_own_photo_even_outside_recent_context() {
    let db = std::env::temp_dir().join(format!("yt-photo-quote-{}.db", rand::random::<u64>()));
    let mut c = crate::db::connect(&db).await.unwrap();
    crate::db::migrate(&mut c).await.unwrap();
    c.execute_batch(r#"
        INSERT INTO persons(person_id,first_seen,last_seen) VALUES('user',1,1),('other',1,1),('self',1,1);
        INSERT INTO messages(msg_id,chat_id,chat_type,sender_pid,text,ts,has_image,external_msg_id,reply_anchor_id,reply_to) VALUES
            (1,'42','group','user','这是什么图',1001,1,101,NULL,NULL),
            (2,'42','group','self','有圆形',1002,0,102,1,NULL),
            (3,'42','group','other','这是什么图',1003,1,103,NULL,NULL),
            (4,'42','group','user','再看一下',1004,0,104,NULL,102);
        INSERT INTO message_images(msg_id,image_index,url,content_hash,status,observation) VALUES
            (1,0,'','hash1','ready','{"summary":"圆形","visible_text":"","uncertainty":""}'),
            (3,0,'','hash3','ready','{"summary":"方形","visible_text":"","uncertainty":""}');
    "#).await.unwrap();
    let mut m = MessageReceivedPayload {
        msg_id: 4, chat_id: "42".into(), chat_type: "group".into(), sender_pid: "user".into(),
        text: "再看一下".into(), ts: 1004, has_image: false, at_me: true, image_urls: vec![],
        reply_to: Some(102), sender_bot: false,
    };
    let cfg = crate::context_builder::ContextCfg { k_init: 1, ..Default::default() };
    let mut snapshot = capture_reply_snapshot(&db, &m, 4, &cfg).await.unwrap();
    assert_eq!(snapshot.quoted_messages[0].msg_id, 2);
    let q = Review::explicit(&m, &snapshot).unwrap();
    assert_eq!((q.source_msg_id,q.region.as_str()), (1,"full"));
    for text in ["别再看一下", "再看一下代码", "再看一下第二张图"] {
        m.text = text.into();
        snapshot.anchor.text = text.into();
        assert!(Review::explicit(&m, &snapshot).is_none(), "{text}");
    }
    m.text = "再看一下".into();
    c.execute_batch("UPDATE messages SET reply_anchor_id=3 WHERE msg_id=2").await.unwrap();
    let other = capture_reply_snapshot(&db, &m, 4, &cfg).await.unwrap();
    assert_eq!(other.quoted_messages.len(), 1);
    assert!(Review::explicit(&m, &other).is_none());
    m.reply_to = Some(999);
    let absent = capture_reply_snapshot(&db, &m, 4, &cfg).await.unwrap();
    assert!(Review::explicit(&m, &absent).is_none());
}

#[tokio::test]
async fn retry_uses_identical_pixels_and_never_retries_auth_or_limit_errors() {
    let png = pixels(90, 60, 14);
    for (status, body, expected) in [
        (0, "", 2), // stall the first whole-image call
        (503, "", 2),
        (408, "", 2),
        (200, "{", 2), // an incomplete whole-image object, without a length stop
        (200, "不是结构化观察", 2),
        (401, "", 1),
        (403, "", 1),
        (429, "", 1),
        (400, "", 1),
    ] {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(request): Json<Value>| {
                let n = counter.fetch_add(1, Ordering::SeqCst);
                async move {
                    let img = &request["messages"][1]["content"][1]["image_url"];
                    assert_eq!(img["detail"], if status == 0 || body == "{" { "auto" } else { "high" });
                    if body == "{" {
                        let system = request["messages"][0]["content"].as_str().unwrap();
                        assert!(system.contains("逐字核对") && system.contains("uncertainty"));
                    }
                    if status == 0 && n == 0 {
                        // Advance only after the client has reached the mock.
                        tokio::time::pause();
                        tokio::time::advance(Duration::from_secs(18)).await;
                        tokio::time::resume();
                        std::future::pending::<()>().await;
                    }
                    assert_eq!(
                        img["url"],
                        format!(
                            "data:image/png;base64,{}",
                            STANDARD.encode(pixels(90, 60, 14))
                        )
                    );
                    let content = if n == 0 {
                        body.to_owned()
                    } else {
                        json!({"summary":"蓝框","visible_text":"K28","uncertainty":""}).to_string()
                    };
                    let code = if n == 0 { status } else { 200 };
                    (
                        axum::http::StatusCode::from_u16(code).unwrap(),
                        Json(json!({"choices":[{"message":{"content":content}}]})),
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let path = std::env::temp_dir().join(format!("yt-retry-{}.toml", rand::random::<u64>()));
        std::fs::write(&path,format!("[provider.test]\nbase_url=\"http://127.0.0.1:{port}/v1\"\napi_key_env=\"\"\n[roles]\nbot_chat={{provider=\"test\",model=\"mock\"}}\n")).unwrap();
        let gw = LlmGateway::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        let q = Review {
            source_msg_id: 1,
            image_index: 1,
            region: "bottom_right".into(),
            request_quote: "右下角".into(),
        };
        let mut attempts = 0;
        let result = if status == 0 || body == "{" {
            inference::recognize(&gw, "{}", &png, inference::View::Whole, None, &mut attempts).await
        } else {
            recognize(&gw, &q, &png, false, None, &mut attempts).await
        };
        assert_eq!(calls.load(Ordering::SeqCst), expected, "status {status}");
        assert_eq!(usize::from(attempts), expected);
        if expected == 2 {
            assert_eq!(result.unwrap().visible_text, "K28");
        } else {
            assert_eq!(result.unwrap_err(), "image_provider");
        }
        server.abort();
    }
}

#[tokio::test]
async fn focused_read_sees_only_the_strip_then_can_restore_the_exact_region() {
    let requests = Arc::new(AtomicUsize::new(0));
    let counter = requests.clone();
    let app = Router::new().route(
        "/v1/chat/completions",
        post(move |Json(body): Json<Value>| {
            let n = counter.fetch_add(1, Ordering::SeqCst);
            async move {
                let parts = &body["messages"][1]["content"];
                let image = &parts[1]["image_url"];
                let original = n == 2;
                assert_eq!(body["tool_choice"], "none");
                assert_eq!(image["detail"], "high");
                let expected = if original {
                    pixels(420, 200, 14)
                } else {
                    pixels(84, 33, 19)
                };
                assert_eq!(
                    image["url"],
                    format!("data:image/png;base64,{}", STANDARD.encode(expected))
                );
                assert_eq!(
                    parts[0]["text"].as_str().unwrap().contains("原问题"),
                    original
                );
                assert_eq!(body.get("response_format").is_some(), original);
                let content = match n {
                    0 => "Y76".to_owned(),
                    1 => "Y7?".to_owned(),
                    2 => json!({"summary":"小标记","visible_text":"A9C","uncertainty":""})
                        .to_string(),
                    3 => "secret1".to_owned(),
                    _ => panic!("unexpected extra call"),
                };
                Json(json!({"choices":[{"message":{"content":content},"finish_reason":"stop"}]}))
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let path = std::env::temp_dir().join(format!("yt-line-{}.toml", rand::random::<u64>()));
    std::fs::write(&path,format!("[provider.test]\nbase_url=\"http://127.0.0.1:{port}/v1\"\napi_key_env=\"\"\n[roles]\nbot_chat={{provider=\"test\",model=\"mock\"}}\n")).unwrap();
    let gw = LlmGateway::load(&path).unwrap();
    std::fs::remove_file(path).unwrap();
    let crop = pixels(420, 200, 14);
    let strip = pixels(84, 33, 19);
    for (calls, expected) in [(1, Some("Y76")), (2, Some("A9C")), (1, None)] {
        let mut attempts = 0;
        let result = inference::recognize(
            &gw,
            "原问题",
            &crop,
            inference::View::Copy(Some(3)),
            Some(&strip),
            &mut attempts,
        )
        .await;
        assert_eq!(attempts, calls);
        assert_eq!(
            result.as_ref().ok().map(|o| o.visible_text.as_str()),
            expected
        );
    }
    assert_eq!(requests.load(Ordering::SeqCst), 4);
    server.abort();
}
