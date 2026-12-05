//! 渠道注册表：核心层不包含任何具体渠道的名字、配置或标识。
//! 适配器在构造时登记「chat_id 前缀 → 渠道标识」，核心只按前缀判定会话归属。

use serde::Serialize;
use std::sync::Mutex;

static PREFIXES: Mutex<Vec<(&'static str, &'static str)>> = Mutex::new(Vec::new());

/// 登记一个渠道前缀。同一前缀重复登记以最后一次为准；前缀须非空。
pub fn register(prefix: &'static str, platform: &'static str) {
    if prefix.is_empty() || platform.is_empty() {
        return;
    }
    let mut guard = PREFIXES.lock().unwrap_or_else(|e| e.into_inner());
    guard.retain(|(known, _)| *known != prefix);
    guard.push((prefix, platform));
}

/// 会话所属渠道：按最长已登记前缀匹配；未命中即「无前缀会话」，由默认路由处理。
pub fn chat_platform(id: &str) -> Option<&'static str> {
    let guard = PREFIXES.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .iter()
        .filter(|(prefix, _)| id.starts_with(prefix))
        .max_by_key(|(prefix, _)| prefix.len())
        .map(|(_, platform)| *platform)
}

/// 当前已登记的渠道前缀（诊断与测试用）。
pub fn registered() -> Vec<(&'static str, &'static str)> {
    PREFIXES
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .copied()
        .collect()
}

#[derive(Clone, Serialize)]
pub struct PlatformStatus {
    pub id: &'static str,
    pub state: &'static str,
    pub account: Option<String>,
    pub detail: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefixes_resolve_by_longest_match_and_ignore_unknown_chats() {
        register("unit-a_", "unit_a");
        register("unit-a_deep_", "unit_a_deep");
        assert_eq!(chat_platform("unit-a_room"), Some("unit_a"));
        assert_eq!(chat_platform("unit-a_deep_room"), Some("unit_a_deep"));
        assert_eq!(chat_platform("plain-room"), None);
        // 重新登记同一前缀以最后一次为准。
        register("unit-a_", "unit_a_v2");
        assert_eq!(chat_platform("unit-a_room"), Some("unit_a_v2"));
        assert!(registered().iter().any(|(prefix, _)| *prefix == "unit-a_"));
        register("", "ignored");
        assert_eq!(chat_platform(""), None);
    }
}
