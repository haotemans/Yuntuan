//! Session-bound Douyin QR onboarding. GET status never polls the provider.
use crate::AppState;
use anyhow::{ensure, Context};
use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use rand::{distr::Alphanumeric, Rng};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use yuantuan_plugin_douyin::auth::{Login, Runtime};

type Error = (StatusCode, Json<Value>);
fn bad(message: impl ToString) -> Error {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"error":message.to_string()})),
    )
}
#[derive(Clone, Default)]
pub(crate) struct AuthState(Arc<Mutex<Option<Job>>>);
struct Job {
    id: String,
    owner: String,
    phase: &'static str,
    message: String,
    expires: Instant,
    next_check: Instant,
    runtime: Option<Runtime>,
    png: Vec<u8>,
}
impl Job {
    fn view(&self) -> Value {
        json!({"phase":self.phase,"message":self.message,"expires_in":self.expires.saturating_duration_since(Instant::now()).as_secs(),"retry_after_seconds":self.next_check.saturating_duration_since(Instant::now()).as_millis().div_ceil(1000) as u64,"qr_id":if self.phase=="waiting" {Some(&self.id)} else {None}})
    }
}
impl AuthState {
    fn reserve(&self, owner: String) -> anyhow::Result<String> {
        let mut jobs = self.0.lock().unwrap();
        if let Some(j) = jobs.as_ref().filter(|j| j.expires > Instant::now()) {
            ensure!(
                !matches!(j.phase, "preparing" | "connecting")
                    && (j.owner == owner || j.phase != "waiting"),
                "已有管理会话正在连接抖音，请等待完成或过期"
            );
        }
        let id: String = rand::rng()
            .sample_iter(Alphanumeric)
            .take(32)
            .map(char::from)
            .collect();
        *jobs = Some(Job {
            id: id.clone(),
            owner,
            phase: "preparing",
            message: "正在检查官方 CLI 并准备扫码登录".into(),
            expires: Instant::now() + Duration::from_secs(600),
            next_check: Instant::now(),
            runtime: None,
            png: vec![],
        });
        Ok(id)
    }
    fn finish(&self, id: &str, runtime: Option<Runtime>, result: anyhow::Result<Login>) {
        let mut jobs = self.0.lock().unwrap();
        let Some(j) = jobs.as_mut().filter(|j| j.id == id) else {
            return;
        };
        j.runtime = runtime;
        j.png.clear();
        match result {
            Ok(Login::Authorized) => {
                j.phase = "connected";
                j.message = "抖音本地授权已保存并启用；作品、收藏权限需以实际查询回执为准".into();
                j.expires = Instant::now() + Duration::from_secs(600);
                j.runtime = None;
            }
            Ok(Login::Pending {
                png,
                expires_in,
                retry_after,
            }) => {
                j.phase = "waiting";
                j.message = "请用抖音扫一扫，确认授权后点击「已扫码，检查登录」".into();
                j.png = png;
                j.expires = Instant::now() + Duration::from_secs(expires_in);
                j.next_check = Instant::now() + Duration::from_secs(retry_after);
            }
            Err(e) => {
                j.phase = "error";
                j.message = e.to_string();
                j.runtime = None;
                j.expires = Instant::now() + Duration::from_secs(600);
            }
        }
    }
    fn view(&self, owner: &str) -> Value {
        let mut jobs = self.0.lock().unwrap();
        if jobs.as_ref().is_some_and(|j| j.expires <= Instant::now()) {
            *jobs = None;
        }
        match jobs.as_ref() {
            Some(j) if j.owner == owner => j.view(),
            Some(j) if matches!(j.phase, "waiting" | "preparing" | "connecting") => {
                json!({"phase":"occupied","message":"另一个管理会话正在连接抖音，请等待完成或过期"})
            }
            _ => json!({"phase":"idle","message":"尚未发起扫码登录，或上一二维码已过期"}),
        }
    }
    fn take_complete(&self, owner: &str) -> anyhow::Result<(String, Runtime)> {
        let mut jobs = self.0.lock().unwrap();
        let j = jobs
            .as_mut()
            .filter(|j| j.owner == owner && j.phase == "waiting" && j.expires > Instant::now())
            .context("二维码已过期或不是当前会话，请重新发起登录")?;
        ensure!(j.next_check <= Instant::now(), "请稍候再检查扫码结果");
        let runtime = j.runtime.clone().context("抖音授权组件尚未就绪")?;
        j.phase = "connecting";
        j.message = "正在检查本次扫码结果".into();
        j.png.clear();
        j.expires = Instant::now() + Duration::from_secs(240);
        Ok((j.id.clone(), runtime))
    }
    fn png(&self, owner: &str, id: &str) -> anyhow::Result<Vec<u8>> {
        let jobs = self.0.lock().unwrap();
        let j = jobs
            .as_ref()
            .filter(|j| {
                j.owner == owner && j.id == id && j.phase == "waiting" && j.expires > Instant::now()
            })
            .context("二维码已过期或不可访问")?;
        Ok(j.png.clone())
    }
}
fn owner(headers: &HeaderMap) -> Result<String, Error> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| bad("请先登录管理页"))
}
fn plugin(state: &AppState) -> Result<Value, Error> {
    state
        .extras
        .plugin_manager
        .as_ref()
        .ok_or_else(|| bad("插件管理器未启动"))?
        .list()
        .into_iter()
        .find(|p| p["name"] == "douyin")
        .ok_or_else(|| bad("抖音插件未编译安装"))
}
pub async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, Error> {
    plugin(&state)?;
    Ok(Json(state.douyin_auth.view(&owner(&headers)?)))
}
pub async fn qr(
    State(state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    plugin(&state)?;
    let png = state.douyin_auth.png(&owner(&headers)?, &id).map_err(bad)?;
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        png,
    )
        .into_response())
}
pub async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, Error> {
    let config = plugin(&state)?["settings"]["config"].clone();
    let id = state.douyin_auth.reserve(owner(&headers)?).map_err(bad)?;
    tokio::spawn(async move {
        let work = async {
            let auth_default = default_auth_dir(&state.db_path).await?;
            let runtime = Runtime::new(
                config["cli_path"].as_str().unwrap_or(""),
                config["auth_dir"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(auth_default.to_str().context("数据目录无效")?),
            )
            .await?;
            runtime.version().await?;
            let result = runtime.login(false).await?;
            if matches!(result, Login::Authorized) {
                save(&state, &runtime).await?;
            }
            Ok((runtime, result))
        };
        match tokio::time::timeout(Duration::from_secs(230), work).await {
            Ok(Ok((runtime, result))) => state.douyin_auth.finish(&id, Some(runtime), Ok(result)),
            Ok(Err(e)) => state.douyin_auth.finish(&id, None, Err(e)),
            Err(_) => state.douyin_auth.finish(
                &id,
                None,
                Err(anyhow::anyhow!("抖音授权准备超时，请检查网络后重试")),
            ),
        }
    });
    Ok(Json(json!({"phase":"preparing"})))
}
pub async fn complete(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, Error> {
    plugin(&state)?;
    let (id, runtime) = state
        .douyin_auth
        .take_complete(&owner(&headers)?)
        .map_err(bad)?;
    tokio::spawn(async move {
        let work = async {
            let result = runtime.login(true).await?;
            if matches!(result, Login::Authorized) {
                save(&state, &runtime).await?;
            }
            Ok(result)
        };
        let result = tokio::time::timeout(Duration::from_secs(230), work)
            .await
            .unwrap_or_else(|_| {
                Err(anyhow::anyhow!(
                    "抖音扫码检查超时；请检查现有登录状态，不要清空凭据"
                ))
            });
        state.douyin_auth.finish(&id, Some(runtime), result);
    });
    Ok(Json(json!({"phase":"connecting"})))
}
async fn save(state: &AppState, runtime: &Runtime) -> anyhow::Result<()> {
    state
        .extras
        .plugin_manager
        .as_ref()
        .context("插件管理器不可用")?
        .patch_config(
            "douyin",
            runtime.config().as_object().unwrap().clone(),
            Some(true),
        )
        .await
        .map_err(|_| anyhow::anyhow!("抖音授权已保存，但插件配置未应用，请检查插件状态"))
}
async fn default_auth_dir(db: &std::path::Path) -> anyhow::Result<std::path::PathBuf> {
    Ok(
        tokio::fs::canonicalize(db.parent().context("数据目录不可用")?)
            .await
            .context("数据目录不可用")?
            .join("connectors/douyin-private"),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn relative_data_directory_resolves_to_an_absolute_persistent_auth_path() {
        let root = std::path::PathBuf::from(format!(
            "target/test-fixtures/douyin-auth-path-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        tokio::fs::create_dir_all(&root).await.unwrap();
        let expected = tokio::fs::canonicalize(&root)
            .await
            .unwrap()
            .join("connectors/douyin-private");
        let actual = default_auth_dir(&root.join("yuantuan.db")).await.unwrap();
        assert!(actual.is_absolute());
        assert_eq!(actual, expected);
        assert!(root.starts_with("target/test-fixtures"));
        tokio::fs::remove_dir_all(root).await.unwrap();
    }
    #[test]
    fn qr_is_bound_to_owner_job_and_expiry_and_never_exposes_paths() {
        let s = AuthState::default();
        let id = s.reserve("a".into()).unwrap();
        assert!(s.reserve("b".into()).is_err());
        s.finish(
            &id,
            None,
            Ok(Login::Pending {
                png: vec![1, 2, 3],
                expires_in: 60,
                retry_after: 5,
            }),
        );
        assert_eq!(s.view("b")["phase"], "occupied");
        assert!(s.png("b", &id).is_err());
        assert!(s.png("a", "old").is_err());
        assert_eq!(s.png("a", &id).unwrap(), vec![1, 2, 3]);
        assert!(s.take_complete("a").is_err());
        assert!(!s.view("a").to_string().contains("auth_dir"));
        s.finish("old", None, Err(anyhow::anyhow!("stale")));
        assert_eq!(s.view("a")["phase"], "waiting");
        s.0.lock().unwrap().as_mut().unwrap().expires = Instant::now() - Duration::from_secs(1);
        assert!(s.png("a", &id).is_err());
        assert_eq!(s.view("a")["phase"], "idle");
    }
}
