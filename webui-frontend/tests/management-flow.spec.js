import { expectCentered } from './modal-geometry.js'
import {expect,test} from '@playwright/test'
async function setup(page){
 await page.addInitScript(()=>localStorage.setItem('yt_token','test-only'))
 await page.routeWebSocket('**/ws**',()=>{})
 const state={policy:{owner_qq:'123',configured_owner_qq:'123',connections:[
  {id:'onebot',state:'online',account:'45678'},{id:'qq_official',state:'online',account:'987'}
 ],configured_official_owners:['qq-official_group_987_room/member'],official_owners:['qq-official_group_987_room/member'],grants:[],restart_supported:true},plugins:[{name:'anysearch',display_name:'采苓',version:'1',revision:'v1',enabled:true,loaded:true}],history:[]}
 const writes=[]
 await page.route('**/api/**',route=>{
  const req=route.request(),path=new URL(req.url()).pathname
  if(path==='/api/management')return route.fulfill({json:state})
  if(req.method()==='GET')return route.fulfill({json:{}})
  const body=req.postDataJSON();writes.push({path,body})
  if(path==='/api/management/permissions')state.policy.grants=body.grants
  if(path==='/api/management/owner'){
   if(body.action==='start'){
    state.verification=body.scope
    return route.fulfill({json:{id:'fixture-'+body.scope,command:'/验证主人 test-code',account:body.scope==='onebot'?'45678':'987',expires_in:state.expires || 180}})
   }
   if(body.action==='check')return route.fulfill({json:{sender:state.sender||null}})
   if(body.action==='confirm'){
    if(state.verification==='onebot')state.policy.configured_owner_qq=body.sender
    else state.policy.configured_official_owners.push(body.sender)
    if(body.enable_login)state.policy.login_owner=body.sender
   }
   if(body.action==='disable_login')state.policy.login_owner=null
   if(body.action==='remove')state.policy.configured_official_owners=state.policy.configured_official_owners.filter(x=>x!==body.sender)
   return route.fulfill({json:{ok:true}})
  }
  if(path==='/api/management/plugins'){
   state.plugins[0].revision='v2'
   state.history.unshift({id:1,ts:1800000000,record:{actor:'webui',action:body.operation,plugin:body.plugin,status:'applied'}})
   return route.fulfill({json:{status:'applied',message:'操作已生效'}})
  }
  if(path==='/api/config/restart')return route.fulfill({json:{ok:true,msg:'云团正在收尾并重启，请稍后刷新'}})
  return route.fulfill({json:{ok:true}})
 })
 return{state,writes}
}
test('owner grants are explicit per plugin, drafts survive refresh and changes carry revision',async({page})=>{
 const {state,writes}=await setup(page)
 await page.setViewportSize({width:1440,height:1000})
 await page.goto('/management')
 await expect(page.getByText('当前主人 123',{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'添加管理员'}).click()
 await page.getByLabel('管理员 QQ 1').fill('456')
 await page.getByRole('combobox', { name: '管理员插件 1' }).click();await page.getByRole('option', { name: '采苓', exact: true }).click()
 await page.getByText('修改常规配置',{exact:true}).click()
 await page.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(page.getByLabel('管理员 QQ 1')).toHaveValue('456')
 await page.getByRole('button',{name:'保存授权'}).click()
 await expect.poll(() => writes.length).toBe(1)
 expect(writes[0]).toEqual({path:'/api/management/permissions',body:{grants:[{qq:'456',plugins:['anysearch'],configure:true,toggle:false,reload:false}]}})
 await page.getByRole('button',{name:'重载',exact:true}).click()
 await expect(page.getByText('操作已生效',{exact:true})).toBeVisible()
 expect(writes[1].body).toEqual({plugin:'anysearch',operation:'reload',revision:'v1'})
 await expect(page.getByRole('region', { name: '管理记录' })).toContainText('已生效')
 await expect(page.getByRole('textbox', { name: '主人 QQ ID' })).toHaveCount(0)
 await expect(page.getByText('机器人 QQ  45678')).toBeVisible()
 await page.getByRole('button',{name:'验证 OneBot 主人'}).click()
 await expect(page.getByText('/验证主人 test-code')).toBeVisible()
 state.sender='789'
 await page.getByRole('button',{name:'绑定主人',exact:true}).click()
 await expectCentered(page)
 expect(writes.some(w=>w.body.action==='confirm')).toBe(false)
 await page.getByRole('button',{name:'确认保存'}).click()
 await expect.poll(()=>writes.find(w=>w.body.action==='confirm')?.body).toEqual({action:'confirm',sender:'789',enable_login:false,id:'fixture-onebot'})
 await expect(page.getByText('新主人 789 已保存，重启云团后生效。')).toBeVisible()
 await expect(page.getByText('当前主人 123',{exact:true})).toBeVisible()
 await page.screenshot({path:'test-results/management-desktop.png',fullPage:true})
 await page.setViewportSize({width:390,height:844})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
 await page.getByRole('button',{name:'切换主题'}).click()
 await expect(page.locator('html')).toContainClass('dark')
 await page.screenshot({path:'test-results/management-mobile-dark.png',fullPage:true})
})
test('failed requests retain grants and restart requires a deliberate click',async({page})=>{
 const {writes}=await setup(page)
 await page.route('**/api/management/permissions',route=>route.fulfill({status:400,json:{error:'管理员 QQ 必须是完整数字 ID'}}))
 await page.goto('/management')
 await page.getByRole('button',{name:'添加管理员'}).click()
 await page.getByLabel('管理员 QQ 1').fill('bad-id')
 await page.getByRole('button',{name:'保存授权'}).click()
 await expect(page.getByText('管理员 QQ 必须是完整数字 ID')).toBeVisible()
 await expect(page.getByLabel('管理员 QQ 1')).toHaveValue('bad-id')
 await page.locator('#app').getByRole('button',{name:'重启云团',exact:true}).click()
 await expectCentered(page)
 expect(writes).toEqual([])
 await page.getByRole('button',{name:'取消',exact:true}).click()
 await expect(page.getByRole('dialog', { name: '操作确认' })).toBeHidden()
 expect(writes).toEqual([])
 await page.locator('#app').getByRole('button',{name:'重启云团',exact:true}).click()
 await page.getByRole('dialog',{name:'操作确认'}).getByRole('button',{name:'重启云团',exact:true}).click()
 await expect(page.getByText('云团正在收尾并重启，请稍后刷新')).toBeVisible()
 expect(writes).toHaveLength(1)
 expect(writes[0].path).toBe('/api/config/restart')
})

test('official private proof is separate from group permissions and console enrollment is reversible',async({page, context})=>{
 const {state,writes}=await setup(page)
 await context.grantPermissions(['clipboard-read','clipboard-write'])
 await page.goto('/platform')
 await page.getByRole('button',{name:'验证主人账号'}).click()
 await expect(page).toHaveURL(/\/management$/)
 await expect(page.getByLabel('官方主人绑定标识')).toHaveCount(0)
 await expect(page.getByText('AppID  987')).toBeVisible()
 await page.getByRole('button',{name:'验证官方私聊'}).click()
 await page.getByRole('button',{name:'复制指令'}).click()
 await expect(page.getByRole('button',{name:'已复制'})).toBeVisible()
 expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('/验证主人 test-code')
 await expect(page.getByRole('button',{name:'绑定并开启 QQ 登录'})).toHaveCount(0)
 state.sender='qq-official_user_987_mine'
 await page.getByRole('button',{name:'绑定并开启 QQ 登录'}).click()
 await expectCentered(page)
 expect(state.policy.login_owner).toBeUndefined()
 await page.getByRole('button',{name:'确认保存'}).click()
 await expect(page.getByRole('dialog',{name:'操作确认'})).toBeHidden()
 await expect(page.getByText('官方身份已保存，重启云团后生效。')).toBeVisible()
 await expect(page.getByText('登录收码 · 私聊 987_mine')).toBeVisible()
 expect(writes.find(w=>w.body.action==='confirm').body).toEqual({action:'confirm',id:'fixture-official',sender:state.sender,enable_login:true})
 expect(state.policy.configured_owner_qq).toBe('123')
 expect(state.policy.configured_official_owners).toEqual(['qq-official_group_987_room/member',state.sender])
 await page.getByRole('button',{name:'关闭 QQ 登录'}).click()
 await page.getByRole('button',{name:'确认保存'}).click()
 await expect(page.getByRole('dialog',{name:'操作确认'})).toBeHidden()
 await expect(page.getByText('已关闭 QQ 验证码登录，仍可使用密码。')).toBeVisible()
 expect(state.policy.login_owner).toBeNull()
 await page.getByRole('button',{name:'移除官方身份 '+state.sender}).click()
 await page.getByRole('button',{name:'确认保存'}).click()
 await expect(page.getByRole('dialog',{name:'操作确认'})).toBeHidden()
 await expect.poll(()=>state.policy.configured_official_owners).toEqual(['qq-official_group_987_room/member'])
})

test('cancel, expiry and disconnected channels never write an owner', async({page})=>{
 const {state,writes}=await setup(page)
 state.policy.connections[0].state='offline'
 await page.setViewportSize({width:370,height:790})
 await page.goto('/management')
 await expect(page.getByRole('button',{name:'验证 OneBot 主人'})).toBeDisabled()
 await page.getByRole('button',{name:'验证官方私聊'}).click()
 await page.getByRole('button',{name:'取消验证'}).click()
 await expect.poll(()=>writes.some(w=>w.body.action==='cancel')).toBe(true)
 state.expires=1
 await page.getByRole('button',{name:'验证官方私聊'}).click()
 await expect(page.getByText('验证已过期，请重新发起')).toBeVisible()
 expect(writes.some(w=>w.body.action==='confirm')).toBe(false)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
