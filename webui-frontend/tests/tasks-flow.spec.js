import { expectCentered } from './modal-geometry.js'
import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

for (const width of [1280, 390]) {
  test(`unified replay paginates and filters read-only skill receipts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
    await page.routeWebSocket('**/ws**', () => {})
    const records = Array.from({ length: 26 }, (_, i) => ({ task_id: `skill_${26-i}`, goal: `search.lookup-${26-i}`, execution_kind: 'skill', state: i ? 'finished' : 'unknown', created_at: 1800000000-i }))
    records.push({ task_id: 'agent1', goal: '整理资料', execution_kind: 'agent', state: 'finished', used_calls: 3, budget_max_calls: 10, created_at: 100 })
    let fail = false
    const writes = []
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname
      if (req.method() !== 'GET') writes.push(path)
      if (path === '/api/tasks') {
        if (fail) return route.fulfill({ status: 503, json: { error: '执行记录暂不可用' } })
        const kind = url.searchParams.get('kind'), exact = url.searchParams.get('task_id'), state = url.searchParams.get('state')
        const rows = records.filter(r => (!kind || kind === 'all' || r.execution_kind === kind) && (!exact || r.task_id === exact) && (!state || r.state === state))
        const current = Number(url.searchParams.get('page') || 1), size = Number(url.searchParams.get('limit') || 50)
        return route.fulfill({ json: { tasks: rows.slice((current-1)*size, current*size), total: rows.length, page: current } })
      }
      if (path.endsWith('/events')) return route.fulfill({ json: { events: [{ id: 's', seq: 1, kind: 'skill_started', ts: 1800000000, payload: { skill: 'search.lookup' } }] } })
      if (path.endsWith('/runtime')) return route.fulfill({ json: { runtime: { phase: 'unknown', stop_reason: '执行结果待核实', final_text: '没有结束回执，不能确认成功' }, invocations: [] } })
      return route.fulfill({ json: {} })
    })
    await page.goto('/tasks')
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(24)
    await expect(page.getByText('27 条执行记录')).toBeVisible()
    await expect(page.getByRole('button', { name: '暂停', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '取消任务', exact: true })).toHaveCount(0)
    await expect(page.getByText('开始技能执行', { exact: true })).toBeVisible()
    await expect(page.getByText('没有结束回执，不能确认成功', { exact: true })).toBeVisible()
    await mkdir('../data/artifacts', { recursive: true })
    await page.screenshot({ path: `../data/artifacts/tasks-unified-${width}.png`, fullPage: true })
    await page.getByRole('button', { name: '第 2 页' }).click()
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(3)
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button').getByText('整理资料', { exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: '执行类型', exact: true }).click()
    await page.getByRole('option', { name: 'Agent 任务', exact: true }).click()
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(1)
    await expect(page.getByText('1 条执行记录')).toBeVisible()
    await page.getByRole('combobox', { name: '执行状态', exact: true }).click()
    await page.getByRole('option', { name: '待执行', exact: true }).click()
    await expect(page.getByText('0 条执行记录', { exact: true })).toBeVisible()
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(0)
    await page.getByLabel('清除执行状态', { exact: true }).click()
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(1)
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toContainText('整理资料')
    fail = true
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('执行记录暂不可用')
    await expect(page.getByRole('group', { name: '任务列表' }).getByRole('button')).toHaveCount(1)
    fail = false
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(writes).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('task controls expose waiting, delivery and errors without repeating a rejected action', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  let phase = 'executing'
  let goal = '整理资料'
  const writes = []
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/tasks') return route.fulfill({ json: { tasks: [{ task_id: 't1', goal, state: 'running', used_calls: 2, budget_max_calls: 8 }] } })
    if (url.pathname.endsWith('/events')) return route.fulfill({ json: { events: [] } })
    if (url.pathname.endsWith('/runtime')) return route.fulfill({ json: { runtime: { phase, delivery_state: 'unknown', stop_reason: '发送结果待核实' }, brief: { revision: 2, goal, request: { msg_id: 10, text: '比较A和B', ts: 100 }, working_context: [{ context_id: 10, conditions: [{ key: '显卡', quote: '4090', source_msg_id: 11 }, { key: '环境', quote: '只能本地运行', source_msg_id: 11 }] }], changes: [{ text: '增加来源列', source: { msg_id: 12 } }] }, brief_versions: [{ revision: 2, event_kind: 'amend', source_msg_id: 12 }], invocations: [{ id: 'i1', tool: 'search', state: 'started', status: 'unknown', call_id: 'native_42', revision: 2, protocol: 'native', elapsed_ms: 120000, error: { kind: 'timeout', message: '远端执行结果需核实' }, started_at: 100 }] } })
    if (url.pathname.endsWith('/control')) {
      const body = route.request().postDataJSON()
      writes.push(body.action)
      if (body.action === 'cancel') return route.fulfill({ status: 400, json: { error: '外部动作结果未确认' } })
      phase = body.action === 'pause' ? 'paused' : 'executing'
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/tasks')
  await expect(page.getByText('送达待核实', { exact: true })).toBeVisible()
  await expect(page.getByText('任务说明', { exact: true })).toBeVisible()
  await expect(page.getByText('4090', { exact: true })).toBeVisible()
  await expect(page.getByText('只能本地运行', { exact: true })).toBeVisible()
  await page.getByText('补充要求（1）', { exact: true }).click()
  await expect(page.getByText('增加来源列', { exact: true })).toBeVisible()
  await page.getByText('工具执行记录', { exact: true }).click()
  await expect(page.getByText(/search · 结果待核实/)).toBeVisible()
  await expect(page.getByText(/native \/ native_42 \/ v2/)).toBeVisible()
  await expect(page.getByText('远端执行结果需核实', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  const controls=page.getByRole('group', { name: '执行状态与操作' })
  await expect(controls.getByText('执行中', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '取消任务', exact: true }).click()
  await expect(page.getByText('外部动作结果未确认', { exact: true })).toBeVisible()
  expect(writes).toEqual(['pause', 'resume', 'cancel'])
  goal = '整理资料并补来源'
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByRole('group', { name: '任务说明' }).getByText(goal, { exact: true })).toBeVisible()
})

test('creates a daily tool task from the navigation and manages its result and time', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  const tasks = []
  const writes = []
  const option = { tool_name: 'quark-drive.search', label: '搜索夸克网盘', input: 'keyword', unavailable: null }
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/schedules') {
      if (request.method() === 'GET') return route.fulfill({ json: { tasks, options: [option] } })
      const body = request.postDataJSON()
      writes.push(body)
      const [local_hour, local_minute] = body.daily_time.split(':').map(Number)
      tasks.push({ id: 1, title: body.title, tool_name: body.tool_name, resource_key: body.input, local_hour, local_minute,
        enabled: true, running: false, next_run_at: 1810000000, last_run_at: null, last_status: 'pending' })
    } else if (path === '/api/schedules/1/run') {
      Object.assign(tasks[0], { last_run_at: 1800000000, last_status: 'accessible', last_summary: '找到 2 个文件' })
    } else if (path === '/api/schedules/1/time') {
      const [local_hour, local_minute] = request.postDataJSON().daily_time.split(':').map(Number)
      Object.assign(tasks[0], { local_hour, local_minute })
    } else if (path === '/api/schedules/1') {
      if (request.method() === 'DELETE') tasks.splice(0)
      else tasks[0].enabled = request.postDataJSON().enabled
    }
    return route.fulfill({ json: { ok: true } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/tasks')
  await page.getByRole('button', { name: '切换导航栏' }).click()
  await page.getByText('定时任务', { exact: true }).click()
  await expect(page).toHaveURL(/\/schedules$/)
  await page.getByText('固定工具', { exact: true }).click()
  await page.getByRole('combobox', { name: '执行工具' }).click()
  await page.getByRole('option', { name: '搜索夸克网盘', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('工作记录')
  await page.getByRole('textbox', { name: '任务名称', exact: true }).fill('每日找资料')
  await page.locator('input[type=time]').and(page.getByLabel('每日执行时间', { exact: true })).fill('18:15')
  await page.getByRole('button', { name: '创建定时任务' }).click()
  const row = page.getByRole('group', { name: '固定计划 1' })
  await expect(row).toContainText('每日找资料')
  await expect(row).toContainText('工作记录')
  expect(writes).toEqual([{ tool_name: option.tool_name, title: '每日找资料', daily_time: '18:15', input: '工作记录' }])
  await row.getByRole('button', { name: '更改时间' }).click()
  await row.getByLabel('新的每日执行时间').fill('08:30')
  await row.getByRole('button', { name: '保存时间' }).click()
  await expect(row).toContainText('08:30')
  await row.getByRole('button', { name: '立即执行' }).click()
  await expect(row).toContainText('执行成功')
  await row.getByText('查看最近结果').click()
  await expect(row.getByText('找到 2 个文件')).toBeVisible()
  await row.getByRole('button', { name: '暂停' }).click()
  await expect(row.getByRole('button', { name: '立即执行' })).toBeDisabled()
  await row.getByRole('button', { name: '删除' }).click()
  await expectCentered(page)
  await page.getByRole('button', { name: '删除任务', exact: true }).click()
  await expect(page.getByText('暂无定时任务')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
