// Shared vocabulary for NSH filters, queue counters and detail rows.
export const taskKinds = [
  { value: 'all', title: '全部执行' },
  { value: 'agent', title: 'Agent 任务' },
  { value: 'workspace', title: '手动工作区' },
  { value: 'skill', title: '技能直派' },
]

export const taskStates = [
  { value: 'pending', title: '待执行' },
  { value: 'running', title: '执行中' },
  { value: 'finished', title: '已完成' },
  { value: 'failed', title: '失败' },
  { value: 'archived', title: '已归档' },
  { value: 'unknown', title: '结果待核实' },
]

export const queueStates = [
  { key: 'pending', label: '待判断' },
  { key: 'deciding', label: '已领取' },
  { key: 'executing', label: '执行中' },
  { key: 'uncertain', label: '待核实' },
  { key: 'failed', label: '已停止重试' },
]
