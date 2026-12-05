//! Bounded sources. Every HTTPS redirect is resolved and pinned to public addresses.
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Url};
use serde::Deserialize;
use std::{
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    time::Duration,
};
pub const MAX_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub url: Option<String>,
    /// Relative to the dedicated extensions-inbox, never an arbitrary server path.
    pub local: Option<String>,
    pub filename: Option<String>,
    pub content_base64: Option<String>,
    pub sha256: Option<String>,
}
pub fn filename(name: &str) -> Result<()> {
    ensure!(
        !name.is_empty()
            && name.len() <= 160
            && !name.starts_with('.')
            && !name.contains(['/', '\\'])
            && !name.chars().any(char::is_control),
        "文件名无效"
    );
    Ok(())
}
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            !v.is_private()
                && !v.is_loopback()
                && !v.is_link_local()
                && !v.is_multicast()
                && !v.is_unspecified()
                && !v.is_broadcast()
                && !v.is_documentation()
                && v.octets()[0] != 0
                && v.octets()[0] < 224
                && !(v.octets()[0] == 100 && (64..=127).contains(&v.octets()[1]))
                && !(v.octets()[0] == 198 && [18, 19].contains(&v.octets()[1]))
        }
        IpAddr::V6(v) => v
            .to_ipv4_mapped()
            .map(|v| public(IpAddr::V4(v)))
            .unwrap_or_else(|| {
                !v.is_loopback()
                    && !v.is_unspecified()
                    && !v.is_multicast()
                    && (v.segments()[0] & 0xe000 == 0x2000)
                    && v.segments()[0] != 0x2001
            }),
    }
}
fn normalize(value: &str) -> Result<Url> {
    ensure!(value.len() <= 4096, "下载地址过长");
    let mut url = Url::parse(value).context("下载地址无效")?;
    ensure!(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port_or_known_default() == Some(443)
            && url.fragment().is_none(),
        "只支持不含凭据的HTTPS下载地址"
    );
    if url.host_str() == Some("github.com") && url.path().contains("/blob/") {
        url.set_host(Some("raw.githubusercontent.com"))?;
        let path = url.path().replacen("/blob/", "/", 1);
        url.set_path(&path);
    } else if url.host_str() == Some("github.com") {
        let parts: Vec<_> = url.path().trim_matches('/').split('/').collect();
        if parts.len() == 2 && parts.iter().all(|p| !p.is_empty()) {
            let path = format!(
                "/{}/{}/archive/HEAD.tar.gz",
                parts[0],
                parts[1].trim_end_matches(".git")
            );
            url.set_path(&path);
        }
    }
    Ok(url)
}
async fn download(value: &str) -> Result<(Vec<u8>, String, String)> {
    let mut url = normalize(value)?;
    // GitHub codeload redirects lose the archive suffix in their URL path.
    let requested_name = url
        .path_segments()
        .and_then(|mut p| p.next_back())
        .unwrap_or("")
        .to_owned();
    for _ in 0..6 {
        let host = url.host_str().context("下载地址缺少主机")?.to_string();
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 443))
            .await?
            .collect();
        ensure!(
            !addrs.is_empty() && addrs.iter().all(|a| public(a.ip())),
            "下载目标必须是公网地址"
        );
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(45))
            .resolve_to_addrs(&host, &addrs)
            .build()?;
        let mut response = client.get(url.clone()).send().await.context("下载失败")?;
        if response.status().is_redirection() {
            let target = response
                .headers()
                .get("location")
                .context("下载重定向缺少地址")?
                .to_str()?;
            url = normalize(url.join(target)?.as_str())?;
            continue;
        }
        ensure!(
            response.status().is_success(),
            "下载未成功：HTTP {}",
            response.status().as_u16()
        );
        ensure!(
            response.content_length().unwrap_or(0) <= MAX_BYTES as u64,
            "下载超过32MiB"
        );
        let name = response
            .headers()
            .get("content-disposition")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| {
                v.split(';').find_map(|p| {
                    p.trim()
                        .strip_prefix("filename=")
                        .map(|s| s.trim_matches('"').to_string())
                })
            })
            .unwrap_or_else(|| requested_name.clone());
        let mut data = vec![];
        while let Some(chunk) = response.chunk().await? {
            ensure!(data.len() + chunk.len() <= MAX_BYTES, "下载超过32MiB");
            data.extend_from_slice(&chunk);
        }
        // Signed download queries never enter inventory or model output.
        url.set_query(None);
        return Ok((data, name, url.to_string()));
    }
    anyhow::bail!("下载重定向过多")
}
pub async fn resolve(source: Source, inbox: &Path) -> Result<(Vec<u8>, String, String)> {
    ensure!(
        [
            source.url.is_some(),
            source.local.is_some(),
            source.content_base64.is_some()
        ]
        .into_iter()
        .filter(|b| *b)
        .count()
            == 1,
        "请选择一个来源：上传内容、本地inbox文件或HTTPS链接"
    );
    let (data, mut name, origin) = if let Some(url) = source.url {
        download(&url).await?
    } else if let Some(local) = source.local {
        let path = PathBuf::from(&local);
        ensure!(
            !path.is_absolute()
                && path
                    .components()
                    .all(|p| matches!(p, std::path::Component::Normal(_))),
            "本地文件必须位于extensions-inbox内"
        );
        let root = tokio::fs::canonicalize(inbox)
            .await
            .context("请先把文件放入data/extensions-inbox")?;
        let resolved = tokio::fs::canonicalize(root.join(path)).await?;
        ensure!(resolved.starts_with(&root), "本地文件越界");
        ensure!(
            tokio::fs::metadata(&resolved).await?.len() <= MAX_BYTES as u64,
            "文件超过32MiB"
        );
        let data = tokio::fs::read(&resolved).await?;
        let name = resolved
            .file_name()
            .context("文件名无效")?
            .to_string_lossy()
            .into_owned();
        (data, name, format!("inbox:{local}"))
    } else {
        let content = source.content_base64.unwrap();
        ensure!(content.len() <= MAX_BYTES.div_ceil(3) * 4, "上传超过32MiB");
        (
            STANDARD.decode(content).context("上传内容编码无效")?,
            String::new(),
            "upload".into(),
        )
    };
    if let Some(value) = source.filename {
        name = value;
    }
    filename(&name)?;
    ensure!(
        !data.is_empty() && data.len() <= MAX_BYTES,
        "文件为空或超过32MiB"
    );
    if let Some(expected) = source.sha256 {
        use sha2::{Digest, Sha256};
        ensure!(
            expected.eq_ignore_ascii_case(&format!("{:x}", Sha256::digest(&data))),
            "SHA256不匹配"
        );
    }
    Ok((data, name, origin))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn denies_private_destinations_and_unsafe_urls() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fd00::1",
        ] {
            assert!(!public(ip.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert!(normalize("http://example.org/file").is_err());
        assert!(normalize("https://user:secret@example.org/file").is_err());
        assert_eq!(
            normalize("https://github.com/a/b/blob/main/SKILL.md")
                .unwrap()
                .as_str(),
            "https://raw.githubusercontent.com/a/b/main/SKILL.md"
        );
        assert_eq!(
            normalize("https://github.com/a/b").unwrap().as_str(),
            "https://github.com/a/b/archive/HEAD.tar.gz"
        );
    }
}
