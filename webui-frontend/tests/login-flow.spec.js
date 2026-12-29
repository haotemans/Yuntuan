import { expect, test } from '@playwright/test'
import { expectAutofillSurface } from './autofill.js'

test('NSH guards deep links, initializes the account and handles an expired session', async ({ page }) => {
  let authorized = false
  const failures = []
  page.on('pageerror', error => { failures.push(error.message); console.error(error.message) })
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('401')) console.error(message.text())
  })
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/status') return route.fulfill({ json: { need_setup: !authorized } })
    if (path === '/api/auth/login') {
      if (request.postDataJSON().password !== 'mock-password') {
        return route.fulfill({ status: 401, json: { error: '密码错误' } })
      }
      authorized = true
      return route.fulfill({ json: { token: 'session-test-only' } })
    }
    if (!authorized || request.headers().authorization !== 'Bearer session-test-only') {
      return route.fulfill({ status: 401, json: { error: '会话已过期' } })
    }
    return route.fulfill({ json: { sessions: [], model_ready: true } })
  })
  await page.goto('/plugins/qq')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByText('初始化管理员密码', { exact: true })).toBeVisible()
  const password = page.getByPlaceholder('设置初始管理员密码')
  await expect(password).toHaveAttribute('autocomplete', 'new-password')
  await password.fill('wrong')
  await page.getByText('完成设置并登录').click()
  await expect(page.getByText('密码错误')).toBeVisible()
  await password.fill('mock-password')
  await password.press('Enter')
  await expect(page).toHaveURL(/\/chat$/)
  await expect(page.getByRole('main', { name: '聊天工作台' })).toBeVisible()
  authorized = false
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByPlaceholder('设置初始管理员密码')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('yt_token'))).toBeNull()
  expect(failures).toEqual([])
})

test('navigating between native NSH pages preserves history', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt_token', 'session-test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  const replies = {
    '/api/config': { config: {} },
    '/api/backup/list': { backups: [{ name: 'sample.zip', size_bytes: 100, created_at: 1700000000 }] },
    '/api/mcp/list': { servers: [] },
    '/api/kb/status': { enabled: true, docs: 321 },
  }
  await page.route('**/api/**', route => route.fulfill({
    json: replies[new URL(route.request().url()).pathname] ?? {},
  }))
  await page.goto('/backup')
  await expect(page.getByRole('group', { name: 'sample.zip' }).getByText('sample.zip')).toBeVisible()
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('link', { name: '配置', exact: true }).click()
  await nav.getByRole('link', { name: 'MCP 服务', exact: true }).click()
  await page.getByRole('button', { name: '新增服务' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: '取消' }).click()
  await nav.getByRole('link', { name: '记忆', exact: true }).click()
  await nav.getByRole('link', { name: '知识库', exact: true }).click()
  await expect(page.getByText('321', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/memories$/)
  await page.goBack()
  await expect(page.getByText('暂未配置 MCP 服务')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/models$/)
  await page.goBack()
  await expect(page.getByRole('group', { name: 'sample.zip' }).getByText('sample.zip')).toBeVisible()
})

test('saved-password autofill blends into the login field in both themes', async ({ page }) => {
  await page.route('**/api/auth/status', route => route.fulfill({ json: { need_setup: false } }))
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.goto('/login')
  const password = page.getByPlaceholder('输入管理员密码')
  await expect(password).toHaveAttribute('autocomplete', 'current-password')
  await password.fill('fixture')
  await expectAutofillSurface(page, '[aria-label="输入密码"] input')
  await page.getByRole('button', { name: '切换主题' }).click()
  await expect(page.locator('html')).toContainClass('dark')
  await expectAutofillSurface(page, '[aria-label="输入密码"] input')
  await page.getByRole('button', { name: '显示密码' }).click()
  await expect(password).toHaveValue('fixture')
  await expect(password).toHaveAttribute('autocomplete', 'current-password')
})

test('the local cloud illustration, sign in and light toggle adapt to a narrow screen', async ({ page }) => {
  await page.route('**/api/auth/status', route => route.fulfill({ json: { need_setup: false } }))
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: '管理员登录', level: 1 })).toBeVisible()
  const image = page.locator('.yt-glass-cloud')
  await expect.poll(() => image.evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole('button', { name: '切换主题' }).click()
  await expect(page.locator('html')).toContainClass('dark')
  await expect(page.getByRole('button', { name: '登录控制台' })).toBeInViewport()
  expect(await page.getByRole('main').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.getByPlaceholder('输入管理员密码').fill('fixture')
  await page.getByRole('button', { name: '显示密码' }).click()
  await expect(page.getByRole('button', { name: '隐藏密码' })).toBeVisible()
})
