//! Continuations contain only host-issued artifact paths, scoped to a sender and chat.
use super::*;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

const STORE: &str = "pending-media";
const MAX_PENDING: usize = 64;
static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize, Deserialize)]
struct Page {
    code: String,
    actor: String,
    chat: String,
    kind: String,
    expires: u64,
    files: Vec<String>,
}

fn batch(ctx: &ToolCtx) -> Option<usize> {
    let limit = ctx.reply_limit()?;
    // Reserve a reply for the caption and continuation instructions.
    Some(limit.saturating_sub(1).max(1))
}

pub(super) async fn deliver(
    host: &dyn HostServices, ctx: &ToolCtx, mut out: ToolOutput, code: Option<&str>,
) -> Result<ToolOutput> {
    let Some(size) = batch(ctx) else {
        if code.is_some() { bail!("当前会话没有待领取的附件"); }
        return Ok(out);
    };
    if code.is_none() && out.artifacts.len() <= size { return Ok(out); }
    let _guard = LOCK.lock().await;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let mut pages: Vec<Page> = host.read_data(STORE).await?
        .map(serde_json::from_value).transpose()?.unwrap_or_default();
    pages.retain(|p| p.expires > now);
    let mut expires = now + 86400;
    if let Some(code) = code {
        let Some(i) = pages.iter().position(|p| p.code == code && p.actor == ctx.sender_pid
            && p.chat == ctx.chat_id && p.kind == ctx.chat_type) else {
            bail!("续取码无效、已用过或已过期，请由原发送者在原会话领取");
        };
        let page = pages.swap_remove(i);
        expires = page.expires;
        out.artifacts = page.files;
    }
    let mut note = format!("本次发送 {} 个附件。", out.artifacts.len().min(size));
    if out.artifacts.len() > size {
        if pages.len() >= MAX_PENDING { bail!("待领取的作品已满，下载文件已保留"); }
        let next = loop {
            let candidate = format!("{:08x}", rand::random::<u32>());
            if !pages.iter().any(|p| p.code == candidate) && Some(candidate.as_str()) != code { break candidate; }
        };
        let files = out.artifacts.split_off(size);
        note.push_str(&format!("剩余 {} 个，请在首次下载后 24 小时内发送 /下载 继续 {next}", files.len()));
        pages.push(Page { code:next, actor:ctx.sender_pid.clone(), chat:ctx.chat_id.clone(),
            kind:ctx.chat_type.clone(), expires, files });
    }
    host.write_data(STORE, serde_json::to_value(pages)?).await?;
    out.summary = note.clone();
    out.data["rendered"] = json!(note);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Store(std::sync::Mutex<Option<Value>>);
    #[async_trait]
    impl HostServices for Store {
        async fn chat(&self, _: &ToolCtx, _: &str, _: &str) -> Result<String> { unreachable!() }
        async fn read_data(&self, _: &str) -> Result<Option<Value>> { Ok(self.0.lock().unwrap().clone()) }
        async fn write_data(&self, _: &str, v:Value) -> Result<()> { *self.0.lock().unwrap()=Some(v); Ok(()) }
        fn log(&self, _: &str) {}
    }
    fn output(n: usize) -> ToolOutput {
        ToolOutput { summary:String::new(), artifacts:(0..n).map(|i|format!("{i}.mp4")).collect(),data:json!({}) }
    }
    #[tokio::test]
    async fn continuation_is_single_use_and_never_crosses_chats_or_senders() {
        let host = Store::default();
        let mut ctx = ToolCtx { task_id:None, chat_type:"group".into(), chat_id:"qq-official_group_123_room".into(),
            sender_pid:"qq-official_user_123_first".into(), locale:None };
        let first = deliver(&host,&ctx,output(9),None).await.unwrap();
        assert_eq!(first.artifacts.len(),4);
        let key = first.summary.split_whitespace().last().unwrap();
        let mut wrong = ctx.clone();
        wrong.sender_pid.push('2');
        assert!(deliver(&host,&wrong,output(0),Some(key)).await.is_err());
        wrong = ctx.clone(); wrong.chat_id.push('2');
        assert!(deliver(&host,&wrong,output(0),Some(key)).await.is_err());
        let second = deliver(&host,&ctx,output(0),Some(key)).await.unwrap();
        assert_eq!(second.artifacts[0],"4.mp4");
        assert!(deliver(&host,&ctx,output(0),Some(key)).await.is_err());
        let last = deliver(&host,&ctx,output(0),second.summary.split_whitespace().last()).await.unwrap();
        assert_eq!(last.artifacts,["8.mp4"]);
        ctx.chat_type="private".into(); ctx.chat_id="qq-official_private_123_first".into();
        assert_eq!(deliver(&host,&ctx,output(8),None).await.unwrap().artifacts.len(),3);
        ctx.chat_id="dm_42".into();
        assert_eq!(deliver(&host,&ctx,output(8),None).await.unwrap().artifacts.len(),8);
    }
}
