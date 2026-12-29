//! Anonymized QQ Official two-message reproduction. Both models and transport are local doubles.
use super::*;
use crate::state::MoodValue;

const CHAT: &str = "qq-official_group_123_room";
const RETORT: &str = "能不能请你闭嘴？";

fn conversation(input: &Value, system: &str) -> String {
    let anchor = &input["anchor"];
    if input["current_mood"].is_string() {
        if input["current_mood"] == "angry" {
            assert!(system.contains("机灵地怼回去") && system.contains("只反击当前作者这句话"));
            assert_eq!(input["person_profile"]["facts"], json!([]));
            for field in [
                "person_memory",
                "group_profile",
                "participants",
                "relationships",
                "topic_memories",
                "historical_messages",
            ] {
                assert_eq!(input[field], json!([]), "{field}");
            }
            return "::at\n嫌我话多，你倒挺会给我续话题。‖还想再吵？\n::meme 生气".into();
        }
        return "四。".into();
    }
    if input["trigger"] == "periodic" {
        if input["pending_messages"][0]["text"] == RETORT {
            return json!({"action":"ignore","mood":"angry","reason":"有人呵斥，未选回复对象"})
                .to_string();
        }
        return json!({"action":"ignore","reason":"普通群聊"}).to_string();
    }
    let id = &anchor["msg_id"];
    if anchor["text"] == "二加二是多少？" {
        return json!({"action":"reply","mention":false,"reply_len":"short","mood":"calm","reason":"回答新问题",
            "assessment":{"audience":"bot","intent":"question","continuity":"new_topic","confidence":"high",
                "benefit":"high","novelty":"new","evidence":"not_needed","evidence_msg_ids":[id]}}).to_string();
    }
    let mut ids = vec![id.clone()];
    if let Some(source) = input["dialogue"]["attention_request"]["source"]["msg_id"].as_i64() {
        ids.push(json!(source));
    }
    if let Some(previous) = input["dialogue"]["last_reply_to_sender"]["msg_id"].as_i64() {
        ids.push(json!(previous));
    }
    // Simulate distinct readings of identical words from the surrounding dialogue.
    let context = input["recent_messages"]
        .as_array()
        .and_then(|msgs| msgs.last())
        .and_then(|m| m["text"].as_str())
        .unwrap_or("");
    let (action, mode, mood, intent) = match context {
        "我们轮流互损，轮到你了" => ("reply", "retort", "happy", "banter"),
        "帮我翻译下一句台词" => ("reply", "answer", "calm", "request"),
        "现在需要安静，请不要接话" => ("ignore", "answer", "calm", "stop"),
        _ => ("reply", "retort", "angry", "other"),
    };
    json!({"action":action,"reply_mode":mode,"mood":mood,"mention":true,"reply_len":"long",
        "reason":"结合真实上下文选择回应","memory_write":if mode=="retort" {Some("不应该保存")} else {None},
        "history_query":"旧记录","assessment":{"audience":"bot","intent":intent,"continuity":"continuing",
        "confidence":"high","benefit":"medium","novelty":"new","evidence":"sufficient","evidence_msg_ids":ids}}).to_string()
}

async fn dispatch(deps: &PipelineDeps, m: &MessageReceivedPayload) {
    assert!(crate::window::claim(&deps.db_path, m.msg_id).await.unwrap());
    handle_claimed(deps, m, m.msg_id).await;
}

#[tokio::test]
async fn rebukes_need_real_addressing_and_cannot_set_group_policy() {
    let model = Model {
        conversation: Some(conversation),
        ..Default::default()
    };
    let deps = fixture(model.clone()).await;
    let rebuke = message_in(&deps, CHAT, false, "p_1", RETORT).await;
    assert!(!is_immediate(&deps, &rebuke).await);
    let mut db = crate::db::connect(&deps.db_path).await.unwrap();
    deps.mood.set(MoodValue::Happy);
    handle_periodic(
        &deps,
        crate::window::pending(&deps.db_path)
            .await
            .unwrap()
            .remove(0),
    )
    .await;
    assert_eq!(
        deps.mood.get(),
        MoodValue::Happy,
        "无目标 ignore 不改变全局心情"
    );
    let next = message_in(&deps, CHAT, false, "p_2", "新的公开话题").await;
    handle_periodic(
        &deps,
        crate::window::pending(&deps.db_path)
            .await
            .unwrap()
            .remove(0),
    )
    .await;
    {
        let inputs = model.inputs.lock().unwrap();
        assert_eq!(inputs.len(), 2);
        assert_eq!(inputs[0]["pending_messages"][0]["msg_id"], rebuke.msg_id);
        assert_eq!(inputs[1]["pending_messages"][0]["msg_id"], next.msg_id);
        assert!(
            inputs[1]["recent_messages"].to_string().contains("闭嘴"),
            "不按词删历史"
        );
    }
    let gw = deps.llm.read().unwrap().clone().unwrap();
    let direct = message_in(&deps, CHAT, true, "p_2", "你那脑子是装饰品吧？").await;
    let snapshot = crate::context_builder::capture_reply_snapshot(
        &deps.db_path,
        &direct,
        direct.msg_id,
        &Default::default(),
    )
    .await
    .unwrap();
    let result = decision::decide(
        &deps.db_path,
        &gw,
        &deps.bus,
        &deps.mood,
        &direct,
        None,
        &snapshot,
    )
    .await;
    assert_eq!(result.output.action, DecisionAction::Reply);
    assert_eq!(
        result.output.reply_mode,
        crate::engagement::ReplyMode::Retort
    );
    assert!(!result.output.mention);
    assert_eq!(result.output.mood, MoodValue::Angry);
    assert!(result.output.history_query.is_none() && result.output.memory_write.is_none());
    assert_eq!(deps.mood.get(), MoodValue::Happy);
    db.execute(
        "UPDATE messages SET mentions='[\"self\",\"p_1\"]' WHERE msg_id=?1",
        params![direct.msg_id],
    )
    .await
    .unwrap();
    let multiple = crate::context_builder::capture_reply_snapshot(
        &deps.db_path,
        &direct,
        direct.msg_id,
        &Default::default(),
    )
    .await
    .unwrap();
    let result = decision::decide(
        &deps.db_path,
        &gw,
        &deps.bus,
        &deps.mood,
        &direct,
        None,
        &multiple,
    )
    .await;
    assert_eq!(result.output.action, DecisionAction::Ignore);
    assert!(result.output.memory_write.is_none());
}

#[tokio::test]
async fn identical_words_do_not_override_a_contextual_choice() {
    use crate::engagement::ReplyMode;
    for (prior, action, mode, mood) in [
        (
            "我们轮流互损，轮到你了",
            DecisionAction::Reply,
            ReplyMode::Retort,
            MoodValue::Happy,
        ),
        (
            "帮我翻译下一句台词",
            DecisionAction::Reply,
            ReplyMode::Answer,
            MoodValue::Calm,
        ),
        (
            "现在需要安静，请不要接话",
            DecisionAction::Ignore,
            ReplyMode::Answer,
            MoodValue::Calm,
        ),
        (
            "跟你这种废物讲道理真费劲",
            DecisionAction::Reply,
            ReplyMode::Retort,
            MoodValue::Angry,
        ),
    ] {
        let model = Model {
            conversation: Some(conversation),
            compact: true,
            ..Default::default()
        };
        let deps = fixture(model.clone()).await;
        message_in(&deps, CHAT, false, "p_1", prior).await;
        let m = message_in(&deps, CHAT, true, "p_1", RETORT).await;
        let snapshot = crate::context_builder::capture_reply_snapshot(
            &deps.db_path,
            &m,
            m.msg_id,
            &Default::default(),
        )
        .await
        .unwrap();
        let gateway = deps.llm.read().unwrap().clone().unwrap();
        let out = decision::decide(
            &deps.db_path,
            &gateway,
            &deps.bus,
            &deps.mood,
            &m,
            None,
            &snapshot,
        )
        .await
        .output;
        assert_eq!(
            (out.action, out.reply_mode, out.mood),
            (action, mode, mood),
            "{prior}"
        );
        assert!(decision::compact::retort(&gateway, &m, &snapshot, &out, "")
            .await
            .is_none());
        assert_eq!(model.inputs.lock().unwrap().len(), 1, "不能省掉有用的上文");
    }
}

#[tokio::test]
async fn a_late_mention_does_not_revive_a_rebuke_or_borrow_a_quote() {
    let deps = fixture(Model {
        conversation: Some(conversation),
        ..Default::default()
    })
    .await;
    let old = message_in(&deps, CHAT, false, "p_1", "闭嘴").await;
    let mut db = crate::db::connect(&deps.db_path).await.unwrap();
    db.execute(
        "UPDATE messages SET ts=ts-90 WHERE msg_id=?1",
        params![old.msg_id],
    )
    .await
    .unwrap();
    let quote = message_in(&deps, CHAT, false, "p_2", RETORT).await;
    db.execute("INSERT INTO platform_quote_keys(msg_id,message_key,quote_preview) VALUES(?1,'quote','引用内容')",params![quote.msg_id]).await.unwrap();
    for person in ["p_1", "p_2"] {
        let attention = message_in(&deps, CHAT, true, person, " ").await;
        let snapshot = crate::context_builder::capture_reply_snapshot(
            &deps.db_path,
            &attention,
            attention.msg_id,
            &Default::default(),
        )
        .await
        .unwrap();
        if person == "p_2" {
            assert!(snapshot.dialogue["attention_request"].is_null());
        } else {
            let gw = deps.llm.read().unwrap().clone().unwrap();
            let decision = decision::decide(
                &deps.db_path,
                &gw,
                &deps.bus,
                &deps.mood,
                &attention,
                None,
                &snapshot,
            )
            .await;
            assert_eq!(decision.output.action, DecisionAction::Ignore);
        }
    }
}

fn capture_sends(
    deps: &mut PipelineDeps,
) -> (
    reply_engine::EngineHandle,
    Arc<Mutex<Vec<reply_engine::SendRequest>>>,
) {
    let sent = Arc::new(Mutex::new(Vec::new()));
    let captured = sent.clone();
    let send: reply_engine::SendFn = Arc::new(move |request| {
        captured.lock().unwrap().push(request);
        Box::pin(async { Ok(json!({"platform_message_id":"receipt"})) })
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
    (engine, sent)
}

#[tokio::test]
async fn stalled_retort_only_uses_the_anchor_and_sends_once() {
    fn respond(input: &Value, system: &str) -> String {
        if input["current_mood"] == "angry" && input.get("person_profile").is_none() {
            assert!(system.contains("机灵地怼回去") && system.contains("只反击当前作者这句话"));
            assert_eq!(input.as_object().unwrap().len(), 2);
            assert_eq!(input["anchor"].as_object().unwrap().len(), 2);
            assert_eq!(input["anchor"]["text"], "又是满嘴废话，你还挺得意？");
            return "你这点评，倒是把示范也带上了。".into();
        }
        conversation(input, system)
    }

    let model = Model {
        conversation: Some(respond),
        compact: true,
        slow_retort: true,
        ..Default::default()
    };
    let mut deps = fixture(model.clone()).await;
    let mut db = crate::db::connect(&deps.db_path).await.unwrap();
    db.execute_batch("INSERT INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1)")
        .await
        .unwrap();
    drop(db);
    let (engine, sent) = capture_sends(&mut deps);
    let m = message_in(&deps, CHAT, true, "p_1", "又是满嘴废话，你还挺得意？").await;
    tokio::time::timeout(Duration::from_secs(15), dispatch(&deps, &m))
        .await
        .unwrap();
    model.release.notify_one();
    assert!(engine.shutdown(Duration::from_secs(5)).await);
    let inputs = model.inputs.lock().unwrap();
    assert_eq!(inputs.len(), 3);
    assert_eq!(inputs[0]["anchor"]["msg_id"], m.msg_id);
    assert!(inputs[1]["person_profile"].is_object());
    assert_eq!(inputs[2]["anchor"]["msg_id"], m.msg_id);
    let sent = sent.lock().unwrap();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        sent[0].platform_reply.as_ref().unwrap().anchor_msg_id,
        m.msg_id
    );
    assert_eq!(
        sent[0].segments,
        json!([{"type":"text","data":{"text":"你这点评，倒是把示范也带上了。"}}])
    );
}

#[tokio::test]
async fn qq_rebuke_and_bare_mention_get_one_local_reaction_then_a_normal_answer() {
    let model = Model {
        conversation: Some(conversation),
        ..Default::default()
    };
    let mut deps = fixture(model.clone()).await;
    let tracer = crate::event::spawn_tracer(&deps.bus, deps.db_path.clone());
    let (engine, sent) = capture_sends(&mut deps);
    let mut events = deps.bus.subscribe();
    let mut db = crate::db::connect(&deps.db_path).await.unwrap();
    let original = message_in(&deps, CHAT, true, "p_1", "上一轮问题").await;
    crate::window::complete(&deps.db_path, &[original.msg_id])
        .await
        .unwrap();
    db.execute_batch("INSERT INTO persons(person_id,first_seen,last_seen) VALUES('self',1,1)")
        .await
        .unwrap();
    db.execute("INSERT INTO messages(chat_id,chat_type,sender_pid,text,ts,reply_anchor_id) VALUES(?1,'group','self','上一轮回答',unixepoch()-17,?2)",
        params![CHAT, original.msg_id]).await.unwrap();
    let mut rebuke = message_in(&deps, CHAT, false, "p_1", RETORT).await;
    rebuke.ts -= 2;
    db.execute(
        "UPDATE messages SET ts=?1 WHERE msg_id=?2",
        params![rebuke.ts, rebuke.msg_id],
    )
    .await
    .unwrap();
    assert!(is_immediate(&deps, &rebuke).await);
    let attention = message_in(&deps, CHAT, true, "p_1", " ").await;
    // The original is still being decided when the same author adds the @.
    assert!(crate::window::claim(&deps.db_path, rebuke.msg_id)
        .await
        .unwrap());
    dispatch(&deps, &attention).await;
    // Let the original finish late. Its social reply must yield to the newer @.
    handle_claimed(&deps, &rebuke, rebuke.msg_id).await;
    let decision = tokio::time::timeout(Duration::from_secs(5), async {
        let mut decision = None;
        loop {
            match events.recv().await.unwrap() {
                Event::DecisionMade(d) if d.anchor_msg_id == attention.msg_id => decision = Some(d),
                Event::BubbleSent(b) if b.ok => break decision.unwrap(),
                _ => {}
            }
        }
    })
    .await
    .unwrap();
    assert_eq!(decision.anchor_msg_id, attention.msg_id);
    assert_eq!(decision.policy.suggested_action, "reply");
    assert_eq!(decision.policy.evidence_valid, Some(true));
    assert_eq!(decision.action, "reply");
    assert_eq!(decision.mood, "angry");
    assert_eq!(decision.reply_mode, crate::engagement::ReplyMode::Retort);
    tokio::time::timeout(Duration::from_secs(4),async {
        while !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM events WHERE kind='DecisionMade' AND json_extract(payload,'$.anchor_msg_id')=?)").bind(attention.msg_id).fetch_one(&mut *db).await.unwrap() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await.unwrap();
    assert_eq!(deps.mood.get(), MoodValue::Calm);
    // A narrow prompt must not disable deduplication.
    let k = deps.ctx_cfg.read().unwrap().k_init;
    deps.ctx_cfg.write().unwrap().k_init = 1;
    let repeat = message_in(&deps, CHAT, true, "p_1", "这也叫水平？").await;
    dispatch(&deps, &repeat).await;
    deps.ctx_cfg.write().unwrap().k_init = k;
    let new_topic = message_in(&deps, CHAT, true, "p_2", "二加二是多少？").await;
    dispatch(&deps, &new_topic).await;
    assert!(engine.shutdown(Duration::from_secs(10)).await);
    let memories: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM long_memories")
        .fetch_one(&mut *db)
        .await
        .unwrap();
    assert_eq!(memories, 0);
    let inputs = model.inputs.lock().unwrap();
    assert_eq!(inputs.len(), 6, "原话让位，连续挑衅不再调用 Chat");
    assert_eq!(
        inputs[0]["dialogue"]["attention_request"]["source"]["text"],
        RETORT
    );
    assert_eq!(inputs[1]["current_mood"], "angry");
    assert_eq!(inputs[2]["anchor"]["msg_id"], rebuke.msg_id);
    assert_eq!(inputs[4]["mood"], "calm");
    assert_eq!(inputs[5]["current_mood"], "calm");
    assert_eq!(inputs[4]["anchor"]["person_id"], "p_2");
    tracer.abort();
    let sent = sent.lock().unwrap();
    assert_eq!(sent.len(), 2);
    assert_eq!(
        sent[0].platform_reply.as_ref().unwrap().anchor_msg_id,
        attention.msg_id
    );
    assert_eq!(
        sent[0].segments,
        json!([{"type":"text","data":{"text":"嫌我话多，你倒挺会给我续话题。"}}])
    );
    assert_eq!(
        sent[1].platform_reply.as_ref().unwrap().anchor_msg_id,
        new_topic.msg_id
    );
    assert_eq!(sent[1].segments[0]["data"]["text"], "四。");
}
