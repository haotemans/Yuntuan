//! WebUI 共享状态：db 路径、内存 session 表、启动时刻，以及装配层注入的 Extras。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use yuantuan_core::llm::LlmGateway;

pub const SESSION_TTL: Duration = Duration::from_secs(24 * 3600);

pub type ConfigHotApplyHook =
    Arc<dyn Fn(&toml::Value, &mut Vec<String>, &mut Vec<String>) + Send + Sync>;

/// 渠道相关的配置校验与重启提示：由装配层注入，WebUI 不依赖任何具体渠道类型。
/// 参数为（待写回配置、原磁盘配置、需重启提示列表），返回错误信息即拒绝写入。
pub type ConfigValidator = Arc<
    dyn Fn(&serde_json::Value, &serde_json::Value, &mut Vec<String>) -> Result<(), String>
        + Send
        + Sync,
>;

/// 装配层注入（main 组装；测试自行构造）
#[derive(Clone)]
pub struct Extras {
    pub owner_auth: crate::OwnerAuth,
    pub extensions: Option<Arc<yuantuan_core::extensions::Extensions>>,
    pub management:Option<Arc<yuantuan_core::management::Management>>,
    pub sandbox: yuantuan_core::tools::sandbox::SandboxConfig,
    pub browser: Option<Arc<yuantuan_core::tools::sandbox::browser::Browser>>,
    pub account_owner: Option<u64>,
    pub bash_probe_lock: Arc<tokio::sync::Mutex<()>>,
    pub runtime_logs: yuantuan_core::runtime_logs::RuntimeLogs,
    pub supervisor: yuantuan_core::supervisor::Supervisor,
    /// Event Bus（/ws 全量推送）
    pub bus: yuantuan_core::event::EventBus,
    /// LLM 共享槽（config 写回后整体换槽 → 组件级热应用）
    pub llm_slot: Arc<RwLock<Option<Arc<LlmGateway>>>>,
    /// Prefilter 阈值共享槽（含 Decision 成本闸）
    pub prefilter_slot: Arc<RwLock<yuantuan_core::prefilter::Config>>,
    /// 回复形态参数共享槽
    pub reply_slot: yuantuan_core::reply_engine::SharedReplyCfg,
    /// 上下文预算共享槽
    pub ctx_slot: yuantuan_core::context_builder::SharedContextCfg,
    /// 偷表情包开关共享槽
    pub steal_slot: yuantuan_core::meme::SharedSteal,
    /// 夜间归纳调度器句柄（[consolidation] 写回后取消旧定时器按新配置重建）
    pub consolidation: Arc<Mutex<Option<tokio::task::JoinHandle<()>>>>,
    /// self QQ 号共享原子（重建归纳调度器需要注入）
    pub self_qq: Arc<std::sync::atomic::AtomicU64>,
    /// adapter 连接状态探针（断连 >30s 视为离线，由装配侧换算好）
    pub adapter_connected: Arc<dyn Fn() -> bool + Send + Sync>,
    pub platform_status: Arc<dyn Fn() -> Vec<yuantuan_core::platform::PlatformStatus> + Send + Sync>,
    pub avatar_resolver: Option<yuantuan_core::memory::AvatarResolver>,
    /// 平台或外围适配器注册的配置热应用钩子
    pub config_hooks: Vec<ConfigHotApplyHook>,
    /// 平台或外围适配器注册的配置校验器（含需重启提示）
    pub config_validators: Vec<ConfigValidator>,
    /// 备份配置共享槽（面板写回后热应用，每日调度器每轮循环 read）
    pub backup_cfg: yuantuan_core::backup::SharedBackupCfg,
    /// 工具注册表（Plugins 面板列出哪些插件被实际加载）
    pub tools_registry: yuantuan_core::tools::Registry,
    /// Skill 注册表（Plugins 面板列出每个插件提供哪些 Skills；Decision 模型看到这些描述）
    pub skill_registry: yuantuan_core::skills::SkillRegistry,
    /// MCP 客户端管理器（Phase 3）：面板查询 server 列表与状态
    pub plugin_manager: Option<Arc<yuantuan_core::plugins::PluginManager>>,
    pub mcp_manager: Option<std::sync::Arc<yuantuan_core::mcp::McpManager>>,
    /// 当前情绪（与 Decision 写回共享的同一实例）
    pub mood: yuantuan_core::state::MoodState,
    /// Q52 per-chat mpsc 容量热应用槽（G008）
    pub per_chat_cap: yuantuan_core::bot::SharedPerChatCap,
    /// SelfMsgIds 实例引用（G008 热应用 set_cap）
    pub self_ids: yuantuan_core::prefilter::SelfMsgIds,
    pub config_path: PathBuf,
    pub providers_path: PathBuf,
    /// Web 聊天渠道适配器（None 时 /api/chat/* 返回未接入）
    pub web_chat: Option<yuantuan_adapter_webchat::WebChat>,
}

impl Extras {
    /// 测试装配：全部槽取默认值，归纳句柄空，self_qq 为 0
    pub fn for_test(config_path: PathBuf, providers_path: PathBuf) -> Self {
        Self {
            owner_auth: Default::default(),
            extensions: None,
            management:None,
            sandbox: Default::default(),
            browser: None,
            account_owner: None,
            bash_probe_lock: Arc::new(tokio::sync::Mutex::new(())),
            runtime_logs: Default::default(),
            supervisor: Default::default(),
            bus: yuantuan_core::event::EventBus::new(64),
            llm_slot: Arc::new(RwLock::new(None)),
            prefilter_slot: Arc::new(RwLock::new(yuantuan_core::prefilter::Config::default())),
            reply_slot: Arc::new(RwLock::new(yuantuan_core::reply_engine::ReplyCfg::default())),
            ctx_slot: Arc::new(RwLock::new(
                yuantuan_core::context_builder::ContextCfg::default(),
            )),
            steal_slot: Arc::new(RwLock::new(true)),
            consolidation: Arc::new(Mutex::new(None)),
            self_qq: Arc::new(std::sync::atomic::AtomicU64::new(0)),
            adapter_connected: Arc::new(|| false),
            platform_status: Arc::new(Vec::new),
            avatar_resolver: None,
            config_hooks: Vec::new(),
            config_validators: Vec::new(),
            backup_cfg: yuantuan_core::backup::shared_backup_cfg(),
            tools_registry: yuantuan_core::tools::Registry::new(),
            skill_registry: yuantuan_core::skills::SkillRegistry::new(),
            plugin_manager: None,
            mcp_manager: None,
            mood: yuantuan_core::state::MoodState::default(),
            per_chat_cap: Arc::new(RwLock::new(32)),
            self_ids: yuantuan_core::prefilter::SelfMsgIds::default(),
            config_path,
            providers_path,
            web_chat: None,
        }
    }
}

struct Session {
    expires: Instant,
    via_qq: bool,
}

#[derive(Clone)]
pub struct AppState {
    pub(crate) config_lock: Arc<tokio::sync::Mutex<()>>,
    pub(crate) login_codes: Arc<Mutex<crate::qq_login::Codes>>,
    pub db_path: PathBuf,
    // Hold the shared pool for the lifetime of the server, without reserving a connection.
    _database: Option<Arc<yuantuan_core::db::Database>>,
    /// data/memes 根（由 db_path 推导）
    pub memes_dir: PathBuf,
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    pub started: Instant,
    pub extras: Extras,
    pub(crate) douyin_auth: crate::douyin_auth::AuthState,
    pub(crate) connector_auth: crate::connector_auth::AuthState,
}

impl AppState {
    pub fn new(db_path: PathBuf, extras: Extras) -> Self {
        let memes_dir = db_path
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join("memes");
        Self {
            config_lock: Default::default(),
            login_codes: Default::default(),
            _database: yuantuan_core::db::database(&db_path).ok(),
            db_path,
            memes_dir,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            started: Instant::now(),
            extras,
            connector_auth: Default::default(),
            douyin_auth: Default::default(),
        }
    }

    pub async fn open_db(&self) -> anyhow::Result<yuantuan_core::db::Connection> {
        yuantuan_core::db::connect(&self.db_path).await
    }

    pub fn issue_session(&self, token: String) {
        self.register_session(token, false);
    }

    pub(crate) fn register_session(&self, token: String, via_qq: bool) {
        let mut guard = self.sessions.lock().unwrap();
        // 顺手清理过期 session
        guard.retain(|_, session| session.expires > Instant::now());
        guard.insert(token, Session { expires: Instant::now() + SESSION_TTL, via_qq });
    }

    pub(crate) fn revoke_qq_sessions(&self) {
        self.sessions.lock().unwrap().retain(|_, session| !session.via_qq);
    }

    pub fn valid_session(&self, token: &str) -> bool {
        let mut guard = self.sessions.lock().unwrap();
        match guard.get(token) {
            Some(session) if session.expires > Instant::now() => true,
            Some(_) => {
                guard.remove(token);
                false
            }
            None => false,
        }
    }
}
