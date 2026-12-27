import { expect, test } from '@playwright/test'

test('shows separate running platforms and saves QQ official credentials without cross-channel memory links', async ({page}) => {
  const napcat = {enabled:true,listen_addr:'127.0.0.1:6199',token:'***'}
  let config = {napcat,qq_official:{enabled:false,app_id:'',app_secret:'',memory_links:{member:'12345'}}}
  const writes = []
  await page.addInitScript(() => localStorage.setItem('yt_token','fixture'))
  await page.routeWebSocket('**/ws**', () => {})
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/platforms') {
      return route.fulfill({json:{platforms:[
        {id:'onebot',state:'online',account:'9999'},
        {id:'qq_official',state:'disabled',account:null},
      ]}})
    }
    if (path === '/api/config' && route.request().method() === 'POST') {
      const next = route.request().postDataJSON().config
      writes.push(next)
      config = {...next,qq_official:{...next.qq_official,app_secret:'***'}}
      return route.fulfill({json:{ok:true,requires_restart:['qq_official（重启云团后生效）']}})
    }
    return route.fulfill({json:path === '/api/config' ? {config} : {}})
  })
  await page.setViewportSize({width:390,height:780})
  await page.goto('/platform')
  const onebot = page.getByRole('region', { name: 'OneBot 11', exact: true })
  const official = page.getByRole('region', { name: 'QQ 官方机器人', exact: true })
  await expect(official).toContainText('支持文字、单张图片、表情与生图结果回复')
  await expect(onebot.getByText('已连接',{exact:true})).toBeVisible()
  await expect(onebot.getByText('9999',{exact:true})).toBeVisible()
  await expect(official.getByText('未启用',{exact:true})).toBeVisible()
  const open = async card => card.getByRole('button',{name:'接入设置'}).click()
  const one = page.getByRole('dialog',{name:'OneBot 11 · 接入设置'})
  const qq = page.getByRole('dialog',{name:'QQ 官方机器人 · 接入设置'})
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  await open(onebot)
  const draft = one.getByRole('textbox', { name: '监听地址', exact: true })
  await draft.fill('127.0.0.1:6200')
  await one.getByRole('button',{name:'关闭'}).click()
  await open(official)
  await qq.getByRole('switch').click()
  await qq.getByRole('textbox',{name:'AppID',exact:true}).fill('123456')
  const secret = qq.locator('input[type=password]').and(qq.getByLabel('AppSecret',{exact:true}))
  await secret.fill('fixture-secret')
  await qq.getByRole('button',{name:'保存配置',exact:true}).click()
  await expect(qq.getByRole('status')).toHaveText('已保存，重启云团后生效。')
  expect(writes).toEqual([{napcat,qq_official:{enabled:true,app_id:'123456',app_secret:'fixture-secret'}}])
  await expect(secret).toHaveValue('')
  await expect(secret).toHaveAttribute('placeholder','已设置，留空保留原值')
  await qq.getByRole('button',{name:'关闭'}).click()
  await open(onebot)
  await expect(draft).toHaveValue('127.0.0.1:6200')
  await one.getByRole('button',{name:'关闭'}).click()
  await expect(official.getByRole('textbox',{name:'跨通道记忆关联'})).toHaveCount(0)
  await expect(official.getByText('未启用',{exact:true})).toBeVisible()
  expect(await page.getByRole('group', { name: '接入平台配置' }).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})
