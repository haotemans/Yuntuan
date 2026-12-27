import { expectCentered } from './modal-geometry.js'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const defaults = {
  content: readFileSync(new URL('../../crates/core/src/personality/default.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n'),
  reply_examples: JSON.parse(readFileSync(new URL('../../crates/core/src/personality/examples.json', import.meta.url), 'utf8')),
}

async function openPersonality(page, { saveError = false, reviewError = false } = {}) {
  const versions = [{ version_no: 1, content: '旧版性格', reply_examples: [], active: true, note: '旧版', created_at: 1 }]
  const writes = []
  const experienceWrites = []
  const items = []
  await page.addInitScript(() => localStorage.setItem('yt_token', 'test-only'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/personality/experience/review') {
      expect(request.method()).toBe('POST')
      experienceWrites.push('review')
      if (reviewError) return route.fulfill({ status: 500, json: { error: '模拟复盘失败' } })
      items.push(
        { key: 'example', text: '用一个贴近问题的小例子。', enabled: true, shared: true, channels: 2, observations: 3, corrections: 1, updated_at: 4 },
        { key: 'tone', text: '认真讨论时收起玩笑。', enabled: true, shared: false, channels: 1, observations: 1, corrections: 1, updated_at: 3 },
        { key: 'verify', text: '说明怎样验证。', enabled: true, shared: false, channels: 1, observations: 1, corrections: 0, updated_at: 2 },
      )
      return route.fulfill({ json: { status: 'completed', inspected: 6, learned: 5 } })
    }
    if (path === '/api/personality/experience') {
      if (request.method() === 'GET') return route.fulfill({ json: { items } })
      const change = request.postDataJSON()
      experienceWrites.push(change)
      items.find(row => row.key === change.key).enabled = change.enabled
      return route.fulfill({ json: { ok: true } })
    }
    if (path === '/api/personality/defaults') return route.fulfill({ json: defaults })
    if (path === '/api/personality/versions' && request.method() === 'GET') {
      return route.fulfill({ json: { versions: [...versions].reverse().map(v => ({ ...v, content_len: v.content.length, reply_examples_count: v.reply_examples.length })) } })
    }
    if (path === '/api/personality/versions' && request.method() === 'POST') {
      writes.push(request.postDataJSON())
      if (saveError) return route.fulfill({ status: 400, json: { error: '模拟保存失败' } })
      versions.forEach(v => { v.active = false })
      const saved = { ...structuredClone(request.postDataJSON()), version_no: versions.length + 1, active: true, created_at: 2 }
      versions.push(saved)
      return route.fulfill({ json: { ok: true, version_no: saved.version_no } })
    }
    if (path.startsWith('/api/personality/versions/')) {
      return route.fulfill({ json: versions.find(v => v.version_no === Number(path.split('/').at(-1))) })
    }
    if (path.startsWith('/api/personality/rollback/')) {
      const source = versions.find(v => v.version_no === Number(path.split('/').at(-1)))
      versions.forEach(v => { v.active = false })
      const saved = { ...structuredClone(source), version_no: versions.length + 1, active: true, note: `回滚自 v${source.version_no}` }
      versions.push(saved)
      return route.fulfill({ json: { ok: true, version_no: saved.version_no } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/personality')
  await expect(page.getByPlaceholder('输入人物性格系统提示词')).toHaveValue('旧版性格')
  return { versions, writes, experienceWrites }
}

test('experience is read-only on open, review and pause preserve the core persona draft', async ({ page }) => {
  const { versions, writes, experienceWrites } = await openPersonality(page)
  const panel = page.getByRole('region', { name: '云团的经验' })
  await expect(panel).toContainText('还没有积累经验')
  expect(experienceWrites).toEqual([])
  const prompt = page.getByPlaceholder('输入人物性格系统提示词')
  await prompt.fill('此处保留我的草稿')
  await panel.getByRole('button', { name: '复盘一次' }).click()
  await expect(panel).toContainText('已复盘 6 次互动，新增 5 条经验')
  await expect(panel).toContainText('跨渠道通用 · 2 个渠道 · 3 次反馈')
  await expect(panel).toContainText('仅原会话')
  await panel.getByRole('button', { name: '查看全部 3 类经验' }).click()
  await expect(panel).toContainText('说明怎样验证')
  await panel.getByRole('button', { name: /暂停经验 用一个/ }).click()
  await expect(panel).toContainText('已暂停这类经验')
  await panel.getByRole('button', { name: /恢复经验 用一个/ }).click()
  await expect(panel).toContainText('已恢复这类经验')
  expect(experienceWrites).toEqual(['review', { key: 'example', enabled: false }, { key: 'example', enabled: true }])
  await expect(prompt).toHaveValue('此处保留我的草稿')
  expect(versions).toHaveLength(1)
  expect(writes).toHaveLength(0)
})

test('failed review is visible on a narrow screen without losing the persona draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openPersonality(page, { reviewError: true })
  const prompt = page.getByPlaceholder('输入人物性格系统提示词')
  await prompt.fill('保留人设')
  await page.getByRole('button', { name: '复盘一次' }).click()
  await expect(page.getByText('模拟复盘失败')).toBeVisible()
  await expect(prompt).toHaveValue('保留人设')
  await expect(page.getByRole('button', { name: '复盘一次' })).toBeEnabled()
})

test('template and edited Q&A survive saving and reload; rollback restores both fields', async ({ page }) => {
  const { versions } = await openPersonality(page)
  await page.getByRole('button', { name: '载入云团模板' }).click()
  await expect(page.getByRole('group', { name: /^示例 \d+$/ })).toHaveCount(12)
  await expect(page.getByPlaceholder('输入人物性格系统提示词')).toHaveValue(defaults.content)
  await page.getByRole('button', { name: '删除示例 12', exact: true }).click()
  await page.getByRole('button', { name: '添加一问一答' }).click()
  await page.getByRole('textbox', { name: '用户提问', exact: true }).last().fill('测试保存问题')
  await page.getByRole('textbox', { name: '云团回复', exact: true }).last().fill('简洁且俏皮的回答。')
  await page.getByRole('button', { name: '保存并激活新版本' }).click()
  await expect(page.getByText('已保存 v2 并设为当前生效版本')).toBeVisible()
  expect(versions[1].reply_examples[11]).toEqual({ question: '测试保存问题', answer: '简洁且俏皮的回答。' })
  await page.reload()
  await expect(page.getByRole('textbox', { name: '云团回复', exact: true }).last()).toHaveValue('简洁且俏皮的回答。')
  const old = page.getByRole('group', { name: /^版本 v\d+$/ }).filter({ has: page.getByText('v1', { exact: true }) })
  await old.getByRole('button', { name: '回滚', exact: true }).click()
  await expectCentered(page, '回滚人设')
  await page.getByRole('button', { name: '确认', exact: true }).click()
  await expect(page.getByPlaceholder('输入人物性格系统提示词')).toHaveValue('旧版性格')
  await expect(page.getByRole('group', { name: /^示例 \d+$/ })).toHaveCount(0)
  await expect(page.getByRole('group', { name: '版本 v3' })).toContainText('当前生效')
})

test('incomplete pair is blocked and failed save keeps draft', async ({ page }) => {
  const { writes } = await openPersonality(page, { saveError: true })
  await page.getByRole('button', { name: '添加一问一答' }).click()
  await page.getByRole('textbox', { name: '用户提问', exact: true }).fill('还未填写回答')
  await page.getByRole('button', { name: '保存并激活新版本' }).click()
  await expect(page.getByText('第 1 组示例的问题和回答都不能为空')).toBeVisible()
  expect(writes).toHaveLength(0)
  await page.getByRole('textbox', { name: '云团回复', exact: true }).fill('不要丢失这条回答')
  await page.getByRole('button', { name: '保存并激活新版本' }).click()
  await expect(page.getByText('模拟保存失败')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '云团回复', exact: true })).toHaveValue('不要丢失这条回答')
  expect(writes).toHaveLength(1)
})

test('versions compare question and answer changes even when prompt is unchanged', async ({ page }) => {
  await openPersonality(page)
  await page.getByRole('button', { name: '添加一问一答' }).click()
  await page.getByRole('textbox', { name: '用户提问', exact: true }).fill('示例对比问题')
  await page.getByRole('textbox', { name: '云团回复', exact: true }).fill('示例对比回答')
  await page.getByRole('button', { name: '保存并激活新版本' }).click()
  await expect(page.getByRole('group', { name: /^版本 v\d+$/ })).toHaveCount(2)
  await page.getByRole('checkbox').nth(0).check()
  await page.getByRole('checkbox').nth(1).check()
  await expect(page.getByRole('region', { name: '版本差异对比' })).toContainText('示例对比问题')
  await expect(page.getByRole('region', { name: '版本差异对比' })).toContainText('示例对比回答')
})
