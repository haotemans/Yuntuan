//! Account-bound read tools for the official Douyin Open CLI 1.0.12.
use anyhow::{ensure, Context, Result};
use async_trait::async_trait;
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};
use yuantuan_plugin_api::*;
pub mod auth;
#[cfg(target_os = "linux")]
mod device;
mod process;

pub fn plugin() -> Arc<dyn Plugin> {
    Arc::new(DouyinPlugin)
}
struct DouyinPlugin;
fn fields() -> Vec<ConfigField> {
    [
        ("cli_path", "官方 douyin-open-cli 可执行文件绝对路径"),
        ("auth_dir", "抖音专用私有凭据目录绝对路径"),
    ]
    .into_iter()
    .map(|(key, label)| ConfigField {
        key,
        label,
        kind: ConfigKind::String,
        default: json!(""),
        secret: false,
        options: vec![],
    })
    .collect()
}
#[async_trait]
impl Plugin for DouyinPlugin {
    fn metadata(&self) -> PluginMeta {
        PluginMeta {
            id: "douyin",
            name: "清扬",
            version: env!("CARGO_PKG_VERSION"),
            description: "抖音官方账号的作品、收藏与作品文本查询",
            api_version: API_VERSION,
        }
    }
    fn presentation(&self) -> PluginPresentation {
        PluginPresentation {
            purpose: "抖音官方 CLI 只读工具",
            poem: "郑风·野有蔓草",
            verse: "有美一人，清扬婉兮。",
            examples: vec![
                "/抖音 查看最近的作品",
                "/抖音 查看收藏",
                "/抖音 查询登录状态",
            ],
        }
    }
    fn config_fields(&self) -> Vec<ConfigField> {
        fields()
    }
    fn default_timeout_ms(&self) -> u64 {
        120_000
    }
    fn validate_config(&self, config: &Value) -> Result<()> {
        validate_config(&fields(), config)?;
        for key in ["cli_path", "auth_dir"] {
            let s = config[key].as_str().unwrap_or("");
            ensure!(
                s.len() <= 4096
                    && !s.chars().any(char::is_control)
                    && (s.is_empty() || Path::new(s).is_absolute()),
                "请使用有效的绝对路径"
            );
        }
        Ok(())
    }
    async fn start(&self, ctx: PluginContext, config: Value) -> Result<Capabilities> {
        self.validate_config(&config)?;
        let runtime = auth::Runtime::new(
            config["cli_path"].as_str().unwrap_or(""),
            config["auth_dir"].as_str().unwrap_or(""),
        )
        .await?;
        runtime.version().await?;
        let connector = Arc::new(Connector {
            host: ctx.host,
            runtime,
        });
        Ok(Capabilities {
            tools: Op::ALL
                .into_iter()
                .map(|op| {
                    Arc::new(DouyinTool {
                        connector: connector.clone(),
                        op,
                    }) as Arc<dyn Tool>
                })
                .collect(),
            skills: vec![Arc::new(DouyinSkill(connector))],
        })
    }
}
#[derive(Clone, Copy)]
enum Op {
    Account,
    Videos,
    Favorites,
    Text,
}
impl Op {
    const ALL: [Self; 4] = [Self::Account, Self::Videos, Self::Favorites, Self::Text];
    fn name(self) -> &'static str {
        match self {
            Self::Account => "douyin.account",
            Self::Videos => "douyin.videos",
            Self::Favorites => "douyin.favorites",
            Self::Text => "douyin.video_text",
        }
    }
    fn description(self) -> &'static str {
        match self {
            Self::Account => "查看本地抖音授权状态，不证明远端业务接口可用",
            Self::Videos => "查询已授权抖音账号的一页作品（1–30条）；时间单位毫秒",
            Self::Favorites => "查询已授权抖音账号的一页收藏（1–30条）；时间单位微秒，不是点赞",
            Self::Text => "解析已知抖音作品ID的高质量文本，不下载视频",
        }
    }
    fn schema(self) -> Value {
        match self {
            Self::Account => json!({"type":"object","properties":{},"additionalProperties":false}),
            Self::Text => {
                json!({"type":"object","properties":{"video_id":{"type":"string","pattern":"^[1-9][0-9]{0,18}$","description":"已知的真实作品ID，字符串保留精度"}},"required":["video_id"],"additionalProperties":false})
            }
            _ => {
                json!({"type":"object","properties":{"count":{"type":"integer","minimum":1,"maximum":30},"min_time":{"type":"integer","minimum":0},"max_time":{"type":"integer","minimum":0}},"additionalProperties":false})
            }
        }
    }
    fn args(self, input: &Value) -> Result<Vec<String>> {
        validate_tool_arguments(&self.schema(), input)?;
        let words: &[&str] = match self {
            Self::Account => &["auth", "status"],
            Self::Videos => &["video", "list"],
            Self::Favorites => &["user", "favorites"],
            Self::Text => &["video", "text"],
        };
        let mut args: Vec<String> = words.iter().map(|s| s.to_string()).collect();
        match self {
            Self::Account => {}
            Self::Text => {
                let id = input["video_id"].as_str().context("缺少作品ID")?;
                ensure!(
                    !id.starts_with('0')
                        && id.len() <= 19
                        && id.bytes().all(|c| c.is_ascii_digit())
                        && id.parse::<i64>().is_ok(),
                    "作品ID必须是有效正整数的字符串"
                );
                args.extend(["--video-id".into(), id.into()]);
            }
            _ => {
                let count = input
                    .get("count")
                    .map(|v| v.as_i64().context("count 必须是整数"))
                    .transpose()?
                    .unwrap_or(10);
                ensure!((1..=30).contains(&count), "每页数量须为1–30");
                args.extend(["--count".into(), count.to_string()]);
                for (key, flag) in [("min_time", "--min-time"), ("max_time", "--max-time")] {
                    if let Some(v) = input.get(key) {
                        let n = v
                            .as_i64()
                            .filter(|n| *n >= 0)
                            .context("时间必须为非负64位整数")?;
                        args.extend([flag.into(), n.to_string()]);
                    }
                }
                let min = input["min_time"].as_i64().unwrap_or(0);
                let max = input["max_time"].as_i64().unwrap_or(0);
                ensure!(max == 0 || max > min, "max_time 必须大于 min_time");
            }
        }
        Ok(args)
    }
}
struct Connector {
    host: Arc<dyn HostServices>,
    runtime: auth::Runtime,
}
impl Connector {
    fn allowed(&self, ctx: &ToolCtx) -> bool {
        (matches!(ctx.chat_type.as_str(), "group" | "private") && self.host.is_account_owner(ctx))
            || require_account_access(ctx, None, true).is_ok()
    }
    async fn call(&self, ctx: &ToolCtx, op: Op, args: Value) -> Result<ToolOutput> {
        ensure!(
            self.allowed(ctx),
            ToolError::new(
                ToolErrorKind::PermissionDenied,
                "抖音账号工具仅限已配置的云团管理员"
            )
        );
        let argv = op.args(&args)?;
        let mut data = self.runtime.run(&argv).await?;
        let summary = if matches!(op, Op::Account) {
            data = auth::account_view(&data);
            if data["logged_in"] == true {
                "抖音本地授权已保存；远端接口能力须以实际查询回执为准".into()
            } else {
                "抖音尚未登录，请在插件管理页扫码连接账号".into()
            }
        } else {
            process::redact(&mut data);
            format!(
                "{}：\n{}",
                op.description(),
                serde_json::to_string(&data)?
                    .chars()
                    .take(3000)
                    .collect::<String>()
            )
        };
        Ok(ToolOutput {
            summary,
            data,
            artifacts: vec![],
        })
    }
}
struct DouyinTool {
    connector: Arc<Connector>,
    op: Op,
}
#[async_trait]
impl Tool for DouyinTool {
    fn name(&self) -> &'static str {
        self.op.name()
    }
    fn description(&self) -> &'static str {
        self.op.description()
    }
    fn parameters_schema(&self) -> Value {
        self.op.schema()
    }
    fn available_in_chat(&self, ctx: &ToolCtx) -> bool {
        self.connector.allowed(ctx)
    }
    fn policy(&self) -> ToolPolicy {
        ToolPolicy {
            effect: ToolEffect::ReadOnly,
            timeout_ms: 120_000,
            cancellation: ToolCancellation::DropFuture,
            parallel_safe: false,
        }
    }
    async fn call(&self, ctx: &ToolCtx, args: Value) -> Result<ToolOutput> {
        self.connector.call(ctx, self.op, args).await
    }
}
struct DouyinSkill(Arc<Connector>);
#[async_trait]
impl Skill for DouyinSkill {
    fn commands(&self) -> &'static [&'static str] {
        &["/抖音", "/douyin"]
    }
    fn def(&self) -> SkillDef {
        SkillDef {
        name:"douyin.assist",description:"管理员明确查询自己抖音账号的作品、收藏、登录状态或解析已知作品文本时使用。支持 /抖音。",
        prompt_template:include_str!("../SKILL.md").into(),tools:Op::ALL.iter().map(|o|o.name()).collect(),role_hint:Some("只读接口，一次一页；不得编造作品ID或远端成功结果。"),
    }
    }
    async fn invoke(&self, ctx: &ToolCtx, slots: Value) -> Result<ToolOutput> {
        ensure!(self.0.allowed(ctx), "抖音账号工具仅限管理员");
        let text =
            slot_text(&slots, &["user_text", "prompt", "query"]).context("缺少抖音查询请求")?;
        let plan = self
            .0
            .host
            .chat(ctx, include_str!("../SKILL.md"), text)
            .await?;
        let raw = plan
            .trim()
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();
        let choice: Value = serde_json::from_str(raw).context("抖音查询计划格式无效")?;
        let op = Op::ALL
            .into_iter()
            .find(|o| choice["name"] == o.name())
            .context("当前抖音 CLI 不支持此操作，请明确查询作品、收藏或作品文本")?;
        let args = choice["arguments"].clone();
        op.args(&args)?;
        self.0
            .host
            .authorize_tool_for_skill(ctx, op.name(), &args)
            .await?;
        self.0.call(ctx, op, args).await
    }
}
#[cfg(test)]
mod tests;
