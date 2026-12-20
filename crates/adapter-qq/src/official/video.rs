//! QQ group/C2C MP4 upload, following tencent-connect/qqbot-nodejs media-chunked.
use super::OfficialQq;
use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use md5::{Digest, Md5};
use reqwest::Url;
use serde::Deserialize;
use serde_json::{json, Value};
use sha1::Sha1;
use std::time::Duration;
use tokio::{fs::File, io::{AsyncReadExt, AsyncSeekExt}};

use yuantuan_plugin_api::platform::qq::{MAX_VIDEO_BYTES as MAX_VIDEO, VIDEO_CHUNK_THRESHOLD as CHUNK_THRESHOLD};
// Exact prefix length used by the QQ SDK for md5_10m.
const PREFIX_LEN: usize = 10_002_432;

pub(super) struct Video {
    file: File,
    size: usize,
}

#[derive(Deserialize)]
struct Plan {
    upload_id: String,
    #[serde(deserialize_with = "positive_integer")]
    block_size: usize,
    parts: Vec<Part>,
}

#[derive(Deserialize)]
struct Part {
    #[serde(deserialize_with = "positive_integer")]
    index: usize,
    presigned_url: String,
}

// QQ may encode integer fields as decimal strings, including single-part plans.
fn positive_integer<'de, D: serde::Deserializer<'de>>(d: D) -> Result<usize, D::Error> {
    let n = match Value::deserialize(d)? {
        Value::Number(n) => n.as_u64().and_then(|v| usize::try_from(v).ok()),
        Value::String(s) if s.bytes().all(|c| c.is_ascii_digit()) => s.parse().ok(),
        _ => None,
    };
    n.filter(|v| *v > 0).ok_or_else(|| serde::de::Error::custom("expected a positive integer"))
}

#[test]
fn accepts_real_group_plan_and_rejects_malformed_lengths() {
    let mut response = json!({
        "upload_id":"test", "block_size":"24311902",
        "parts":[{"index":1,"block_size":"24311902",
            "presigned_url":"https://example.cos.accelerate.myqcloud.com/test"}],
        "upload_config":{"concurrency":1}
    });
    for value in [json!("24311902"), json!(24311902)] {
        response["block_size"] = value;
        let plan: Plan = serde_json::from_value(response.clone()).unwrap();
        assert_eq!(plan.urls(24_311_902).unwrap().len(), 1);
        assert!(plan.urls(24_311_903).is_err());
    }
    for value in [json!(0), json!(""), json!("0"), json!("-1"), json!("3.5"), json!(1.5),
        json!("18446744073709551616"), Value::Null] {
        response["block_size"] = value;
        assert!(serde_json::from_value::<Plan>(response.clone()).is_err());
    }
}

impl Video {
    pub(super) async fn prepare(mut file: File) -> Result<Self> {
        let size = usize::try_from(file.metadata().await?.len())?;
        ensure!((12..=MAX_VIDEO).contains(&size), "QQ 视频无效或超过100MiB");
        let mut header = [0; 12];
        file.read_exact(&mut header).await?;
        ensure!(&header[4..8] == b"ftyp", "QQ 视频须为 MP4");
        file.rewind().await?;
        Ok(Self { file, size })
    }

    /// Small files use the inline /files form. Larger videos are read twice from
    /// the same handle, keeping only the current part in memory during transfer.
    pub(super) async fn upload_body(
        mut self,
        qq: &OfficialQq,
        target: &str,
        token: &str,
    ) -> Result<Value> {
        if self.size < CHUNK_THRESHOLD {
            let mut bytes = vec![0; self.size];
            self.file.read_exact(&mut bytes).await?;
            return Ok(json!({"file_type":2,"file_data":STANDARD.encode(bytes),"srv_send_msg":false}));
        }

        let metadata = self.metadata().await?;
        let response = qq.upload_post(target, "upload_prepare", token, metadata).await?;
        let plan: Plan = serde_json::from_value(response).context("QQ 视频分片计划无效")?;
        let urls = plan.urls(self.size)?;
        let mut remaining = self.size;
        for (i, url) in urls.into_iter().enumerate() {
            let len = remaining.min(plan.block_size);
            let mut bytes = vec![0; len];
            self.file.read_exact(&mut bytes).await?;
            let md5 = format!("{:x}", Md5::digest(&bytes));
            // COS uses the signed URL only. Do not forward bot headers or log the URL.
            let result = qq.0.http.put(url)
                .timeout(Duration::from_secs(120))
                .body(bytes)
                .send()
                .await
                .map_err(|_| anyhow::anyhow!("QQ 视频分片上传失败"))?;
            ensure!(result.status().is_success(), "QQ 视频分片上传失败（HTTP {}）", result.status());
            qq.upload_post(target, "upload_part_finish", token, json!({
                "upload_id": plan.upload_id, "part_index": i + 1, "block_size": len, "md5": md5,
            })).await?;
            remaining -= len;
        }
        Ok(json!({"upload_id":plan.upload_id}))
    }

    async fn metadata(&mut self) -> Result<Value> {
        let mut md5 = Md5::new();
        let mut prefix = Md5::new();
        let mut sha1 = Sha1::new();
        let mut buf = vec![0; 128 * 1024];
        let mut offset = 0;
        while offset < self.size {
            let len = buf.len().min(self.size - offset);
            self.file.read_exact(&mut buf[..len]).await?;
            md5.update(&buf[..len]);
            sha1.update(&buf[..len]);
            prefix.update(&buf[..len.min(PREFIX_LEN.saturating_sub(offset))]);
            offset += len;
        }
        self.file.rewind().await?;
        Ok(json!({
            "file_type":2, "file_name":"video.mp4", "file_size":self.size,
            "md5":format!("{:x}",md5.finalize()), "sha1":format!("{:x}",sha1.finalize()),
            "md5_10m":format!("{:x}",prefix.finalize()),
        }))
    }
}

impl Plan {
    fn urls(&self, size: usize) -> Result<Vec<Url>> {
        ensure!(
            !self.upload_id.trim().is_empty() && self.block_size > 0
                && self.parts.len() == size.div_ceil(self.block_size),
            "QQ 视频分片数量无效"
        );
        let mut parts = self.parts.iter().collect::<Vec<_>>();
        parts.sort_unstable_by_key(|part| part.index);
        parts.into_iter().enumerate().map(|(i, part)| {
            ensure!(part.index == i + 1, "QQ 视频分片编号无效");
            let url = Url::parse(&part.presigned_url).context("QQ 视频分片地址无效")?;
            let allowed = url.scheme() == "https" && url.username().is_empty()
                && url.password().is_none() && url.port().is_none()
                && url.domain().is_some_and(|host| host.ends_with(".myqcloud.com"));
            #[cfg(test)]
            let allowed = allowed || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1"));
            ensure!(allowed, "QQ 视频分片地址不受信任");
            Ok(url)
        }).collect()
    }
}
