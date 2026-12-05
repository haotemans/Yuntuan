use super::*;
use axum::{routing::post, Json, Router};

#[tokio::test]
async fn session_selection_changes_real_request_without_affecting_other_chats_and_measures_usage() {
    let root=std::env::temp_dir().join(format!("yt-chat-model-{}",rand::random::<u64>()));
    std::fs::create_dir_all(&root).unwrap();
    let path=root.join("db.sqlite");
    let mut c=db::connect(&path).await.unwrap();db::migrate(&mut c).await.unwrap();
    let seen=Arc::new(Mutex::new(Vec::new()));let requests=seen.clone();
    let server=Router::new().route("/chat/completions",post(move |Json(body):Json<Value>| {
        let requests=requests.clone();async move {
            requests.lock().unwrap().push(body.clone());
            tokio::time::sleep(Duration::from_millis(120)).await;
            let mut response=json!({"choices":[{"message":{"content":"ok"}}]});
            if body["model"]!="no-usage" { response["usage"]=json!({"prompt_tokens":120,"completion_tokens":24,"total_tokens":144}); }
            Json(response)
        }
    }));
    let listener=tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();let port=listener.local_addr().unwrap().port();
    let task=tokio::spawn(async move {axum::serve(listener,server).await.unwrap()});
    let config=root.join("providers.toml");
    std::fs::write(&config,format!("[provider.mock]\nbase_url=\"http://127.0.0.1:{port}\"\nmodels=[\"base\",\"chosen\",\"no-usage\"]\n[roles]\nbot_chat={{provider=\"mock\",model=\"base\"}}\n")).unwrap();
    let mut gateway=LlmGateway::load(&config).unwrap();
    let metrics=Arc::new(Mutex::new(Vec::new()));let capture=metrics.clone();
    gateway.call_sink=Some(Arc::new(move|metric|capture.lock().unwrap().push(metric)));
    let gateway=Arc::new(gateway);
    sqlx::query("INSERT INTO chat_model_settings VALUES('a','mock','chosen',32768,1)").execute(&mut *c).await.unwrap();
    let a=for_chat(&path,&gateway,"a",11).await.unwrap();let b=for_chat(&path,&gateway,"b",22).await.unwrap();
    assert!(Arc::ptr_eq(&a.concurrency,&b.concurrency));
    assert_eq!(gateway.role(Role::BotChat).unwrap().model,"base");
    let (x,y)=tokio::join!(a.chat(Role::BotChat,"system","hello",false),b.chat(Role::BotChat,"system","hello",false));
    assert_eq!(x.unwrap(),"ok");assert_eq!(y.unwrap(),"ok");
    let records=metrics.lock().unwrap().clone();
    assert!(records.iter().any(|r|r.chat_id=="a"&&r.anchor_msg_id==11&&r.model=="chosen"&&r.context_window==Some(32768)));
    assert!(records.iter().any(|r|r.chat_id=="b"&&r.anchor_msg_id==22&&r.model=="base"));
    assert!(records.iter().all(|r|r.elapsed_ms>=100&&r.prompt_tokens==Some(120)&&r.completion_tokens==Some(24)));
    assert!(seen.lock().unwrap().iter().any(|r|r["model"]=="chosen"));
    let count=seen.lock().unwrap().len();
    assert!(a.chat(Role::BotChat,"system",&"x".repeat(40_000),false).await.unwrap_err().to_string().contains("上下文"));
    assert_eq!(seen.lock().unwrap().len(),count);
    assert!(gateway.validate_chat_model(&ChatModel{provider:"unknown".into(),model:"chosen".into(),context_window:None}).is_err());
    let missing=gateway.scoped("c",33,Some(&ChatModel{provider:"mock".into(),model:"no-usage".into(),context_window:None})).unwrap();
    missing.chat(Role::BotChat,"system","hello",false).await.unwrap();
    assert!(metrics.lock().unwrap().last().unwrap().completion_tokens.is_none());
    task.abort();let database=c.database();drop(c);database.close().await;let _=std::fs::remove_dir_all(root);
}
