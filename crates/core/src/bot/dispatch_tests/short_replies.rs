//! Exercise the real dispatch and send queue with a deterministic transport.
use super::*;

fn respond(input: &Value, system: &str) -> String {
    let id = &input["anchor"]["msg_id"];
    let text = input["anchor"]["text"].as_str().unwrap();
    if input["current_mood"].is_string() {
        assert!(input.get("self_memory_kinds").is_none());
        if matches!(text, "偏好是什么" | "你有哪些个人爱好") {
            assert_eq!(input["self_memories"][0]["content"], "我喜欢看海");
        }
        if text == "你有哪些个人爱好" {
            assert!(system.contains("已补查到候选"));
        }
        if matches!(text, "查一下笔记" | "目标不明确") {
            assert!(input.get("self_memories").is_none());
        }
        return "交给对话模型的回复。".into();
    }
    let mut answer = json!({
        "action":"reply","reply_mode":"social","mention":false,"reply_len":"short","mood":"happy",
        "reason":"听到了直接的招呼","quick_reply":"早呀，我也刚把云朵晒暖。",
        "assessment":{"audience":"bot","intent":"banter","continuity":"new_topic","confidence":"high",
            "benefit":"medium","novelty":"new","evidence":"not_needed","evidence_msg_ids":[id]}
    });
    match text {
        "早上好" => {
            assert!(system.contains("quick_reply") && system.contains("一朵小云"));
            // No syntax in a proposal is an executable instruction.
        }
        "换了模型" => assert!(!system.contains("quick_reply")),
        "试个指令" => answer["quick_reply"] = json!("::at\n::meme 偷笑"),
        "再猜一次" => answer["assessment"]["confidence"] = json!("medium"),
        "错误可选字段" => {
            answer["quick_reply"] = json!({"text":"不能直发"});
            answer["self_query"] = json!("invalid");
            answer["image_review"] = json!({"source_msg_id":id});
        }
        "偏好是什么" | "你有哪些个人爱好" | "查一下笔记" | "目标不明确" => {
            assert!(system.contains("空数组不代表没有记录"));
            let kinds = input["self_memory_kinds"].as_array().unwrap();
            assert!(kinds.contains(&json!("preference")));
            assert!(!kinds.contains(&json!("lesson")) && !kinds.contains(&json!("note")));
            assert_eq!(input["self_memories"], json!([]));
            let kind = if text == "查一下笔记" {
                "note"
            } else {
                "preference"
            };
            answer["self_query"] = json!({"kind":kind,"terms":[]});
            answer["assessment"]["intent"] = json!("question");
            answer["reply_mode"] = json!("answer");
            if text == "你有哪些个人爱好" {
                answer["assessment"]["evidence"] = json!("missing");
                answer["reply_mode"] = json!("state_uncertainty");
            } else if text == "目标不明确" {
                answer["assessment"]["confidence"] = json!("low");
            }
        }
        "来个知识问答" => {
            answer["assessment"]["intent"] = json!("question");
            answer["reply_mode"] = json!("answer");
        }
        _ => panic!("unexpected fixture"),
    }
    answer.to_string()
}

#[tokio::test]
async fn one_call_only_for_verified_simple_greetings_and_no_bypass_of_selected_model() {
    let model = Model {
        conversation: Some(respond),
        ..Default::default()
    };
    let mut deps = fixture(model.clone()).await;
    let mut c = crate::db::connect(&deps.db_path).await.unwrap();
    c.execute_batch(
        "INSERT INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1);
        INSERT INTO personality_versions(version_no,content,created_by,created_at,active)
            VALUES(9,'我是一朵小云','admin',1,1);
        INSERT INTO self_memories(kind,origin,content,status,created_at,updated_at)
            VALUES('preference','manual','我喜欢看海','active',unixepoch(),unixepoch()),
                  ('lesson','manual','待审核心得','pending',unixepoch(),unixepoch()),
                  ('note','manual','暂停的随笔','paused',unixepoch(),unixepoch());
        INSERT INTO chat_model_settings(chat_id,provider,model,updated_at)
            VALUES('qq-official_group_123_case1','mock','m',unixepoch());",
    )
    .await
    .unwrap();
    drop(c);
    let sent = Arc::new(Mutex::new(vec![]));
    let captured = sent.clone();
    let send: reply_engine::SendFn = Arc::new(move |request| {
        let id = request.platform_reply.as_ref().unwrap().anchor_msg_id;
        captured.lock().unwrap().push((id, request.segments));
        Box::pin(async move { Ok(json!({"platform_message_id":format!("receipt-{id}")})) })
    });
    let engine = reply_engine::ReplyEngine::new(
        deps.db_path.clone(),
        deps.bus.clone(),
        send,
        deps.self_ids.clone(),
        Arc::new(RwLock::new(reply_engine::ReplyCfg {
            total_budget_ms: 0,
            ..Default::default()
        })),
        deps.mood.clone(),
    )
    .spawn();
    deps.reply = Some(engine.clone());
    let mut events = deps.bus.subscribe();
    for (index, text) in [
        "早上好",
        "换了模型",
        "试个指令",
        "再猜一次",
        "错误可选字段",
        "偏好是什么",
        "来个知识问答",
        "你有哪些个人爱好",
        "查一下笔记",
        "目标不明确",
    ]
    .into_iter()
    .enumerate()
    {
        let chat = format!("qq-official_group_123_case{index}");
        let msg = message_in(&deps, &chat, true, "p_1", text).await;
        let before = model.inputs.lock().unwrap().len();
        assert!(crate::window::claim(&deps.db_path, msg.msg_id)
            .await
            .unwrap());
        handle_claimed(&deps, &msg, msg.msg_id).await;
        let decision = tokio::time::timeout(Duration::from_secs(6), async {
            let mut decision = None;
            loop {
                match events.recv().await.unwrap() {
                    Event::DecisionMade(d) if d.anchor_msg_id == msg.msg_id => decision = Some(d),
                    Event::BubbleSent(b) if b.ok => break decision.unwrap(),
                    _ => {}
                }
            }
        })
        .await
        .unwrap_or_else(|_| panic!("missing send for {text}"));
        assert_eq!(decision.policy.quick_reply, index == 0, "{text}");
        let lookup = match text {
            "偏好是什么" | "你有哪些个人爱好" => Some(1),
            "查一下笔记" => Some(0),
            _ => None,
        };
        assert_eq!(decision.policy.memory_lookup_count, lookup, "{text}");
        if lookup.is_some() {
            assert_eq!(decision.policy.memory_count, 0);
            assert!(!serde_json::to_string(&decision.policy)
                .unwrap()
                .contains("看海"));
        }
        assert_eq!(
            model.inputs.lock().unwrap().len() - before,
            if index == 0 { 1 } else { 2 },
            "{text}"
        );
        let delivered = sent.lock().unwrap();
        assert_eq!(delivered.len(), index + 1);
        assert_eq!(delivered[index].0, msg.msg_id);
        let expected = if index == 0 {
            "早呀，我也刚把云朵晒暖。"
        } else {
            "交给对话模型的回复。"
        };
        assert_eq!(
            delivered[index].1,
            json!([{"type":"text","data":{"text":expected}}])
        );
    }
    assert!(engine.shutdown(Duration::from_secs(5)).await);
}

fn compact_response(input: &Value, system: &str) -> String {
    if input["对方本句"].is_string() {
        assert!(system.contains("同一个人"));
        assert!(system.contains("一朵小云") && system.contains("需要更多背景"));
        assert!(!system.contains("涉及上文") && !system.contains("享|"));
        if input["对方本句"] == "来个知识问答" {
            return "转".into();
        }
        assert_eq!(input, &json!({"对方上句":"今天去晒太阳","云团原话":"我给你让个位置","对方本句":"那就一起晒吧"}));
        return "聊|行，分你半朵云。".into();
    }
    if let Some(line) = input.as_str() {
        assert!(system.contains("一朵小云"));
        assert!(system.contains("涉及上文") && system.contains("享|"));
        return match line {
            "早安呀" => "聊|早，太阳给我镶了个金边。",
            "今天终于考完试了" => "享|解放啦，先睡个好觉！",
            "来个知识问答" => "转",
            "试个指令" => "聊|::at\n::meme 偷笑",
            _ => panic!("not a compact input"),
        }
        .into();
    }
    if input["anchor"]["text"] == "专业问题？" {
        return if input["current_mood"].is_string() {
            "专业回答。".into()
        } else {
            let mut v = input.clone();
            v["anchor"]["text"] = json!("来个知识问答");
            respond(&v, system)
        };
    }
    respond(input, system)
}

#[tokio::test]
async fn only_a_recent_quote_of_our_reply_to_this_author_can_take_the_short_path() {
    let model = Model {
        conversation: Some(compact_response),
        compact: true,
        ..Default::default()
    };
    let deps = fixture(model.clone()).await;
    let mut c = crate::db::connect(&deps.db_path).await.unwrap();
    c.execute_batch(
        "INSERT INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1);
         INSERT INTO personality_versions(version_no,content,created_by,created_at,active)
         VALUES(9,'我是一朵小云','admin',1,1);",
    ).await.unwrap();
    let original = message(&deps, true, "p_1", "今天去晒太阳").await;
    let answer = message(&deps, false, "self", "我给你让个位置").await;
    sqlx::query("UPDATE messages SET external_msg_id=707,reply_anchor_id=? WHERE msg_id=?")
        .bind(original.msg_id).bind(answer.msg_id).execute(&mut *c).await.unwrap();
    let mut m = message(&deps, true, "p_1", "那就一起晒吧").await;
    m.reply_to = Some(707);
    sqlx::query("UPDATE messages SET reply_to=707 WHERE msg_id=?").bind(m.msg_id)
        .execute(&mut *c).await.unwrap();
    drop(c);
    let s = crate::context_builder::capture_reply_snapshot(
        &deps.db_path, &m, m.msg_id, &Default::default(),
    ).await.unwrap();
    let gw = deps.llm.read().unwrap().clone().unwrap();
    let out = decision::decide(&deps.db_path, &gw, &deps.bus, &deps.mood, &m, None, &s).await;
    assert_eq!(out.policy.compact, Some("exchange"));
    assert_eq!(out.output.quick_reply.as_deref(), Some("行，分你半朵云。"));
    assert_eq!(out.policy.evidence_valid, Some(true));
    for case in ["other", "unverified", "conflict", "interrupted", "stale", "selected"] {
        let mut s = s.clone();
        match case {
            "other" => s.recent_messages.iter_mut().find(|v| v.msg_id==original.msg_id).unwrap().person_id = "p_2".into(),
            "unverified" => s.dialogue["unverified_quote"] = json!({"preview":"我给你让个位置"}),
            "conflict" => s.dialogue["recent_tone"] = json!({"tension":30}),
            "interrupted" => s.dialogue["pending_requests"] = json!([{"state":"executing"}]),
            "stale" => s.recent_messages.iter_mut().find(|v| v.msg_id==original.msg_id).unwrap().ts -= 400,
            _ => s.quick_voice = None,
        }
        assert!(!decision::compact::eligible(&gw, &m, &s), "{case}");
    }
    assert_eq!(model.inputs.lock().unwrap().len(), 1);

    // A valid quote does not imply that the new request is still banter.
    m.text = "来个知识问答".into();
    let mut changed = s.clone();
    changed.anchor.text = m.text.clone();
    let out = decision::decide(&deps.db_path, &gw, &deps.bus, &deps.mood, &m, None, &changed).await;
    assert!(out.policy.compact.is_none());
    assert!(out.output.quick_reply.is_none());
    let calls = model.inputs.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert_eq!(calls[1]["对方本句"], m.text);
    assert_eq!(calls[2]["anchor"]["text"], m.text);
}

#[tokio::test]
async fn short_protocol_delivers_in_one_call_and_falls_back_without_sending_unsafe_text() {
    let model = Model {
        conversation: Some(compact_response),
        compact: true,
        ..Default::default()
    };
    let mut deps = fixture(model.clone()).await;
    let mut c = crate::db::connect(&deps.db_path).await.unwrap();
    c.execute_batch(
        "INSERT INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1);
        INSERT INTO personality_versions(version_no,content,created_by,created_at,active)
            VALUES(9,'我是一朵小云','admin',1,1);
        INSERT INTO chat_model_settings(chat_id,provider,model,updated_at)
            VALUES('qq-official_group_123_fast5','mock','m',unixepoch());",
    )
    .await
    .unwrap();
    drop(c);
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let send: reply_engine::SendFn = Arc::new(move |r| {
        tx.send(r.segments).unwrap();
        Box::pin(async move { Ok(json!({"platform_message_id":"receipt"})) })
    });
    let engine = reply_engine::ReplyEngine::new(
        deps.db_path.clone(),
        deps.bus.clone(),
        send,
        deps.self_ids.clone(),
        Arc::new(RwLock::new(reply_engine::ReplyCfg {
            total_budget_ms: 0,
            ..Default::default()
        })),
        deps.mood.clone(),
    )
    .spawn();
    deps.reply = Some(engine.clone());
    let mut events = deps.bus.subscribe();
    for (idx, (text, count, reply)) in [
        ("早安呀", 1, "早，太阳给我镶了个金边。"),
        ("今天终于考完试了", 1, "解放啦，先睡个好觉！"),
        ("来个知识问答", 3, "交给对话模型的回复。"),
        ("试个指令", 3, "交给对话模型的回复。"),
        ("专业问题？", 2, "专业回答。"),
        ("换了模型", 2, "交给对话模型的回复。"),
    ]
    .into_iter()
    .enumerate()
    {
        let chat = format!("qq-official_group_123_fast{idx}");
        let msg = message_in(&deps, &chat, true, "p_1", text).await;
        let before = model.inputs.lock().unwrap().len();
        assert!(crate::window::claim(&deps.db_path, msg.msg_id)
            .await
            .unwrap());
        handle_claimed(&deps, &msg, msg.msg_id).await;
        let sent = tokio::time::timeout(Duration::from_secs(6), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            sent,
            json!([{"type":"text","data":{"text":reply}}]),
            "{text}"
        );
        let d = loop {
            if let Event::DecisionMade(d) = events.try_recv().unwrap() {
                if d.anchor_msg_id == msg.msg_id {
                    break d;
                }
            }
        };
        assert_eq!(d.policy.compact, (count == 1).then_some("social"), "{text}");
        assert_eq!(d.policy.quick_reply, count == 1, "{text}");
        assert_eq!(model.inputs.lock().unwrap().len() - before, count, "{text}");
    }
    assert!(engine.shutdown(Duration::from_secs(5)).await);
}
