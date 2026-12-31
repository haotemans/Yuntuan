//! Deliver reserved commands to the authenticated console's one-time challenge only.
//! The account and sender come from the transport, never from a display name or text.
use serde_json::Value;
use std::sync::{Arc, OnceLock};

pub type OwnerReceiver = Arc<dyn Fn(&str, &str, &str) + Send + Sync>;
pub(crate) type ReceiverSlot = Arc<OnceLock<OwnerReceiver>>;

pub(crate) fn reserved(text: &str) -> bool {
    matches!(text.split_whitespace().next(), Some("/验证主人" | "/验证群身份"))
}

pub(crate) fn intercept(v: &Value, account: u64, receiver: Option<&OwnerReceiver>) -> bool {
    if v["echo"].is_string() || !matches!(v["post_type"].as_str(), Some("message" | "message_sent")) {
        return false;
    }
    let parts = v["message"].as_array().map(Vec::as_slice).unwrap_or_default();
    let text = |part: &Value| part["type"] == "text"
        && part["data"]["text"].as_str().is_some_and(reserved);
    if !parts.iter().any(text) && !v["raw_message"].as_str().is_some_and(reserved) {
        return false;
    }
    if let (Some(receive), [part], Some(user)) = (receiver, parts, v["user_id"].as_u64()) {
        if account > 0 && v["self_id"].as_u64() == Some(account)
            && v["post_type"] == "message" && v["message_type"] == "private"
            && v["sub_type"] == "friend" && (v["group_id"].is_null() || v["group_id"] == 0)
            && v["message_id"].as_i64().is_some()
            && v["sender"]["user_id"].as_u64() == Some(user) && user > 0 && user != account
            && v["sender"]["bot"] != true && v["sender"]["anonymous"].is_null() && text(part)
        {
            let command = part["data"]["text"].as_str().unwrap_or("").trim();
            if command.starts_with("/验证主人 ") {
                receive(&account.to_string(), &user.to_string(), command);
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    #[test]
    fn onebot_requires_logged_in_friend_and_exact_plain_sender() {
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let seen = recorded.clone();
        let receiver: OwnerReceiver = Arc::new(move |account, id, text| {
            seen.lock().unwrap().push((account.to_owned(), id.to_owned(), text.to_owned()));
        });
        let frame = json!({"self_id":11,"post_type":"message","message_type":"private","sub_type":"friend",
            "message_id":7,"user_id":22,"sender":{"user_id":22},"message":[{"type":"text","data":{"text":"/验证主人 abc"}}]});
        assert!(intercept(&frame, 11, None));
        assert!(intercept(&frame, 0, Some(&receiver)));
        for patch in [
            json!({"self_id":9}), json!({"post_type":"message_sent"}), json!({"sub_type":"group"}),
            json!({"message_type":"group"}), json!({"sender":{"user_id":11}}),
            json!({"sender":{"user_id":22,"bot":true}}), json!({"user_id":11,"sender":{"user_id":11}}),
            json!({"message":[{"type":"reply"},frame["message"][0]]}),
        ] {
            let mut bad = frame.clone();
            bad.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
            assert!(intercept(&bad, 11, Some(&receiver)));
        }
        assert!(intercept(&frame, 11, Some(&receiver)));
        assert_eq!(*recorded.lock().unwrap(), vec![("11".to_owned(), "22".to_owned(), "/验证主人 abc".to_owned())]);
        let ordinary = json!({"post_type":"message","message":[{"type":"text","data":{"text":"你好"}}]});
        assert!(!intercept(&ordinary, 11, Some(&receiver)));
    }
}
