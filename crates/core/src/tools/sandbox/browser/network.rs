//! Chromium has no external route. This broker resolves and pins each request,
//! including subresources, redirects and downloads. Errors never include URLs.
use crate::{agent::artifacts::BRIDGE_LIMIT, tools::network::public};
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Client, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, time::Duration};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    pub seq: u64,
    pub url: String,
    pub method: String,
    pub headers: BTreeMap<String, String>,
    pub body: Option<String>,
}

pub(super) fn target(input: &str) -> Result<Url> {
    ensure!(
        input.len() <= 4096 && !input.chars().any(|c| c.is_control() || c.is_whitespace()),
        "请输入完整的网页地址"
    );
    let mut url = Url::parse(input).context("网址无效")?;
    ensure!(
        matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none(),
        "仅支持不含凭据、使用默认端口的 HTTP(S) 网页"
    );
    let host = url.domain().context("仅允许公开域名")?;
    ensure!(
        host.contains('.')
            && !host.ends_with('.')
            && host.len() <= 253
            && host.split('.').all(|s| !s.is_empty()
                && s.len() <= 63
                && !s.starts_with('-')
                && !s.ends_with('-')
                && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
            && ![
                ".local",
                ".localhost",
                ".internal",
                ".lan",
                ".home",
                ".onion",
                ".invalid",
                ".arpa"
            ]
            .iter()
            .any(|suffix| host.ends_with(suffix)),
        "仅允许公开域名"
    );
    url.set_fragment(None);
    Ok(url)
}

pub(super) fn model_url(input: &str) -> bool {
    !crate::consolidation::is_sensitive(input)
        && target(input).is_ok_and(|url| {
            !input.contains('#')
                && !url.query_pairs().any(|(name, _)| {
                    let key = name.to_ascii_lowercase();
                    [
                        "key",
                        "token",
                        "auth",
                        "pass",
                        "secret",
                        "session",
                        "signature",
                        "credential",
                        "cookie",
                        "code",
                    ]
                    .iter()
                    .any(|word| key.contains(word))
                })
        })
}

fn authorized(req: &Request, url: &Url, allowed_post: Option<&str>) -> bool {
    match req.method.as_str() {
        "GET" | "HEAD" => req.body.is_none(),
        "POST" => {
            url.scheme() == "https"
                && allowed_post == Some(url.origin().ascii_serialization().as_str())
        }
        _ => false,
    }
}

pub(super) async fn fetch(
    req: Request,
    human: bool,
    post_origin: Option<String>,
) -> Result<(Value, usize)> {
    let url = target(&req.url)?;
    ensure!(
        authorized(&req, &url, post_origin.as_deref()),
        "网页操作未经确认"
    );
    ensure!(
        req.headers.len() <= 10 && req.headers.values().all(|s| s.len() <= 16384),
        "请求头超限"
    );
    let host = url.domain().context("地址缺失")?.to_owned();
    #[cfg(test)]
    if host == "fixture.example" {
        return super::tests::fixture(&req, &url);
    }
    let port = url.port_or_known_default().context("缺少端口")?;
    let addrs: Vec<_> = tokio::net::lookup_host((host.as_str(), port))
        .await?
        .take(65)
        .collect();
    ensure!(
        !addrs.is_empty() && addrs.len() <= 64 && addrs.iter().all(|a| public(a.ip())),
        "不支持此网络范围"
    );
    let client = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(14))
        .resolve_to_addrs(&host, &addrs)
        .build()?;
    let mut builder = client
        .request(req.method.parse()?, url.clone())
        .header("accept-encoding", "identity");
    for (key, v) in &req.headers {
        let ordinary = matches!(
            key.as_str(),
            "accept" | "accept-language" | "content-type" | "user-agent"
        );
        let session = human && url.scheme() == "https" && key == "cookie";
        if ordinary || session {
            builder = builder.header(key.as_str(), v.as_str());
        }
    }
    if req.method == "POST" {
        let data = STANDARD.decode(req.body.as_deref().unwrap_or(""))?;
        ensure!(data.len() <= BRIDGE_LIMIT + 65536, "表单超过上限");
        builder = builder
            .header("origin", url.origin().ascii_serialization())
            .body(data);
    }
    let mut res = builder.send().await?;
    let status = res.status().as_u16();
    ensure!(
        res.content_length().unwrap_or(0) <= BRIDGE_LIMIT as u64,
        "网页资源超过 8 MiB"
    );
    let mut headers = BTreeMap::<String, String>::new();
    for (key, value) in res.headers() {
        let name = key.as_str();
        if matches!(
            name,
            "content-type"
                | "content-disposition"
                | "content-language"
                | "access-control-allow-origin"
                | "access-control-allow-credentials"
                | "x-frame-options"
                | "content-security-policy"
                | "referrer-policy"
                | "x-content-type-options"
                | "cross-origin-resource-policy"
        ) || (human && url.scheme() == "https" && name == "set-cookie")
        {
            if let Ok(v) = value.to_str() {
                if v.len() <= 16384 {
                    headers.insert(name.to_owned(), v.to_owned());
                }
            }
        }
        if name == "location" && res.status().is_redirection() {
            let next = target(url.join(value.to_str()?)?.as_str())?;
            ensure!(
                url.scheme() != "https" || next.scheme() == "https",
                "不允许重定向到明文地址"
            );
            headers.insert("location".into(), next.to_string());
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await? {
        ensure!(
            bytes.len() + chunk.len() <= BRIDGE_LIMIT,
            "网页资源超过 8 MiB"
        );
        bytes.extend_from_slice(&chunk);
    }
    Ok((
        json!({"seq":req.seq,"status":status,"headers":headers,"body":STANDARD.encode(&bytes)}),
        bytes.len(),
    ))
}

#[cfg(test)]
mod boundary {
    use super::*;
    #[test]
    fn only_public_dns_and_confirmed_same_origin_submissions() {
        for url in [
            "file:///tmp/test",
            "http://localhost/",
            "https://app.local/",
            "http://127.0.0.1",
            "https://[::1]/",
            "http://example.org:8085/",
            "https://name@example.org",
            "http://127.1",
            "http://2130706433/",
            "data:text/plain,test",
            "https://demo.internal/",
        ] {
            assert!(target(url).is_err(), "{url}");
        }
        assert!(model_url("https://example.org/doc?q=hello"));
        assert!(!model_url("https://example.org/?access_token=test"));
        assert!(!model_url("https://example.org/#session"));
        let req = Request {
            seq: 1,
            url: String::new(),
            method: "POST".into(),
            headers: Default::default(),
            body: None,
        };
        let url = target("https://example.org/submit").unwrap();
        assert!(!authorized(&req, &url, None));
        assert!(!authorized(&req, &url, Some("https://another.example.org")));
        assert!(authorized(&req, &url, Some("https://example.org")));
    }
}
