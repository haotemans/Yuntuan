import { expect, test } from '@playwright/test'

test('nightly portrait defaults are visible and save with runtime settings', async ({ page }) => {
  let saved
  await page.addInitScript(() => localStorage.setItem('yt_token','test-only'))
  await page.routeWebSocket('**/ws**',()=>{})
  await page.route('**/api/**', async route => {
    if (route.request().method()==='POST') { saved=route.request().postDataJSON().config; return route.fulfill({json:{ok:true,applied:['consolidation']}}) }
    return route.fulfill({json:{config:{consolidation:{enabled:true,daily_time:'03:00',run_on_startup:false}}}})
  })
  await page.goto('/params')
  const card=page.getByRole('group', { name: '夜间记忆归纳' })
  await expect(card.getByText('执行时刻（北京时间）',{exact:true})).toBeVisible()
  const limit=card.locator('input').and(card.getByLabel('每晚画像人数上限', { exact: true }))
  const gap=card.locator('input').and(card.getByLabel('画像间隔（秒）', { exact: true }))
  const conversations=card.locator('input').and(card.getByLabel('每晚会话批次上限', { exact: true }))
  await expect(limit).toHaveValue('10')
  await expect(gap).toHaveValue('60')
  await expect(conversations).toHaveValue('20')
  await card.getByRole('slider', { name: '每晚会话批次上限滑块' }).press('ArrowRight')
  await expect(conversations).toHaveValue('21')
  await conversations.fill('12')
  await page.getByRole('button',{name:'保存运行参数'}).click()
  await expect.poll(()=>saved?.consolidation.portrait_daily_limit).toBe(10)
  expect(saved.consolidation.portrait_interval_secs).toBe(60)
  expect(saved.consolidation.daily_time).toBe('03:00')
  expect(saved.consolidation.conversation_daily_limit).toBe(12)
})

async function openModels(page, { saveError = false, staleReadback = false, testGate, loadGate, loadError = false } = {}) {
  let failNextLoad = loadError
  let stored = {
    provider: {
      newapi: {
        base_url: 'https://mock.invalid/v1', api_key_env: '***', api_key_present: true,
        models: ['space-bunny-free', 'kimi-k3', 'mimo-v2.6-flash-free'],
      },
    },
    roles: Object.fromEntries(['decision', 'bot_chat', 'agent_exec'].map(role =>
      [role, { provider: 'newapi', model: 'space-bunny-free' }])),
  }
  const calls = []
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/config') {
      if (request.method() === 'GET') {
        calls.push('read')
        if (loadGate) await loadGate
        if (failNextLoad) {
          failNextLoad = false
          return route.fulfill({ status: 503, json: { error: '模拟读取失败' } })
        }
        return route.fulfill({ json: { providers: stored } })
      }
      calls.push('save')
      if (saveError) return route.fulfill({ status: 400, json: { error: '模拟保存失败' } })
      if (!staleReadback) {
        stored = structuredClone(request.postDataJSON().providers)
        for (const provider of Object.values(stored.provider)) {
          provider.api_key_env = '***'
          provider.api_key_present = true
        }
      }
      return route.fulfill({ json: { ok: true, applied: ['LLM Provider 重建热应用'] } })
    }
    if (path === '/api/llm/models') return route.fulfill({ json: { models: ['new-remote'] } })
    if (path === '/api/llm/test') {
      const binding = stored.roles[request.postDataJSON().role]
      const model = binding.model
      calls.push(`test:${model}`)
      if (testGate) await testGate
      return route.fulfill({ json: { ok: true, model, latency_ms: 42, reasoning_effort: binding.reasoning_effort ?? null, tool_protocol: binding.tool_protocol || 'json' } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/models')
  const card = page.getByRole('group', { name: 'Chat', exact: true })
  if (!loadGate && !loadError) await page.getByRole('button', { name: '调整路由' }).click()
  return { card, calls, stored: () => stored }
}

test('slow configuration shows loading instead of empty providers or unbound roles', async ({ page }) => {
  let release
  const loadGate = new Promise(resolve => { release = resolve })
  const { card } = await openModels(page, { loadGate })
  await expect(page.getByRole('status')).toContainText('正在加载模型配置')
  await expect(page.getByText('尚未添加模型服务商')).toHaveCount(0)
  await expect(page.getByText('未绑定', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存配置', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: '切换主题' }).click()
  release()
  await page.getByRole('button', { name: '调整路由' }).click()
  await expect(card.getByRole('button', { name: '保存并测试' })).toBeEnabled()
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('failed configuration loads can be retried without showing an empty editor', async ({ page }) => {
  const { card } = await openModels(page, { loadError: true })
  await expect(page.getByRole('alert')).toContainText('模拟读取失败')
  await expect(page.getByRole('group', { name: /^(Chat|Agent|Router)$/ })).toHaveCount(0)
  await expect(page.getByText('尚未添加模型服务商')).toHaveCount(0)
  await page.getByRole('button', { name: '重新加载', exact: true }).click()
  await page.getByRole('button', { name: '调整路由' }).click()
  await expect(card.getByRole('button', { name: '保存并测试' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('recommended reasoning persists independently per role and is used by save and test', async ({ page }) => {
  const { card, stored } = await openModels(page)
  const decision = page.getByRole('group', { name: 'Router', exact: true })
  const agent = page.getByRole('group', { name: 'Agent', exact: true })
  await page.getByRole('button', { name: '决策 low / 回复 high' }).click()
  await expect(decision.getByRole('combobox', { name: '思考强度' })).toContainText('low')
  await expect(card.getByRole('combobox', { name: '思考强度' })).toContainText('high')
  await expect(agent.getByRole('combobox', { name: '思考强度' })).toContainText('服务商默认')
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('space-bunny-free · high · 42ms')).toBeVisible()
  expect(stored().roles.decision.reasoning_effort).toBe('low')
  expect(stored().roles.bot_chat.reasoning_effort).toBe('high')
  expect(stored().roles.agent_exec.reasoning_effort).toBeUndefined()
  await page.reload()
  await page.getByRole('button', { name: '调整路由' }).click()
  await expect(card.getByRole('combobox', { name: '思考强度' })).toContainText('high')
  await expect(decision.getByRole('combobox', { name: '思考强度' })).toContainText('low')
  await expect(page.getByText('有未保存更改')).toHaveCount(0)
})

test('reasoning-only readback mismatch prevents testing an outdated binding', async ({ page }) => {
  const { card, calls } = await openModels(page, { staleReadback: true })
  await page.getByRole('button', { name: '决策 low / 回复 high' }).click()
  calls.length = 0
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('保存后回读的模型配置不一致，请重试')).toBeVisible()
  expect(calls).toEqual(['save', 'read'])
})

async function selectModel(page, card, model) {
  await card.getByRole('combobox', { name: '模型 ID' }).click()
  await page.getByRole('option', { name: model, exact: true }).click()
}

test('save and test uses the selected model and survives page reload', async ({ page }) => {
  const { card, calls } = await openModels(page)
  await selectModel(page, card, 'kimi-k3')
  await expect(page.getByText('有未保存更改')).toBeVisible()
  calls.length = 0
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('kimi-k3 · 42ms')).toBeVisible()
  expect(calls).toEqual(['save', 'read', 'test:kimi-k3'])
  await expect(page.getByText('有未保存更改')).toHaveCount(0)
  await selectModel(page, card, 'mimo-v2.6-flash-free')
  await expect(card.getByText('kimi-k3 · 42ms')).toHaveCount(0)
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(card.getByRole('combobox', { name: '模型 ID' })).toContainText('kimi-k3')
  await page.reload()
  await page.getByRole('button', { name: '调整路由' }).click()
  await expect(card.getByRole('combobox', { name: '模型 ID' })).toContainText('kimi-k3')
  await expect(page.getByText('有未保存更改')).toHaveCount(0)
})

test('save failure keeps the draft and never tests the old model', async ({ page }) => {
  const { card, calls } = await openModels(page, { saveError: true })
  await selectModel(page, card, 'kimi-k3')
  calls.length = 0
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('模拟保存失败')).toBeVisible()
  expect(calls).toEqual(['save'])
  await expect(card.getByRole('combobox', { name: '模型 ID' })).toContainText('kimi-k3')
  await expect(page.getByText('有未保存更改')).toBeVisible()
})

test('mismatched saved state stops the test', async ({ page }) => {
  const { card, calls } = await openModels(page, { staleReadback: true })
  await selectModel(page, card, 'kimi-k3')
  calls.length = 0
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('保存后回读的模型配置不一致，请重试')).toBeVisible()
  expect(calls).toEqual(['save', 'read'])
})

test('late response cannot overwrite results after changing the selection', async ({ page }) => {
  let release
  const testGate = new Promise(resolve => { release = resolve })
  const { card, calls } = await openModels(page, { testGate })
  await selectModel(page, card, 'kimi-k3')
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect.poll(() => calls.includes('test:kimi-k3')).toBe(true)
  await selectModel(page, card, 'mimo-v2.6-flash-free')
  const finished = page.waitForResponse('**/api/llm/test')
  release()
  await finished
  await expect(card.getByRole('status', { name: '测试结果' })).toHaveCount(0)
  await expect(page.getByText('有未保存更改')).toBeVisible()
})


test('Agent tool protocol saves independently and survives reload', async ({ page }) => {
  const { stored } = await openModels(page)
  const agent = page.getByRole('group', { name: 'Agent', exact: true })
  await agent.getByRole('combobox', { name: '工具协议' }).click()
  await page.getByRole('option', { name: '原生 tool_calls', exact: true }).click()
  await agent.getByRole('button', { name: '保存并测试' }).click()
  await expect(agent.getByText('space-bunny-free · 42ms')).toBeVisible()
  expect(stored().roles.agent_exec.tool_protocol).toBe('native')
  expect(stored().roles.bot_chat.tool_protocol).toBeUndefined()
  expect(stored().roles.decision.tool_protocol).toBeUndefined()
  await page.reload()
  await page.getByRole('button', { name: '调整路由' }).click()
  await expect(agent.getByRole('combobox', { name: '工具协议' })).toContainText('原生 tool_calls')
  await expect(page.getByText('有未保存更改')).toHaveCount(0)
  await expect(agent.getByText(/连通测试不验证工具执行/)).toBeVisible()
})

test('tool protocol readback mismatch stops testing', async ({ page }) => {
  const { calls } = await openModels(page, { staleReadback: true })
  const agent = page.getByRole('group', { name: 'Agent', exact: true })
  await agent.getByRole('combobox', { name: '工具协议' }).click()
  await page.getByRole('option', { name: '原生 tool_calls', exact: true }).click()
  calls.length = 0
  await agent.getByRole('button', { name: '保存并测试' }).click()
  await expect(agent.getByText('保存后回读的模型配置不一致，请重试')).toBeVisible()
  expect(calls).toEqual(['save', 'read'])
})

test('runtime settings wait for a successful read before saving', async ({ page }) => {
  let reads = 0, writes = 0
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const request = route.request()
    if (new URL(request.url()).pathname !== '/api/config') return route.fulfill({ json: {} })
    if (request.method() === 'POST') {
      writes++
      expect(request.postDataJSON().config.unchanged).toBe(3)
      return route.fulfill({ json: { requires_restart: ['sandbox'] } })
    }
    if (++reads === 1) return route.fulfill({ status: 503, json: { error: '暂时无法读取运行参数' } })
    return route.fulfill({ json: { config: { unchanged: reads } } })
  })
  await page.goto('/params')
  await expect(page.getByRole('heading', { name: '运行参数', level: 1 })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveText('暂时无法读取运行参数')
  await page.getByRole('button', { name: '重新加载' }).click()
  await page.getByRole('button', { name: '保存运行参数' }).click()
  await expect(page.getByRole('alert')).toContainText('sandbox')
  // Saving re-reads the latest snapshot so unrelated settings remain intact.
  expect(reads).toBe(3)
  expect(writes).toBe(1)
})

test('MCP service cards retain masked keys across toggles and explicit edits', async ({ page }) => {
  const writes = []
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/mcp/list') {
      return route.fulfill({ json: { servers: [{
        name: 'cloud', command: 'node', args: ['adapter.js'], enabled: true, running: true,
        env_keys: ['KEEP', 'REPLACE', 'DROP'], tools: [{ name: 'ping' }],
      }] } })
    }
    if (path === '/api/mcp/save') writes.push(request.postDataJSON())
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/mcp')
  await expect(page.getByRole('heading', { name: 'MCP 服务', level: 1 })).toBeVisible()
  await expect(page.getByText('ping', { exact: true })).toBeVisible()
  const toggle = page.getByRole('switch', { name: '启用 cloud' })
  const save = page.getByRole('button', { name: '保存配置', exact: true })
  await expect(toggle).toBeChecked()
  await expect(save).toBeDisabled()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await save.click()
  await expect(page.getByText('已保存（重启服务后生效）')).toBeVisible()
  expect(writes[0]).toEqual({
    servers: [{ name: 'cloud', command: 'node', args: ['adapter.js'], env: {}, enabled: false }],
    preserve_env_keys: { cloud: ['KEEP', 'REPLACE', 'DROP'] },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '配置 cloud' }).click()
  const dialog = page.getByRole('dialog', { name: '配置 cloud' })
  await expect(dialog.getByPlaceholder('如 filesystem 或 fetch')).toBeDisabled()
  await dialog.getByPlaceholder('每行一条 KEY=VALUE').fill('KEEP=\nREPLACE=test-only')
  await dialog.getByRole('button', { name: '确认修改' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('test-only')).toHaveCount(0)
  await save.click()
  await expect(save).toBeDisabled()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1].servers[0].env).toEqual({ REPLACE: 'test-only' })
  expect(writes[1].preserve_env_keys).toEqual({ cloud: ['KEEP'] })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('model cards reveal credentials only in a drawer and feed fetched models back to roles', async ({ page }) => {
  const { card, calls } = await openModels(page)
  await expect(page.getByText('独立路由未接入')).toHaveCount(3)
  await expect(page.getByLabel('Base URL', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '配置与模型', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '配置与模型 · newapi' })
  await expect(dialog.locator('input[aria-label="API Key / 环境变量"]')).toHaveAttribute('type', 'password')
  await dialog.getByRole('button', { name: '获取模型列表' }).click()
  await dialog.getByRole('button', { name: 'new-remote', exact: true }).click()
  await dialog.getByRole('button', { name: '关闭' }).click()
  await selectModel(page, card, 'new-remote')
  expect(calls).toEqual(['read'])
  await card.getByRole('button', { name: '保存并测试' }).click()
  await expect(card.getByText('new-remote · 42ms')).toBeVisible()
})

test('six themes keep the model board and header within a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openModels(page)
  await page.getByRole('button', { name: '收起路由' }).click()
  await page.screenshot({ path: '../data/artifacts/admin-layout-models-mobile.png' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: '../data/artifacts/admin-layout-models-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const id of ['tricolor-silk','obsidian-mono','celadon-jade','amber-paper','nebula-indigo','cobalt-crimson']) {
    await page.getByRole('button', { name: '主题风格' }).click()
    await page.locator('[data-preset-id="' + id + '"]').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme-preset', id)
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: '切换主题' }).click()
      for (const region of [page.getByRole('main'), page.getByLabel('工作区顶栏'), page.getByLabel('服务商列表')]) {
        await expect.poll(() => region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      }
    }
  }
})

test('image protocol and image models round trip separately from chat models', async ({ page }) => {
  const { stored } = await openModels(page)
  const chat = [...stored().provider.newapi.models]
  await page.getByRole('button', { name: '配置与模型', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: '配置与模型 · newapi' })
  await drawer.getByRole('button', { name: '生图模型 · 0' }).click()
  await drawer.getByRole('combobox', { name: '生图接口' }).click()
  await page.getByRole('option', { name: /OpenAI Images/ }).click()
  await drawer.getByRole('button', { name: '添加 NAI 4.5' }).click()
  await drawer.getByRole('button', { name: '添加 NAI 5' }).click()
  await drawer.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await expect.poll(() => stored().provider.newapi.image_models).toEqual(['nai-diffusion-4-5-full', 'nai-diffusion-5-curated'])
  expect(stored().provider.newapi.image_protocol).toBe('openai')
  expect(stored().provider.newapi.models).toEqual(chat)
  await expect(page.getByText('生图 · nai-diffusion-5-curated', { exact: true })).toBeVisible()
})

test('provider confirmation stays centered after scrolling and resizing without saving on cancel', async ({ page }) => {
  await page.setViewportSize({ width: 1272, height: 668 })
  const { calls } = await openModels(page)
  const remove = page.getByRole('button', { name: '删除', exact: true })
  await remove.scrollIntoViewIfNeeded()
  await remove.click()
  const modal = page.getByRole('dialog', { name: '操作确认' })
  const panel = modal.locator(':scope > :last-child')
  const backdrop = modal.locator(':scope > :first-child')
  await expect(panel).toContainText('newapi')
  await expect(panel.getByRole('button', { name: '取消' })).toBeVisible()
  for (const [width, height] of [[1272, 668], [390, 844], [320, 480]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => {
      const rect = await panel.boundingBox()
      const shade = await backdrop.boundingBox()
      if (!rect || !shade || rect.height > height - 24) return Infinity
      return Math.max(Math.abs(rect.x + rect.width / 2 - width / 2), Math.abs(rect.y + rect.height / 2 - height / 2),
        Math.abs(rect.width - Math.min(380, width - 24)), Math.abs(shade.x), Math.abs(shade.y),
        Math.abs(shade.width - width), Math.abs(shade.height - height))
    }).toBeLessThan(3)
    await expect(modal.getByRole('button', { name: '确认删除' })).toBeInViewport({ ratio: 1 })
    await expect(panel).toHaveCSS('opacity', '1')
    await page.screenshot({ path: '../data/artifacts/admin-layout-provider-confirm-' + width + '.png', animations: 'disabled' })
  }
  await modal.getByRole('button', { name: '取消' }).click()
  await expect(modal).toBeHidden()
  await expect(remove).toBeVisible()
  await remove.click()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  expect(calls).toEqual(['read'])
})
