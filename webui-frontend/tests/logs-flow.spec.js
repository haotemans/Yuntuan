import { expectCentered } from './modal-geometry.js'
import { expect, test } from '@playwright/test'

const now = Date.now()
const entries = [
  { id: 102, ts: now, level: 'ERROR', target: 'yuantuan_core::llm', message: '模型请求失败，服务返回 HTTP 429', file: 'crates/core/src/llm.rs', line: 754, fields: { chat_id: '42', source_msg_id: '88', error: 'HTTP 429\nrate limit exceeded\nrequest id: example' } },
  { id: 101, ts: now - 2000, level: 'INFO', target: 'yuantuan_core::supervisor', message: 'supervisor 启动组件', fields: { component: 'pipeline' } },
]
async function setup(page) {
  const requests = []
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/logs') {
      requests.push(url.searchParams)
      const rows = url.searchParams.get('search') ? entries.filter(e => e.message.includes(url.searchParams.get('search'))) : entries
      return route.fulfill({ json: { entries: rows, latest_id: 102, oldest_id: 101, targets: [...new Set(entries.map(e => e.target))], has_more: false, storage: { capacity: 2000, persisting: true, minimum_level: 'INFO', dropped_writes: 0, disk_errors: 0 } } })
    }
    if (url.pathname === '/api/runtime/status') return route.fulfill({ json: {
      process: { pid: 1234, memory_bytes: 192 * 1024 * 1024, cpu_percent: 2.4, children: [{ pid: 5678, name: 'node', memory_bytes: 24 * 1024 * 1024, run_time_secs: 65 }] },
      uptime_secs: 7325, total_restarts: 2, bash_registered: false,
      components: [{ name: 'pipeline', state: 'running', restarts: 0, changed_at: now / 1000 }, { name: 'task_runner', state: 'backoff', restarts: 2, changed_at: now / 1000, reason: 'component_exited' }],
      platforms: [{ id: 'onebot', state: 'online' }],
    } })
    return route.fulfill({ json: {} })
  })
  return requests
}

test('runtime console displays errors, filters logs and inspects real component states', async ({ page }) => {
  const requests = await setup(page)
  await page.setViewportSize({ width: 1512, height: 980 })
  await page.goto('/logs')
  const metrics = page.getByRole('region', { name: '主进程状态' })
  await expect(metrics.getByRole('group', { name: 'CPU 占用' })).toContainText('2.4%')
  await expect(metrics.getByRole('group', { name: '内存占用' })).toContainText('192.0 MB')
  await expect(page.getByRole('tab', { name: '运行日志' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: '模型请求失败，服务返回 HTTP 429' })).toBeVisible()
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('rate limit exceeded')
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('crates/core/src/llm.rs:754')
  await page.getByRole('button', { name: /^日志记录 \d+$/ }).filter({ hasText: 'supervisor 启动组件' }).click()
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('pipeline')
  await expect(page.getByRole('region', { name: '日志详情' })).not.toContainText('rate limit exceeded')
  await page.getByRole('button', { name: '暂停更新' }).click()
  await expect(page.getByText('已暂停更新')).toBeVisible()
  await page.getByLabel('搜索日志').fill('429')
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  await expect(page.getByRole('button', { name: /^日志记录 \d+$/ })).toHaveCount(1)
  expect(requests.at(-1).get('search')).toBe('429')
  await page.getByLabel('日志日期').fill('2026-11-23')
  await expect.poll(() => requests.at(-1).has('from_ts')).toBe(true)
  expect(Number(requests.at(-1).get('until_ts'))).toBeGreaterThan(Number(requests.at(-1).get('from_ts')))
  await page.getByRole('tab', { name: '进程与组件' }).click()
  await expect(page.getByText('等待重启', { exact: true })).toBeVisible()
  await expect(page.getByText('OneBot / NapCat')).toBeVisible()
  await expect(page.getByText('已连接', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '主进程的子进程' })).toContainText('5678')
})

test('console fits mobile and preserves readable error detail', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/logs')
  await expect(page.getByRole('button', { name: /^日志记录 \d+$/ })).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('HTTP 429')
  await page.getByRole('button', { name: /^日志记录 \d+$/ }).filter({ hasText: 'supervisor 启动组件' }).click()
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('pipeline')
  await page.getByRole('tab', { name: '进程与组件' }).click()
  await expect(page.getByText('等待重启', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('log panels follow the application theme and keep messages readable', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 1512, height: 980 })
  await page.goto('/logs')
  await expect(page.getByRole('button', { name: /^日志记录 \d+$/ })).toHaveCount(2)
  const surfaces = () => page.evaluate(() => {
    const background = selector => getComputedStyle(document.querySelector(selector)).backgroundColor
    return { list: background('[aria-label="运行日志列表"]'), detail: background('[aria-label="日志详情"]'), toolbar: background('[aria-label="日志筛选"]') }
  })
  const light = await surfaces()
  expect(light.list).toBe(light.detail)
  expect(light.list).toBe(light.toolbar)
  expect(light.list).toBe('rgb(255, 255, 255)')
  await expect(page.getByLabel('日志日期')).toHaveCSS('color-scheme', 'light')
  expect(await page.getByRole('button', { name: '日志记录 102' }).getByText(entries[0].message).evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(13)
  await page.getByRole('button', { name: '切换主题' }).click()
  await expect(page.locator('html')).toContainClass('dark')
  const dark = await surfaces()
  expect(dark.list).not.toBe(light.list)
  expect(dark.list).toBe(dark.detail)
  expect(dark.list).toBe(dark.toolbar)
  await expect(page.getByLabel('日志日期')).toHaveCSS('color-scheme', 'dark')
  await expect(page.getByRole('region', { name: '日志详情' })).toContainText('rate limit exceeded')
})

test('log read failures stay visible', async ({ page }) => {
  await setup(page)
  await page.route('**/api/logs?**', route => route.fulfill({ status: 500, json: { error: '日志读取失败' } }))
  await page.goto('/logs')
  await expect(page.getByText('日志读取失败', { exact: true })).toBeVisible()
})

test('initial read failure recovers with history pagination', async ({ page }) => {
  await setup(page)
  let reads = 0
  await page.route('**/api/logs?**', route => {
    if (++reads === 1) return route.fulfill({ status: 500, json: { error: '日志读取失败' } })
    return route.fulfill({ json: { entries, latest_id: 102, has_more: true, targets: [], storage: { capacity: 2000, minimum_level: 'INFO' } } })
  })
  await page.goto('/logs')
  await expect(page.getByText('日志读取失败', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^日志记录 \d+$/ })).toHaveCount(2)
  await expect(page.getByRole('button', { name: '加载更早记录' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '模型请求失败，服务返回 HTTP 429' })).toBeVisible()
})

test('backup action updates the archive metrics and refresh recovers from a list failure', async ({ page }) => {
  await setup(page)
  const archives = []
  let fail = false
  const writes = [], restores = []
  const config = { marker: 'keep', backup: { enabled: false, custom: true } }
  await page.route('**/api/config', route => {
    if (route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON().config)
      return route.fulfill({ json: { applied: ['backup'] } })
    }
    return route.fulfill({ json: { config } })
  })
  await page.route('**/api/backup/restore', route => {
    restores.push(route.request().postDataJSON())
    return route.fulfill({ json: { message: '已标记待恢复' } })
  })
  await page.route('**/api/backup/list', route => fail
    ? route.fulfill({ status: 503, json: {} })
    : route.fulfill({ json: { backups: archives } }))
  await page.route('**/api/backup/run', route => {
    const archive = { name: 'yt-test.tar.gz', size_bytes: 2048, created_at: Math.floor(Date.now() / 1000) }
    archives.push(archive)
    return route.fulfill({ json: { file: archive.name, size_bytes: archive.size_bytes, pushed: false } })
  })
  await page.goto('/backup')
  const metrics = page.getByRole('region', { name: '备份概况' })
  await expect(page.getByRole('heading', { name: '数据备份' })).toBeVisible()
  await expect(page.getByText('暂无历史备份文件')).toBeVisible()
  await page.getByRole('button', { name: '立即备份' }).click()
  await expect(metrics.getByRole('group', { name: '本地归档数量' })).toContainText('1')
  await expect(metrics.getByRole('group', { name: '归档总体积' })).toContainText('2.0 KB')
  await expect(page.getByText('yt-test.tar.gz', { exact: true })).toBeVisible()
  fail = true
  const refresh = page.getByRole('button', { name: '刷新', exact: true })
  await refresh.click()
  await expect(page.getByRole('alert')).toContainText('归档列表读取失败')
  await expect(page.getByText('yt-test.tar.gz', { exact: true })).toBeVisible()
  fail = false
  await refresh.click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(archives).toHaveLength(1)
  const days = page.getByRole('textbox', { name: '保留天数' })
  const save = page.getByRole('button', { name: '保存备份策略' })
  await days.fill('91')
  await expect(save).toBeDisabled()
  await days.fill('30')
  await save.click()
  await expect(page.getByText('已保存（backup）')).toBeVisible()
  expect(writes).toEqual([{ ...config, backup: expect.objectContaining({ keep_days: 30, custom: true }) }])
  const restore = page.getByRole('button', { name: '恢复', exact: true })
  await restore.click()
  await expectCentered(page)
  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.getByRole('dialog', { name: '操作确认' })).toBeHidden()
  expect(restores).toHaveLength(0)
  await restore.click()
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByText('已标记待恢复')).toBeVisible()
  expect(restores).toEqual([{ file: 'yt-test.tar.gz' }])
})
