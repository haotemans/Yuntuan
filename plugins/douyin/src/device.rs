//! The official Linux SDK needs a stable machine-id even inside a container.
//! Never overwrite an OS identity or copy the host's hardware identity.
use anyhow::{ensure, Context, Result};
use std::{io::ErrorKind, path::Path};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

async fn valid(path: &Path) -> bool {
    let Ok(file) = tokio::fs::File::open(path).await else {
        return false;
    };
    let mut bytes = vec![];
    if file.take(65).read_to_end(&mut bytes).await.is_err() {
        return false;
    }
    std::str::from_utf8(&bytes).ok().is_some_and(|s| {
        let s = s.trim();
        s.len() == 32 && s.bytes().all(|c| c.is_ascii_hexdigit())
    })
}
pub(super) async fn prepare(auth: &Path) -> Result<()> {
    prepare_at(
        auth,
        Path::new("/etc/machine-id"),
        Path::new("/var/lib/dbus/machine-id"),
    )
    .await
}
async fn prepare_at(auth: &Path, system: &Path, fallback: &Path) -> Result<()> {
    if valid(system).await || valid(fallback).await {
        return Ok(());
    }
    let persistent = auth.join("machine-id");
    if !valid(&persistent).await {
        let mut random = [0u8; 16];
        tokio::fs::File::open("/dev/urandom")
            .await?
            .read_exact(&mut random)
            .await?;
        let id: String = random.iter().map(|b| format!("{b:02x}")).collect();
        use std::os::unix::fs::OpenOptionsExt;
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&persistent)
        {
            Ok(file) => {
                let mut file = tokio::fs::File::from_std(file);
                file.write_all(format!("{id}\n").as_bytes()).await?;
                file.sync_all().await?;
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e).context("无法保存抖音设备标识"),
        }
        ensure!(
            valid(&persistent).await,
            "抖音专用 machine-id 已存在但无效，请管理员检查；未覆盖旧标识"
        );
    }
    match tokio::fs::symlink(&persistent,fallback).await {
        Ok(())=>{},
        Err(e) if e.kind()==ErrorKind::AlreadyExists=>{},
        Err(_)=>anyhow::bail!("抖音设备SDK需要有效 machine-id；请使用更新后的云团容器运行时，或由管理员配置系统设备标识"),
    }
    ensure!(
        valid(fallback).await,
        "系统 machine-id 无效；未覆盖现有文件，请管理员检查运行环境"
    );
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn container_identity_survives_link_recreation_and_never_overwrites_os_id() {
        let root = std::env::temp_dir().join(format!(
            "douyin-device-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        tokio::fs::create_dir_all(&root).await.unwrap();
        let system = root.join("system-id");
        let link = root.join("dbus-id");
        prepare_at(&root, &system, &link).await.unwrap();
        let id = tokio::fs::read(&link).await.unwrap();
        assert_eq!(id.len(), 33);
        tokio::fs::remove_file(&link).await.unwrap();
        prepare_at(&root, &system, &link).await.unwrap();
        assert_eq!(id, tokio::fs::read(&link).await.unwrap());
        tokio::fs::write(&system, "0123456789abcdef0123456789abcdef\n")
            .await
            .unwrap();
        prepare_at(&root, &system, &link).await.unwrap();
        assert_eq!(id, tokio::fs::read(root.join("machine-id")).await.unwrap());
        tokio::fs::remove_file(&system).await.unwrap();
        tokio::fs::remove_file(&link).await.unwrap();
        tokio::fs::write(&link, b"invalid-existing").await.unwrap();
        assert!(prepare_at(&root, &system, &link).await.is_err());
        assert_eq!(tokio::fs::read(&link).await.unwrap(), b"invalid-existing");
        assert!(root.starts_with(std::env::temp_dir()));
        tokio::fs::remove_dir_all(root).await.unwrap();
    }
}
