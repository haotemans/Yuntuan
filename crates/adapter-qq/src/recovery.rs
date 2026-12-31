//! A transport disconnect alone is never evidence of an expired QQ login.
mod webui;
#[cfg(test)]
mod tests;

use crate::{official::OfficialQq, AdapterHandle};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use std::{path::{Path, PathBuf}, time::Duration};
use tracing::{info, warn};
use webui::{Phase, WebUi};
use yuantuan_core::{db, reply_engine::DeliveryUnconfirmed, window};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    uin: String,
    webui_hash: String,
    notify: String,
}

#[derive(Clone)]
pub struct LoginRecovery {
    web: WebUi,
    account: String,
    recipient: String,
    official: OfficialQq,
    onebot: AdapterHandle,
    db_path: PathBuf,
    key: String,
}

#[derive(Default)]
struct Observations {
    last: Option<Phase>,
    count: u8,
}

impl Observations {
    fn record(&mut self, phase: Phase) -> u8 {
        self.count = if self.last == Some(phase) { self.count.saturating_add(1) } else { 1 };
        self.last = Some(phase);
        self.count
    }
}

impl LoginRecovery {
    /// The optional file is mounted read-only, outside the dashboard and the data directory.
    pub fn load(
        path: &Path,
        db_path: PathBuf,
        onebot: AdapterHandle,
        official: OfficialQq,
    ) -> Result<Option<Self>> {
        let meta = match path.symlink_metadata() {
            Ok(meta) => meta,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        ensure!(meta.is_file() && meta.len() <= 4096, "NapCat 恢复配置文件无效");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            ensure!(meta.permissions().mode() & 0o077 == 0, "NapCat 恢复配置仅允许所有者读取");
        }
        let settings: Settings = serde_json::from_slice(&std::fs::read(path)?)
            .map_err(|_| anyhow::anyhow!("NapCat 恢复配置格式无效"))?;
        let uin = settings.uin.parse::<u64>().context("NapCat 账号应为数字")?;
        ensure!(uin > 0 && uin.to_string() == settings.uin, "NapCat 账号无效");
        official.login_alert_target(&settings.notify)?;
        Ok(Some(Self {
            web: WebUi::new(settings.webui_hash)?,
            account: settings.uin,
            recipient: settings.notify,
            official,
            onebot,
            db_path,
            key: format!("napcat_login:v1:{uin}"),
        }))
    }

    pub fn spawn(&self) -> tokio::task::JoinHandle<()> {
        let mut monitor = self.clone();
        tokio::spawn(async move {
            let mut observations = Observations::default();
            let mut failed = false;
            let mut timer = tokio::time::interval(Duration::from_secs(30));
            timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                timer.tick().await;
                match monitor.check(&mut observations, window::now()).await {
                    Ok(()) => {
                        if failed {
                            info!("NapCat 登录状态检查已恢复");
                            failed = false;
                        }
                    }
                    Err(error) => {
                        observations = Observations::default();
                        if !failed {
                            warn!(%error, "NapCat 登录检查失败，不推断为需要扫码");
                            failed = true;
                        }
                    }
                }
            }
        })
    }

    async fn check(&mut self, observations: &mut Observations, now: i64) -> Result<()> {
        let phase = self.web.phase().await?;
        let count = observations.record(phase);
        if self.onebot.is_connected() {
            ensure!(self.onebot.self_qq().to_string() == self.account, "OneBot 账号与恢复配置不匹配");
        }
        if phase == Phase::Online {
            if count == 1 || count == 3 {
                self.web.verify_online(&self.account).await?;
                if count == 1 {
                    info!("NapCat 登录检查已确认绑定账号在线");
                } else {
                    // Require a stable recovery before permitting another notification.
                    let mut db = db::connect(&self.db_path).await?;
                    sqlx::query("DELETE FROM state_kv WHERE key=?")
                        .bind(&self.key).execute(&mut *db).await?;
                }
            }
            return Ok(());
        }
        if phase == Phase::Busy || count < 3 {
            return Ok(());
        }

        let previous: Option<(String, i64)> = {
            let mut db = db::connect(&self.db_path).await?;
            sqlx::query_as("SELECT value,updated_at FROM state_kv WHERE key=?")
                .bind(&self.key).fetch_optional(&mut *db).await?
        };
        let (expected, retry) = match previous.as_ref() {
            None => {
                let quick = self.web.can_login(&self.account).await?;
                if quick {
                    // Recheck after fetching the list, in case the user has already scanned.
                    if self.web.phase().await? == phase && self.claim(None, "quick", now).await? {
                        info!("NapCat 持续未登录，尝试一次已绑定账号的快速登录");
                        if let Err(error) = self.web.quick_login(&self.account).await {
                            warn!(%error, "NapCat 快速登录未获确认，等待实际登录状态");
                        }
                    }
                    return Ok(());
                }
                (None, false)
            }
            Some((state, at)) if state == "quick" && now.saturating_sub(*at) >= 60 => {
                (Some("quick"), false)
            }
            Some((state, at)) if state == "retry" && now.saturating_sub(*at) >= 300 => {
                (Some("retry"), true)
            }
            _ => return Ok(()),
        };
        if phase != Phase::WaitingForScan {
            return Ok(());
        }
        self.web.verify_target(&self.account).await?;
        if self.web.phase().await? != Phase::WaitingForScan {
            return Ok(());
        }
        // A crash or an ambiguous HTTP result must not cause duplicate private messages.
        if !self.claim(expected, "sending", now).await? {
            return Ok(());
        }
        let outcome = match self.official.notify_login_required(&self.recipient).await {
            Ok(()) => {
                info!("QQ 官方 Bot 已返回 NapCat 扫码提醒回执");
                "sent"
            }
            Err(error) if error.is::<DeliveryUnconfirmed>() => {
                warn!("NapCat 扫码提醒送达待确认，不再重复发送");
                "uncertain"
            }
            Err(error) => {
                warn!(%error, retry, "QQ 官方 Bot 未接受 NapCat 扫码提醒");
                if retry { "failed" } else { "retry" }
            }
        };
        self.claim(Some("sending"), outcome, now).await?;
        Ok(())
    }

    /// Persist intent before network I/O, with no transaction held across an HTTP request.
    async fn claim(&self, old: Option<&str>, value: &str, now: i64) -> Result<bool> {
        let mut db = db::connect(&self.db_path).await?;
        let changed = match old {
            None => sqlx::query("INSERT OR IGNORE INTO state_kv(key,value,updated_at) VALUES(?,?,?)")
                .bind(&self.key).bind(value).bind(now).execute(&mut *db).await?,
            Some(previous) => sqlx::query("UPDATE state_kv SET value=?,updated_at=? WHERE key=? AND value=?")
                .bind(value).bind(now).bind(&self.key).bind(previous).execute(&mut *db).await?,
        };
        Ok(changed.rows_affected() == 1)
    }
}
