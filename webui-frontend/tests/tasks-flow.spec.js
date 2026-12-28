import { expectCentered } from './modal-geometry.js'
import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

for (const width of [1440, 390]) {
  test('browser takeover binds one-use tickets and confirms one submit at ' + width, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width: 1024, height: 640 })
    await page.setContent('<main style="padding:80px;font:24px sans-serif"><h1>Project reports</h1><p>Weekly summary</p><a href="#">Download report</a></main>')
    const preview = (await page.screenshot({ type: 'jpeg' })).toString('base64')
    await page.setViewportSize({ width, height: 960 })
    await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
    await page.routeWebSocket('**/ws**', () => {})
    const commands = []
    let ticket, waiting = true
    await page.route('**/api/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname
      if (path === '/api/tasks') return route.fulfill({ json: { tasks: [
        { task_id: 'agent1', goal: '保存公开报告', state: 'running', execution_kind: 'agent', used_calls: 2, budget_max_calls: 8, created_at: 1800000000 },
      ] } })
      if (path.endsWith('/runtime')) return route.fulfill({ json: {
        runtime: { revision: 3, phase: waiting ? 'waiting_input' : 'queued' },
        workspace: { files: true, browser: true, browser_wait: waiting ? 'confirmation' : null },
      } })
      if (path.endsWith('/browser')) {
        const data = req.postDataJSON()
        expect(data.revision).toBe(3)
        expect(data.ticket).toBe(ticket)
        expect(req.url()).not.toContain('one-time-')
        const cmd = data.command
        commands.push(cmd)
        ticket = 'one-time-' + commands.length
        if (cmd.op === 'back') {
          return route.fulfill({ json: { ticket, expires_in: 180, error: '返回失败，请核实网页状态' } })
        }
        if (cmd.op === 'complete') {
          waiting = false
          return route.fulfill({ json: { closed: true } })
        }
        return route.fulfill({ json: {
          ticket, preview, expires_in: 180, title: 'Project reports', origin: 'https://fixture.example',
          controls: [{ reference: 1, label: '周报', kind: 'link' }, { reference: 2, label: '搜索', kind: 'field' }],
          artifact: cmd.op === 'download' ? { original_name: 'report.csv' } : null,
        } })
      }
      return route.fulfill({ json: {} })
    })
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto('/tasks')
    await expect(button('继续')).toHaveCount(0)
    await button('接管浏览器').click()
    const image = page.getByAltText('浏览器当前页面')
    await expect(image).toBeVisible()
    await expect(page.getByText('已接管 · 人工确认')).toBeVisible()
    await button('原始大小').click()
    await expect.poll(() => image.evaluate(e => e.clientWidth)).toBe(1024)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await button('适应宽度').click()
    await expect.poll(() => image.evaluate(e => e.clientWidth)).toBeLessThan(width)
    await image.scrollIntoViewIfNeeded()
    await mkdir('../data/artifacts', { recursive: true })
    await page.screenshot({ path: '../data/artifacts/tasks-unified-browser-' + width + '.png' })
    await button('后退').click()
    await expect(page.getByText('返回失败，请核实网页状态')).toBeVisible()
    await expect(image).toHaveCount(0)
    await button('重新获取画面').click()
    await expect(image).toBeVisible()
    await image.click()
    await expect.poll(() => commands.at(-1).op).toBe('click')
    expect(commands.at(-1).x).toBeGreaterThan(490)
    expect(commands.at(-1).x).toBeLessThan(530)
    expect(commands.at(-1).allow_post).toBe(false)
    await button('输入 搜索').click()
    await page.getByLabel('网页输入内容').fill('示例查询')
    await button('填入网页').click()
    await expect(page.getByLabel('网页输入内容')).toHaveCount(0)
    expect(commands.at(-1)).toMatchObject({ op: 'fill', reference: 2, text: '示例查询' })
    await button('允许下一次提交').click()
    await button('回车').click()
    await expect.poll(() => commands.at(-1).op).toBe('enter')
    expect(commands.at(-1).allow_post).toBe(true)
    await button('链接 周报').click()
    await button('下载为成果').click()
    await expect(page.getByText('已保存成果 report.csv')).toBeVisible()
    expect(commands.at(-1)).toMatchObject({ op: 'download', reference: 1, allow_post: false })
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('one-time-')
    await button('完成接管').click()
    await expect(page.getByText('排队中', { exact: true })).toBeVisible()
    await expect(image).toHaveCount(0)
    expect(commands.map(c => c.op)).toEqual(['claim', 'back', 'observe', 'click', 'fill', 'enter', 'download', 'complete'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('early tasks keep unknown fields and clear the verified badge after a failed reread', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  const snapshot = { task_id: 'early', goal: '早期报告', state: 'finished', actor: 'user', chat_id: 'room',
    version: 1, revision: 0, sha256: '3'.repeat(64), files: 0, finished_at: 1800000480, file_state: 'ready' }
  let reads = 0
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/tasks/archives') return route.fulfill({ json: { archives: [snapshot], total: 1, page: 1 } })
    if (path === '/api/tasks/early/archives/1') {
      if (++reads > 1) return route.fulfill({ status: 404, json: { error: '归档未通过完整性校验' } })
      return route.fulfill({ json: { ...snapshot, revision: null,
        scope: { channel: 'unknown', chat_type: null, actor: 'user', chat_id: 'room', admin_only: true },
        budget: { used_calls: null, max_calls: 10 } } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/tasks')
  await page.getByRole('tab', { name: '任务归档' }).click()
  const open = page.getByRole('button', { name: '查看快照' })
  await expect(page.getByText(/^任务时间 /)).toBeVisible()
  await expect(page.getByText(/^归档时间 /)).toHaveCount(0)
  await open.click()
  const content = page.getByRole('group', { name: '归档内容' })
  await expect(content).toContainText('未记录会话类型，仅管理员可查看')
  await expect(content).toContainText('未记录模型调用次数')
  await expect(content).not.toContainText('null')
  await expect(page.getByText('已校验', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '收起快照' }).click()
  await open.click()
  await expect(page.getByText('待核查', { exact: true })).toBeVisible()
  await expect(page.getByText('已校验', { exact: true })).toHaveCount(0)
  await expect(content).toHaveCount(0)
})

for (const width of [1440, 390]) {
  test('workspace text, upload, export and archive search at ' + width, async ({ page }) => {
    test.setTimeout(75000)
    await page.setViewportSize({ width, height: 930 })
    await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
    await page.routeWebSocket('**/ws**', () => {})
    const workspace = { files: true, browser: true }
    const goal = '整理本周实验记录'
    const hash = 'a2c947b183d0'.repeat(5) + 'f100'
    const snapshot = { task_id: 'w1', goal, actor: 'admin:workspace', state: 'finished',
      version: 1, revision: 1, summary: '核对两份记录', sha256: hash, files: 1,
      finished_at: 1800000480, archived_at: 1800000520, created_at: 1800000520, file_state: 'ready' }
    const displayTime = ts => page.evaluate(t => new Date(t * 1000).toLocaleString('zh-CN', { hour12: false }), ts)
    const artifact = { artifact_id: 'b'.repeat(32), original_name: '核对.txt', sha256: hash,
      media_type: 'text/plain', size_bytes: 14, task_revision: 1, created_by: 'workspace' }
    const entries = [{ name: '周报.txt', directory: false, size_bytes: 36 }]
    let phase = '', saved = false, lastQuery = null
    const actions = []
    const preview = (await page.screenshot({ type: 'jpeg' })).toString('base64')
    const browserOps = []
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname
      if (path.startsWith('/api/tasks')) expect(req.headers().authorization).toBe('Bearer test-only')
      if (path === '/api/tasks') return route.fulfill({ json: { workspace, tasks: !phase ? [] : [
        { task_id: 'w1', goal, execution_kind: 'workspace', state: phase === 'manual' ? 'running' : 'finished', created_at: 1800000000 },
      ] } })
      if (path === '/api/tasks/workspaces') {
        expect(req.postDataJSON()).toEqual({ title: goal })
        phase = 'manual'
        return route.fulfill({ json: { task_id: 'w1', revision: 1 } })
      }
      if (path.endsWith('/events')) return route.fulfill({ json: { events: [] } })
      if (path.endsWith('/runtime')) return route.fulfill({ json: {
        runtime: { phase, revision: 1 }, workspace, artifacts: saved ? [artifact] : [],
        archives: phase === 'finished' ? [snapshot] : [],
      } })
      if (path.endsWith('/browser')) {
        const { command, ticket } = req.postDataJSON()
        expect(ticket).toBe(browserOps.length ? 'manual-' + browserOps.length : undefined)
        browserOps.push(command.op)
        if (command.op === 'close') return route.fulfill({ json: { closed: true } })
        return route.fulfill({ json: {
          ticket: 'manual-' + browserOps.length, expires_in: 180,
          ...(command.op === 'claim' ? {} : { preview, title: '工作区网站', origin: 'https://fixture.example' }),
        } })
      }
      if (path.endsWith('/files')) {
        const { action, revision, arguments: args } = req.postDataJSON()
        expect(revision).toBe(1)
        actions.push(action)
        if (action === 'file.list') return route.fulfill({ json: { entries, total: entries.length, has_more: false } })
        if (action === 'file.write') {
          expect(args.text).toBe('核对完成')
          if (args.path === '周报.txt') return route.fulfill({ status: 409, json: { error: '同名文件已存在，请换个名称' } })
          entries.push({ name: args.path, directory: false, size_bytes: 14 })
          return route.fulfill({ json: { size_bytes: 14 } })
        }
        if (action === 'file.read') return route.fulfill({ json: { text: '核对完成', size_bytes: 14 } })
        if (action === 'file.export') {
          expect(args.path).toBe('核对.txt')
          saved = true
          return route.fulfill({ json: artifact })
        }
        if (action === 'file.import') {
          expect(args.artifact_id).toBe(artifact.artifact_id)
          entries.push({ name: args.path, directory: false, size_bytes: 14 })
          return route.fulfill({ json: { size_bytes: 14 } })
        }
      }
      if (path.endsWith('/files/upload')) {
        expect(url.searchParams.get('path')).toBe('input.csv')
        expect(req.postDataBuffer().toString()).toBe('demo')
        entries.push({ name: 'input.csv', directory: false, size_bytes: 4 })
        return route.fulfill({ json: { size_bytes: 4 } })
      }
      if (path.endsWith('/finish')) {
        expect(req.postDataJSON()).toEqual({ revision: 1, summary: snapshot.summary })
        phase = 'finished'
        return route.fulfill({ json: { archived: true } })
      }
      if (path.endsWith('/archives/1')) return route.fulfill({ json: {
        ...snapshot, initial_goal: goal, scope: { channel: 'admin', actor: 'admin:workspace', chat_type: 'private', chat_id: 'workspace' },
        budget: { used_calls: 0, max_calls: 0 },
        artifacts: [{ name: '核对.txt', revision: 1, sha256: hash }], summary_source: 'administrator',
      } })
      if (path.endsWith('/archives')) {
        lastQuery = Object.fromEntries(url.searchParams)
        return route.fulfill({ json: { archives: [snapshot], total: 1, page: 1, has_more: false } })
      }
      return route.fulfill({ json: {} })
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const tab = name => page.getByRole('tab', { name, exact: true })
    await page.goto('/tasks')
    await expect(page.getByText('暂无执行记录')).toBeVisible()
    await button('新建工作区').click()
    await page.getByLabel('工作区名称').fill(goal)
    await button('创建工作区').click()
    await expect(button('预览 周报.txt')).toBeVisible()
    await expect(button('暂停')).toHaveCount(0)
    await button('新建文本').click()
    await page.getByLabel('相对文件名').fill('周报.txt')
    await page.getByLabel('文件正文').fill('核对完成')
    await button('写入文件').click()
    await expect(page.getByRole('alert')).toContainText('同名文件已存在')
    await page.getByLabel('相对文件名').fill('核对.txt')
    await button('写入文件').click()
    await button('预览 核对.txt').click()
    await expect(page.getByRole('group', { name: '文件预览' })).toContainText('核对完成')
    await button('保存成果').last().click()
    await expect(page.getByRole('group', { name: '任务成果' })).toContainText('核对.txt')
    await mkdir('../data/artifacts', { recursive: true })
    await page.screenshot({ path: '../data/artifacts/tasks-unified-files-' + width + '.png' })
    await button('编辑副本').click()
    await expect(page.getByLabel('相对文件名')).toHaveValue('核对 (副本).txt')
    await expect(page.getByLabel('文件正文')).toHaveValue('核对完成')
    await button('取消').click()
    await button('导入成果').click()
    await button('选择 核对.txt').click()
    await page.getByLabel('相对文件名').fill('复本.txt')
    await button('确认导入').click()
    await expect(button('预览 复本.txt')).toBeVisible()
    const chooser = page.waitForEvent('filechooser')
    await button('上传文件').click()
    await (await chooser).setFiles({ name: 'input.csv', mimeType: 'text/csv', buffer: Buffer.from('demo') })
    await expect(button('预览 input.csv')).toBeVisible()
    await tab('浏览器').click()
    await page.getByLabel('网页地址').fill('https://fixture.example/')
    await button('打开网页').click()
    await expect(page.getByText('工作区网站')).toBeVisible()
    await button('允许下一次提交').click()
    await tab('沙箱文件').click()
    await expect(button('预览 input.csv')).toBeVisible()
    await tab('浏览器').click()
    await expect(page.getByText('工作区网站')).toBeVisible()
    await expect(button('允许下一次提交')).toBeVisible()
    await button('关闭浏览器').click()
    await expect(button('关闭浏览器')).toHaveCount(0)
    expect(browserOps).toEqual(['claim', 'open', 'observe', 'close'])
    await button('结束并归档').click()
    await page.getByLabel('归档说明').fill(snapshot.summary)
    await button('确认归档').click()
    await expect(page.getByRole('group', { name: '归档版本' })).toContainText('归档 #1')
    const archiveTime = '归档时间 ' + await displayTime(snapshot.archived_at)
    await expect(page.getByText(archiveTime, { exact: true })).toBeVisible()
    await expect(button('结束并归档')).toHaveCount(0)
    await tab('任务归档').click()
    await page.getByLabel('查询关键词').fill('核对')
    await button('更多条件').click()
    await page.getByLabel('归档请求者').fill('admin:workspace')
    await page.getByLabel('开始日期').fill('2025-01-02')
    await button('查询归档').click()
    await expect.poll(() => lastQuery?.q).toBe('核对')
    expect(lastQuery.actor).toBe('admin:workspace')
    expect(+lastQuery.from_ts).toBeGreaterThan(0)
    await expect(page.getByText('结束时间 ' + await displayTime(snapshot.finished_at), { exact: true })).toBeVisible()
    await expect(page.getByText(archiveTime, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await button('查看快照').click()
    await expect(page.getByRole('group', { name: '归档内容' })).toContainText('管理员说明 · 核对两份记录')
    await expect(page.getByRole('group', { name: '归档内容' })).toContainText('管理员手动工作区')
    const download = page.waitForEvent('download')
    await button('下载 JSON').click()
    expect((await download).suggestedFilename()).toBe('task-w1-v1.json')
    await page.screenshot({ path: '../data/artifacts/tasks-unified-archive-' + width + '.png' })
    await button('查看任务').click()
    await tab('沙箱文件').click()
    await expect(button('预览 input.csv')).toBeVisible()
    await expect(button('新建文本')).toHaveCount(0)
    expect(actions.filter(a => a === 'file.export')).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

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

for (const width of [390, 1440]) {
  test('save a task attachment and download the verified copy at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
    await page.routeWebSocket('**/ws**', () => {})
    const artifact = 'a'.repeat(32)
    const writes = []
    let saved = false, missing = false
    await page.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/tasks') return route.fulfill({ json: { tasks: [
        { task_id: 't1', goal: '整理图片', state: 'finished', used_calls: 1, budget_max_calls: 4 },
      ] } })
      if (path.endsWith('/events')) return route.fulfill({ json: { events: [] } })
      if (path.endsWith('/runtime')) return route.fulfill({ json: {
        runtime: { phase: 'finished', delivery_state: 'unknown' },
        artifacts: [{ task_revision: 2, source_index: 0, original_name: '成果.gif',
          ...(saved ? { artifact_id: artifact, state: 'ready', media_type: 'image/gif',
            sha256: '123456789abc'.repeat(5) + '0000', size_bytes: 13 } : { state: 'unregistered' }) }],
      } })
      if (request.method() === 'POST') {
        writes.push([path, request.postDataJSON()])
        if (writes.length === 1) return route.fulfill({ status: 409, json: { error: '原附件不可用' } })
        saved = true
        return route.fulfill({ json: { artifact_id: artifact } })
      }
      if (path === '/api/tasks/t1/artifacts/' + artifact) {
        expect(request.headers().authorization).toBe('Bearer test-only')
        if (missing) return route.fulfill({ status: 404, json: { error: '副本不存在' } })
        return route.fulfill({ body: 'GIF89a-sample', contentType: 'application/octet-stream',
          headers: { 'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('成果.gif') } })
      }
      return route.fulfill({ json: {} })
    })
    await page.goto('/tasks')
    const files = page.getByRole('group', { name: '任务成果' })
    const save = files.getByRole('button', { name: '保存副本' })
    await expect(files).toContainText('成果.gif')
    expect(writes).toEqual([])
    await save.click()
    await expect(page.getByRole('alert')).toContainText('原附件不可用')
    await save.click()
    await expect(files).toContainText('image/gif · 13 B')
    await expect(files).toContainText('SHA-256 123456789abc')
    await expect(save).toHaveCount(0)
    await expect(page.getByText('送达待核实', { exact: true })).toBeVisible()
    const button = files.getByRole('button', { name: '下载', exact: true })
    const download = page.waitForEvent('download')
    await button.click()
    expect((await download).suggestedFilename()).toBe('成果.gif')
    missing = true
    await button.click()
    await expect(page.getByRole('alert')).toContainText('下载失败')
    expect(writes).toEqual(Array(2).fill(['/api/tasks/t1/artifacts', { revision: 2, source_index: 0 }]))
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
