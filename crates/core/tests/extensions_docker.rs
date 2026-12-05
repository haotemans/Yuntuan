//! Real isolated runtime: no external model or account. CI builds the sandbox image.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use std::{
    path::Path,
    sync::{Arc, RwLock},
};
use yuantuan_core::{
    extensions::Extensions,
    plugins::PluginManager,
    skills::SkillRegistry,
    tools::{sandbox::SandboxConfig, Registry},
};
async fn load(root: &Path, namespace: &str) -> (Arc<Extensions>, Arc<PluginManager>) {
    let tools = Registry::new();
    let skills = SkillRegistry::new();
    let service = Extensions::new(
        SandboxConfig {
            enabled: true,
            namespace: namespace.into(),
            ..Default::default()
        },
        root.into(),
        tools.clone(),
        skills.clone(),
    );
    let manager = PluginManager::load(
        vec![service.plugin()],
        root.into(),
        root.join("source"),
        tools,
        skills,
        Arc::new(RwLock::new(None)),
    )
    .await
    .unwrap();
    manager.set_account_owner(Some(42));
    service.attach(&manager);
    (service, manager)
}
#[tokio::test]
#[ignore = "requires Linux Docker and yuantuan-sandbox:local"]
async fn installed_skill_cli_survive_restart_and_failed_update_keeps_previous() {
    let namespace = format!("yt-ext-{:016x}", rand::random::<u64>());
    let root = std::env::temp_dir().join(&namespace);
    std::fs::create_dir(&root).unwrap();
    let (service, manager) = load(&root, &namespace).await;
    let install = |kind: &str, content: &str| json!({"operation":"install","id":kind,"kind":kind,"entrypoint":if kind=="skill" {"SKILL.md"}else{"hello"},"source":{"filename":if kind=="skill" {"SKILL.md"}else{"hello"},"content_base64":STANDARD.encode(content)}});
    let result:anyhow::Result<()>=async {
        assert!(service.inventory()["active"]==true);
        let skill=service.web_action(install("skill","---\nname: test\n---\nUse the CLI for this task.")).await?;
        assert_eq!(skill.data["success"],true,"{:?}",skill.data);
        let cli=service.web_action(install("cli","#!/bin/bash\nset -eu\nif [ \"${1:-}\" = '--version' ]; then echo fixture-1; else echo \"hello $*\"; fi\n")).await?;
        assert_eq!(cli.data["success"],true,"{:?}",cli.data);
        let first=service.inventory()["extensions"]["cli"]["current"]["revision"].clone();
        let bad=service.web_action(install("cli","#!/bin/bash\nexit 7\n")).await?;
        assert_eq!(bad.data["success"],false);
        assert_eq!(service.inventory()["extensions"]["cli"]["current"]["revision"],first);
        manager.shutdown().await;
        let (fresh,manager2)=load(&root,&namespace).await;
        let run=fresh.web_action(json!({"operation":"run","id":"cli","args":["literal;echo INJECTED"]})).await?;
        assert_eq!(run.data["stdout"],"hello literal;echo INJECTED\n");
        let read=fresh.web_action(json!({"operation":"read","id":"skill"})).await?;
        assert!(read.data["instructions"].as_str().unwrap().contains("Use the CLI"));
        let isolation=fresh.web_action(json!({"operation":"exec","id":"skill","command":"test $(id -u) -eq 1000 && test ! -e /app/config.toml && test ! -e /var/run/docker.sock && printf persistent > marker"})).await?;
        assert_eq!(isolation.data["success"],true);
        let persisted=fresh.web_action(json!({"operation":"exec","id":"skill","command":"cat marker"})).await?;
        assert_eq!(persisted.data["stdout"],"persistent");
        let update=fresh.web_action(install("cli","#!/bin/bash\necho fixture-2\n")).await?;
        assert_eq!(update.data["success"],true);
        fresh.web_action(json!({"operation":"rollback","id":"cli"})).await?;
        assert_eq!(fresh.inventory()["extensions"]["cli"]["current"]["revision"],first);
        fresh.web_action(json!({"operation":"disable","id":"cli"})).await?;
        assert!(fresh.web_action(json!({"operation":"run","id":"cli"})).await.is_err());
        manager2.shutdown().await;
        Ok(())
    }.await;
    // Only this test's random namespace, including its rejected staging volume.
    let volumes = tokio::process::Command::new("docker")
        .args([
            "volume",
            "ls",
            "--format",
            "{{.Name}}",
            "--filter",
            &format!("name={namespace}-extension-"),
        ])
        .output()
        .await
        .unwrap();
    for volume in String::from_utf8(volumes.stdout).unwrap().lines() {
        assert!(volume.starts_with(&format!("{namespace}-extension-")));
        assert!(tokio::process::Command::new("docker")
            .args(["volume", "rm", volume])
            .status()
            .await
            .unwrap()
            .success());
    }
    std::fs::remove_dir_all(root).unwrap();
    result.unwrap();
}
