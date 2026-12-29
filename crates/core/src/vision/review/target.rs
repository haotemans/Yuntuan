//! Resolve explicit ordinal and crop requests against visible image slots.
//! Never infer a source from a model-supplied URL, text in a picture, or an
//! unrelated participant. A plain description is not a request to spend again.
use super::{MessageReceivedPayload, ReplySnapshot, Review};

fn forbidden(text: &str) -> bool {
    text.contains(['“', '”', '「', '」', '"', '`', '\n', '\r'])
        || [
            "不用",
            "不必",
            "无需",
            "不要",
            "别再",
            "别放大",
            "别复看",
            "别看",
            "别重看",
            "不想",
            "不需要",
            "不准",
            "别核对",
            "禁止",
            "取消",
            "怎么放大",
            "如何放大",
            "如果",
            "假设",
            "转述",
            "翻译",
        ]
        .iter()
        .any(|v| text.contains(v))
}

pub(crate) fn requested(text: &str) -> bool {
    !forbidden(text)
        && [
            "放大",
            "复看",
            "重看",
            "再看",
            "再仔细看",
            "仔细看",
            "重新看",
            "再读",
            "重读",
            "核对",
            "重新识别",
            "重新确认",
            "再仔细读",
            "再独立看",
            "重新读",
        ]
        .iter()
        .any(|v| text.contains(v))
}

// None = no ordinal. Err = ambiguous or out of range. Do not interpret
// numbered characters in the requested transcription as picture indices.
fn slot(text: &str) -> Result<Option<i64>, ()> {
    let mut found = None;
    let chars: Vec<char> = text.chars().filter(|c| !c.is_whitespace()).collect();
    for (i, &c) in chars.iter().enumerate() {
        if c != '第' && c != '图' {
            continue;
        }
        let digits = &chars[i + 1..];
        let n = digits
            .iter()
            .take_while(|d| d.is_numeric() || "零一二三四五六七八九十百两".contains(**d))
            .count();
        if n == 0 {
            continue;
        }
        let next = digits.get(n).copied();
        if c == '第' && !matches!(next, Some('张' | '幅' | '个' | '图')) {
            if matches!(next, Some('、' | '和' | '及' | '与' | '至' | '-' | '到')) {
                return Err(());
            }
            continue;
        }
        if c == '第' && next == Some('个') && digits.get(n + 1) != Some(&'图') {
            continue;
        }
        if n != 1 {
            return Err(());
        }
        let index = match digits[0] {
            '1' | '１' | '一' => 0,
            '2' | '２' | '二' | '两' => 1,
            '3' | '３' | '三' => 2,
            _ => return Err(()),
        };
        if found.is_some_and(|previous| previous != index) {
            return Err(());
        }
        found = Some(index);
    }
    Ok(found)
}

fn region(text: &str) -> Result<Option<&'static str>, ()> {
    let mut found = None;
    let mut remaining = text.to_owned();
    for (keys, name) in [
        (&["左上方", "左上"][..], "top_left"),
        (&["右上方", "右上"], "top_right"),
        (&["左下方", "左下"], "bottom_left"),
        (&["右下方", "右下"], "bottom_right"),
        (&["中心", "正中", "中间", "中央"], "center"),
        (&["左侧", "左边", "左半"], "left"),
        (&["右侧", "右边", "右半"], "right"),
        (&["顶部", "上半", "上方"], "top"),
        (&["底部", "下半", "下方"], "bottom"),
        (&["全图", "整张", "整幅"], "full"),
    ] {
        for key in keys {
            if remaining.contains(key) {
                if found.is_some_and(|prior| prior != name) {
                    return Err(());
                }
                found = Some(name);
                remaining = remaining.replace(key, " ");
            }
        }
    }
    Ok(found)
}

impl Review {
    /// A unique, explicit request is stronger than a guessed model index.
    pub(crate) fn explicit(m: &MessageReceivedPayload, s: &ReplySnapshot) -> Option<Self> {
        let text = m.text.trim();
        if !requested(text)
            || text.chars().count() > 160
            || m.reply_to.is_some() && s.quoted_messages.is_empty()
        {
            return None;
        }
        let index = slot(text).ok()?;
        let region = region(text).ok()?;
        if region.is_none() && index.is_none() && !text.contains(['图', '张']) {
            return None;
        }
        let mut candidates = s.visual_context.iter().take(3).filter(|v| {
            matches!(
                v["reference_kind"].as_str(),
                Some("attached" | "quoted" | "same_sender_followup")
            ) && index.is_none_or(|n| v["image_index"] == n)
        });
        let v = candidates.next()?;
        if candidates.next().is_some() {
            return None;
        }
        let q = Self {
            source_msg_id: v["source_msg_id"].as_i64()?,
            image_index: v["image_index"].as_i64()?,
            region: region.unwrap_or("full").into(),
            request_quote: text.into(),
        };
        q.valid(m, s).then_some(q)
    }

    pub(crate) fn resolve(
        m: &MessageReceivedPayload,
        s: &ReplySnapshot,
        suggestion: Option<Self>,
    ) -> Option<Self> {
        let text = m.text.trim();
        if forbidden(text) || text.chars().count() > 1000 {
            return None;
        }
        let slot = slot(text).ok()?;
        let region = region(text).ok()?;
        if let Some(q) = Self::explicit(m, s) {
            if region.is_none() {
                if let Some(hint) = &suggestion {
                    if hint.source_msg_id == q.source_msg_id
                        && hint.image_index == q.image_index
                        && hint.valid(m, s)
                    {
                        return suggestion;
                    }
                }
            }
            return Some(q);
        }
        suggestion.filter(|q| {
            q.valid(m, s)
                && slot.is_none_or(|i| q.image_index == i)
                && region.is_none_or(|r| r == q.region)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ordinal_is_not_a_character_count_or_inferred_across_slots() {
        assert_eq!(slot("第二张图右下角的第三个字符"), Ok(Some(1)));
        assert_eq!(slot("图３中间"), Ok(Some(2)));
        assert_eq!(slot("第 1 张的两个字"), Ok(Some(0)));
        assert_eq!(slot("复看第10张"), Err(()));
        assert_eq!(slot("第1张和图二分别是什么"), Err(()));
        assert_eq!(slot("第一、二张"), Err(()));
        assert_eq!(slot("图中三个字符"), Ok(None));
        assert_eq!(region("放大右下角"), Ok(Some("bottom_right")));
        assert!(region("左上角和右上角").is_err());
        assert_eq!(region("再看一下左上角"), Ok(Some("top_left")));
        assert_eq!(region("放大图二右下方"), Ok(Some("bottom_right")));
        assert!(!requested("不要再放大第一张了"));
        assert!(!requested("翻译“放大右下角”"));
    }
}
