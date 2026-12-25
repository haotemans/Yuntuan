import { expect, test } from '@playwright/test'

test('NSH guards deep links, initializes the account and handles an expired session', async ({ page }) => {
  let authorized = false
  const failures = []
  page.on('pageerror', error => failures.push(error.message))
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
  await password.fill('wrong')
  await page.getByText('完成设置并登录').click()
  await expect(page.getByText('密码错误')).toBeVisible()
  await password.fill('mock-password')
  await password.press('Enter')
  await expect(page).toHaveURL(/\/chat$/)
  await expect(page.locator('.chat-layout')).toBeVisible()
  authorized = false
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByPlaceholder('设置初始管理员密码')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('yt_token'))).toBeNull()
  expect(failures).toEqual([])
})
