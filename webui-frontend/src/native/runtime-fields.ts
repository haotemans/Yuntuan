// The host and the NSH form use the same allowlist. A row names only the
// persisted setting it edits. Read-only policy fields never enter this list.
export type Setting = boolean | string | number
export type Field = {
  key: string, label: string, fallback: Setting, min?: number, max?: number, step?: number, scale?: number
}
export type Section = { title: string, fields: Field[] }
function numeric(key: string, label: string, fallback: number, min: number, max: number, step = 1, scale = 1): Field {
  return { key, label, fallback, min, max, step, scale }
}

export const sections: Section[] = [
  { title: 'Bash 执行沙箱', fields: [
    { key: 'sandbox.enabled', label: '启用 Bash 沙箱', fallback: false },
    { key: 'sandbox.image', label: '沙箱镜像', fallback: 'yuantuan-sandbox:local' },
    { key: 'sandbox.network', label: '网络访问', fallback: 'none' },
    numeric('sandbox.timeout_secs', '单次命令时限（秒）', 60, 1, 90),
    numeric('sandbox.memory_mb', '内存上限（MiB）', 512, 128, 4096),
  ] },
  { title: '夜间记忆归纳', fields: [
    { key: 'consolidation.enabled', label: '启用定时归纳', fallback: true },
    { key: 'consolidation.daily_time', label: '执行时刻（北京时间）', fallback: '03:00' },
    numeric('consolidation.portrait_daily_limit', '每晚画像人数上限', 10, 0, 100),
    numeric('consolidation.conversation_daily_limit', '每晚会话批次上限', 20, 0, 200),
    numeric('consolidation.portrait_interval_secs', '画像间隔（秒）', 60, 60, 3600),
    { key: 'consolidation.run_on_startup', label: '启动时立即执行', fallback: false },
  ] },
  { title: '上下文预算', fields: [
    numeric('context.budget_chars', '字符预算上限', 40000, 4000, 200000, 1000),
    numeric('context.k', '近期会话窗口 (条)', 20, 5, 100),
    numeric('context.roster_mem_per', '相关记忆条数', 3, 0, 10),
  ] },
  { title: '频控与节流', fields: [
    numeric('prefilter.window_secs', '统计窗口 (秒)', 60, 5, 600),
    numeric('prefilter.self_msg_cap', '窗口回复上限', 12, 1, 100),
    numeric('prefilter.decision_cost_per_min', '决策调用上限 (次/分)', 30, 1, 120),
  ] },
  { title: '回复形态与延时', fields: [
    numeric('reply.bubble_cap', '单次回复气泡上限', 3, 1, 5),
    numeric('reply.bubble_char_cap', '单泡目标字数', 500, 20, 2000, 10),
    numeric('reply.per_char_ms', '单字延时系数 (ms)', 40, 0, 500),
    numeric('reply.first_delay_min_ms', '首泡最小延时 (ms)', 300, 0, 10000, 50),
    numeric('reply.first_delay_max_ms', '首泡最大延时 (ms)', 800, 0, 30000, 50),
    numeric('reply.max_delay_ms', '单泡延时上限 (ms)', 4000, 100, 30000, 100),
    numeric('reply.total_budget_ms', '总延时预算 (秒)', 8, 1, 60, 1, 1000),
  ] },
  { title: '消息管线与表情采集', fields: [
    numeric('pipeline.per_chat_queue_cap', '即时队列容量', 32, 4, 512),
    numeric('pipeline.self_msg_ids_cap', '自发消息缓存数', 512, 32, 4096),
    numeric('pipeline.decision_cost_per_min_init', '初始决策速率上限', 30, 1, 120),
    { key: 'meme.steal_enabled', label: '自动采集群表情', fallback: true },
  ] },
]

export function validField(field: Field, value: unknown) {
  if (typeof value !== typeof field.fallback) return false
  if (typeof value === 'number') return Number.isInteger(value) && value >= field.min! && value <= field.max!
  if (field.key === 'sandbox.network') return value === 'none' || value === 'bridge'
  if (field.key === 'consolidation.daily_time') return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value))
  return true
}
