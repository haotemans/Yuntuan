use super::OfficialQq;
use crate::platform::{official_person_id, valid_openid, QQ_OFFICIAL_ID, QQ_OFFICIAL_PREFIX};
use anyhow::Result;
use serde_json::{json, Value};
use yuantuan_core::{
    db::{self, SqliteExt},
    event::{Event, MessageReceivedPayload},
};

fn image_url(attachment: &Value) -> Option<String> {
    let kind = attachment["content_type"].as_str()?;
    if !kind.starts_with("image/") {
        return None;
    }
    let raw = attachment["url"].as_str()?;
    if raw.len() > 2048 {
        return None;
    }
    let url = if raw.starts_with("//") {
        format!("https:{raw}")
    } else {
        raw.to_owned()
    };
    let parsed = reqwest::Url::parse(&url).ok()?;
    (parsed.scheme() == "https"
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.port_or_known_default() == Some(443)
        && parsed.host_str().is_some_and(|host| {
            host == "multimedia.nt.qq.com.cn"
                || host.ends_with(".qq.com")
                || host.ends_with(".qpic.cn")
        }))
    .then_some(url)
}

fn group_content<'a>(text: &'a str, is_self: impl FnOnce(&str) -> bool) -> &'a str {
    let text = text.trim();
    if let Some((mention, rest)) = text
        .strip_prefix("<@")
        .and_then(|text| text.split_once('>'))
    {
        if is_self(mention.trim_start_matches('!')) {
            return rest.trim_start();
        }
    }
    text
}

// Current schemas also expose the same scoped OpenID as author.id. Keep the
// existing specific field authoritative, so upgrading never rewrites identities.
fn author_openid<'a>(author: &'a Value, field: &str) -> Option<&'a str> {
    let value = match author.get(field) {
        None | Some(Value::Null) => author.get("id"),
        value => value,
    };
    value.and_then(Value::as_str).filter(|id| valid_openid(id))
}

fn ignored(event: &str, reason: &'static str) {
    tracing::info!(event, reason, "QQ 官方消息未入库");
}

fn avatar_url(author: &Value) -> Option<String> {
    let raw = author["avatar"].as_str()?.trim();
    if raw.len() > 2048 { return None; }
    let url = if raw.starts_with("//") { format!("https:{raw}") } else { raw.to_owned() };
    let parsed = reqwest::Url::parse(&url).ok()?;
    (parsed.scheme() == "https" && parsed.username().is_empty() && parsed.password().is_none()
        && parsed.port_or_known_default() == Some(443)
        && parsed.host_str().is_some_and(|host| ["qq.com", "qlogo.cn", "qpic.cn", "gtimg.cn"].iter()
            .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))))
        .then_some(url)
}

#[cfg(test)]
#[test]
fn official_avatar_accepts_only_https_tencent_media_hosts() {
    for url in ["http://qlogo.cn/a", "https://qlogo.cn.evil.example/a", "https://user:pass@qlogo.cn/a", "https://qlogo.cn:444/a", "data:image/png;base64,AAAA", "https://127.0.0.1/a"] {
        assert!(avatar_url(&json!({"avatar":url})).is_none(), "{url}");
    }
    assert_eq!(avatar_url(&json!({"avatar":"//thirdqq.qlogo.cn/a"})).as_deref(), Some("https://thirdqq.qlogo.cn/a"));
}

/// 群维度的官方通知（接收开关、机器人加入/移出）：只更新渠道状态说明并记录日志，不入库消息。
fn group_notice(adapter: &OfficialQq, event: &str, data: &Value) -> Result<()> {
    let Some(group) = data["group_openid"]
        .as_str()
        .filter(|id| valid_openid(id))
    else {
        ignored(event, "invalid_group_openid");
        return Ok(());
    };
    let operator = data["op_member_openid"]
        .as_str()
        .filter(|id| valid_openid(id));
    let detail = match event {
        "GROUP_MSG_RECEIVE" => format!("群 {group} 已开启全量消息接收"),
        "GROUP_MSG_REJECT" => format!("群 {group} 已关闭全量消息接收"),
        "GROUP_ADD_ROBOT" => format!("机器人已加入群 {group}"),
        _ => format!("机器人已移出群 {group}"),
    };
    tracing::info!(event, group_openid = group, operator, "QQ 官方群通知");
    adapter.set_detail(Some(detail));
    Ok(())
}

fn scene_index<'a>(data: &'a Value, prefix: &str) -> Option<&'a str> {
    // ext also contains authentication material. Only read the requested index.
    let mut entries = data["message_scene"]["ext"].as_array()?.iter()
        .filter_map(|v| v.as_str()?.strip_prefix(prefix));
    let value = entries.next()?;
    (entries.next().is_none() && !value.is_empty() && value.len() <= 512).then_some(value)
}

fn quote_preview(data: &Value, reference: &str) -> Option<String> {
    let mut matches = data["msg_elements"].as_array()?.iter()
        .filter(|v| v["msg_idx"].as_str() == Some(reference));
    let text = matches.next()?["content"].as_str()?.trim();
    (matches.next().is_none() && !text.is_empty()).then(|| text.chars().take(300).collect())
}

pub(super) async fn accept(adapter: &OfficialQq, event: &str, data: &Value) -> Result<()> {
    let (kind, sender, recipient) = match event {
        "GROUP_MSG_RECEIVE" | "GROUP_MSG_REJECT" | "GROUP_ADD_ROBOT" | "GROUP_DEL_ROBOT" => {
            return group_notice(adapter, event, data);
        }
        "GROUP_AT_MESSAGE_CREATE" | "GROUP_MESSAGE_CREATE" => (
            "group",
            author_openid(&data["author"], "member_openid"),
            data["group_openid"].as_str(),
        ),
        "C2C_MESSAGE_CREATE" => {
            let user = author_openid(&data["author"], "user_openid");
            ("private", user, user)
        }
        _ => return Ok(()),
    };
    tracing::info!(
        event,
        chat_type = kind,
        has_sender = sender.is_some(),
        has_avatar = data["author"]["avatar"].as_str().is_some_and(|url| !url.is_empty()),
        has_recipient = recipient.is_some_and(valid_openid),
        has_message_id = data["id"]
            .as_str()
            .is_some_and(|id| !id.is_empty() && id.len() <= 512),
        has_timestamp = data["timestamp"].as_str().is_some_and(|ts| ts.len() <= 64),
        "QQ 官方消息已到达"
    );
    let (Some(sender), Some(recipient), Some(key), Some(timestamp)) = (
        sender.filter(|id| valid_openid(id)),
        recipient.filter(|id| valid_openid(id)),
        data["id"]
            .as_str()
            .filter(|id| !id.is_empty() && id.len() <= 512),
        data["timestamp"].as_str().filter(|ts| ts.len() <= 64),
    ) else {
        ignored(event, "invalid_envelope");
        return Ok(());
    };
    if data.pointer("/author/bot").and_then(Value::as_bool) == Some(true) {
        ignored(event, "bot_sender");
        return Ok(());
    }
    let mut image_urls = Vec::new();
    for url in data["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(image_url)
        .take(3)
    {
        if !image_urls.contains(&url) {
            image_urls.push(url);
        }
    }
    let account = &adapter.0.cfg.app_id;
    let named_mentions = data["mentions"].as_array().into_iter().flatten().take(80);
    let is_self = |m: &Value| m["is_you"].as_bool() == Some(true) && m["scope"] != "all";
    let at_event = event == "GROUP_AT_MESSAGE_CREATE";
    let at_me = at_event || (kind == "group" && named_mentions.clone().any(is_self));
    let mut mentions = Vec::new();
    if at_me {
        mentions.push("self".to_owned());
    }
    if kind == "group" {
        for mention in named_mentions.filter(|mention| !is_self(mention)) {
            let id = if mention["scope"] == "all" {
                Some("all".to_owned())
            } else {
                mention["member_openid"]
                    .as_str()
                    .filter(|id| valid_openid(id))
                    .map(|id| official_person_id(account, id))
            };
            if let Some(id) = id.filter(|id| !mentions.contains(id)) {
                mentions.push(id);
            }
        }
    }
    let text = data["content"].as_str().unwrap_or_default();
    let text: String = if at_me {
        group_content(text, |id| {
            if let Some(mentions) = data["mentions"].as_array().filter(|m| !m.is_empty()) {
                mentions.iter().take(80).any(|mention| {
                    is_self(mention) && mention["member_openid"].as_str() == Some(id)
                })
            } else {
                at_event && valid_openid(id) && id != "all"
            }
        })
    } else {
        text.trim()
    }
    .chars()
    .take(16000)
    .collect();
    if text.is_empty() && image_urls.is_empty() && !at_me {
        ignored(event, "empty_content");
        return Ok(());
    }
    let chat_id = format!("{QQ_OFFICIAL_PREFIX}{kind}_{account}_{recipient}");
    let person = official_person_id(account, sender);
    let author = &data["author"];
    let name: String = ["member_nickname", "username"]
        .into_iter()
        .filter_map(|key| author[key].as_str())
        .find(|name| !name.trim().is_empty())
        .unwrap_or("QQ 用户")
        .chars()
        .take(80)
        .collect();
    let mut c = db::connect(&adapter.0.db_path).await?;
    let ts: Option<i64> = sqlx::query_scalar("SELECT unixepoch(?)")
        .bind(timestamp)
        .fetch_one(&mut *c)
        .await?;
    let Some(ts) = ts.filter(|ts| *ts > 0 && *ts <= yuantuan_core::window::now() + 120) else {
        ignored(event, "invalid_timestamp");
        return Ok(());
    };
    if crate::verification::reserved(&text) {
        // Never turn a verification command into model input, even when it has expired.
        let plain = data["attachments"].as_array().is_none_or(Vec::is_empty)
            && data["message_reference"].is_null()
            && scene_index(data, "ref_msg_idx=").is_none()
            && data["msg_elements"].as_array().is_none_or(Vec::is_empty);
        let direct = kind == "private" && text.starts_with("/验证主人 ");
        let scoped = kind == "group" && at_me && text.starts_with("/验证群身份 ");
        if plain && (direct || scoped) {
            if let Some(receive) = adapter.0.owner_receiver.get() {
                let identity = if direct { person } else { format!("{chat_id}/{sender}") };
                receive(account, &identity, &text);
            }
        }
        return Ok(());
    }
    let mut tx = c.begin_immediate().await?;
    yuantuan_core::memory::spaces::register_source(&mut tx, QQ_OFFICIAL_ID, &chat_id, kind, &person).await?;
    let seen: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM platform_messages WHERE platform=? AND account=? AND message_key=?)",
    )
    .bind(QQ_OFFICIAL_ID)
    .bind(account)
    .bind(key)
    .fetch_one(&mut *tx)
    .await?;
    if seen {
        ignored(event, "duplicate_message");
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO persons(person_id,display_name,first_seen,last_seen) VALUES(?1,?2,?3,?3)
         ON CONFLICT(person_id) DO UPDATE SET last_seen=MAX(excluded.last_seen,persons.last_seen)",
    )
    .bind(&person)
    .bind(&name)
    .bind(ts)
    .execute(&mut *tx)
    .await?;
    if let Some(url) = avatar_url(author) {
        sqlx::query("INSERT INTO person_avatars(person_id,avatar_url,source_ts) VALUES(?,?,?)
            ON CONFLICT(person_id) DO UPDATE SET avatar_url=excluded.avatar_url,source_ts=excluded.source_ts
            WHERE excluded.source_ts>=person_avatars.source_ts")
            .bind(&person).bind(url).bind(ts).execute(&mut *tx).await?;
    }
    sqlx::query("INSERT OR IGNORE INTO identities(person_id,platform,platform_uid) VALUES(?,?,?)")
        .bind(&person)
        .bind(QQ_OFFICIAL_ID)
        .bind(format!("{account}:{sender}"))
        .execute(&mut *tx)
        .await?;
    let has_image = !image_urls.is_empty();
    let reference = scene_index(data, "ref_msg_idx=").or_else(|| {
        data["message_reference"]["message_id"].as_str()
            .filter(|s| !s.is_empty() && s.len() <= 512)
    });
    let mut reply_to = None;
    let mut preview = None;
    if let Some(reference) = reference {
        // The app ID and recipient are part of chat_id. Never infer authorship
        // from a text match, a nearby message, or an unscoped numeric ID.
        let found: Vec<i64> = sqlx::query_scalar(
            "SELECT q.msg_id FROM platform_quote_keys q JOIN messages m USING(msg_id)
             WHERE (q.msg_idx=?1 OR q.message_key=?1) AND m.chat_id=?2 AND m.chat_type=?3 LIMIT 2")
            .bind(reference).bind(&chat_id).bind(kind).fetch_all(&mut *tx).await?;
        if let [id] = found.as_slice() {
            reply_to = Some(*id);
        } else {
            preview = quote_preview(data, reference);
        }
    }
    let msg_id: i64 = sqlx::query_scalar(
        "INSERT INTO messages(chat_id,chat_type,sender_pid,nickname,text,mentions,at_me,has_image,ts,reply_to)
         VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING msg_id",
    )
    .bind(&chat_id)
    .bind(kind)
    .bind(&person)
    .bind(&name)
    .bind(&text)
    .bind(json!(mentions).to_string())
    .bind(at_me)
    .bind(has_image)
    .bind(ts)
    .bind(reply_to)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO platform_quote_keys(msg_id,message_key,msg_idx,quote_preview) VALUES(?,?,?,?)")
        .bind(msg_id).bind(key).bind(scene_index(data, "msg_idx=")).bind(&preview)
        .execute(&mut *tx).await?;
    sqlx::query(
        "INSERT INTO platform_messages(msg_id,platform,account,message_key,recipient) VALUES(?,?,?,?,?)",
    )
    .bind(msg_id)
    .bind(QQ_OFFICIAL_ID)
    .bind(account)
    .bind(key)
    .bind(recipient)
    .execute(&mut *tx)
    .await?;
    for (index, url) in image_urls.iter().enumerate() {
        sqlx::query("INSERT INTO message_images(msg_id,image_index,url) VALUES(?,?,?)")
            .bind(msg_id)
            .bind(index as i64)
            .bind(url)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    tracing::info!(
        event,
        msg_id,
        chat_type = kind,
        at_me,
        has_image,
        quote_resolved = reply_to.is_some(),
        quote_preview = preview.is_some(),
        "QQ 官方消息已入库"
    );
    adapter
        .0
        .bus
        .publish(Event::MessageReceived(MessageReceivedPayload {
            msg_id,
            chat_id,
            chat_type: kind.into(),
            sender_pid: person,
            text,
            at_me,
            has_image,
            reply_to,
            sender_bot: false,
            image_urls,
            ts,
        }));
    Ok(())
}
