import { cleanup, computed, effect, host, signal, Text, View, windowSize } from 'nsh'
import { pluginStatus, type Capability, type Plugin } from '../plugin-ui'
import { palette } from './palette'
import { Panel, type PageProps } from './Panel'
import { Action, request } from './OpsControls'
import { Label, surface } from './DataControls'
import { draft, PluginConfig } from './PluginConfig'
import { ConnectorAuth, ExternalLink, RuntimeExtensions } from './PluginExtras'
import { PluginCapabilities } from './PluginCapabilities'
import { PluginHistory, Watches } from './PluginActivity'

const guides: Record<string, { help: string, url?: string }> = {
  douyin: { help: '使用抖音官方 CLI 1.0.12，扫码授权后查询作品、收藏与作品文本。', url: 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md' },
  'tencent-docs': { help: '打开官方授权页取得个人 Token，回填后由云团验证并保存连接。', url: 'https://docs.qq.com/open/auth/mcp.html' },
  'quark-drive': { help: '发起账号授权，在官方页面登录后回填授权结果。', url: 'https://github.com/quark-clouddrive/quarkclouddrive_offical' },
  qzone: { help: '使用 NapCat 当前登录的 QQ 账号，无需另填 Cookie。发布由超级管理员授权。' },
}
const tabs = [
  { id: 'overview', label: '概览' }, { id: 'config', label: '连接配置' }, { id: 'skills', label: 'Skills / Tools' },
  { id: 'links', label: '分享守护' }, { id: 'runtime', label: '运行记录' },
]
const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 } as const
let next = 0

export function PluginSettings(props: PageProps) {
  const session = 'plugin-' + ++next
  const path = props.url.split('?')[0]
  const name = decodeURIComponent(path.split('/')[2])
  const guide = guides[name], connector = !!guide?.url
  const options = tabs.filter(t => t.id !== 'links' || name === 'quark-drive')
  const tab = computed(() => options.find(t => t.id === props.url.match(/[?&]tab=([^&]+)/)?.[1])?.id || 'overview')
  const colors = computed(() => palette(props.dark, props.preset))
  const plugin = signal<Plugin | null>(null), form = signal<ReturnType<typeof draft> | null>(null)
  const capabilities = signal<Capability[]>([]), advanced = signal(false), busy = signal(false), editing = signal(false)
  const authorizing = signal(false), loading = signal(true), saved = signal(false)
  const error = signal(''), loadError = signal(''), notice = signal(''), connection = signal('')
  const dirty = computed(() => !!form()?.dirty())
  const blocked = computed(() => busy() || !!plugin()?.updating || !!plugin()?.pending_restart)
  const status = computed(() => pluginStatus(plugin() || { name, enabled: false, loaded: false }, busy()))
  const commands = computed(() => [...new Set((plugin()?.skills || []).flatMap(s => s.commands || []))])
  const feedback = computed(() => !saved() || dirty() ? '' : busy() || plugin()?.updating ? '已提交配置，正在后台应用' :
    loadError() ? '配置已提交，等待重新读取状态' : plugin()?.error || plugin()?.pending_reload || plugin()?.pending_restart ?
      '请查看插件当前状态' : '配置已应用')
  let stopped = false, revision = 0, fetching = false, last = '', lastCaps = ''
  function navigate(id: string) {
    if (editing()) return
    const query = (props.url.split('?')[1] || '').split('&').filter(v => v && !v.startsWith('tab='))
    host.post('app.replace', { url: path + '?' + [...query, 'tab=' + id].join('&') })
  }
  async function load(poll: boolean, skills: boolean, reset = false) {
    if (stopped || (poll && (busy() || editing() || fetching))) return
    const seq = ++revision
    fetching = true
    try {
      const result = await request<{ plugin: Plugin | null, capabilities?: Capability[], skipped?: boolean }>(
        'plugin.read', { name, session, poll, skills })
      if (stopped || seq !== revision || result.skipped) return
      const p = result.plugin
      const signature = JSON.stringify(p)
      if (signature !== last || reset) {
        last = signature
        plugin.set(p)
        if (reset || !dirty() || !p) form.set(p ? draft(p) : null)
      }
      if (result.capabilities && !editing()) {
        const key = JSON.stringify(result.capabilities)
        if (key !== lastCaps) { capabilities.set(result.capabilities); lastCaps = key }
      }
      loadError.set('')
    } catch (e) { if (!stopped && seq === revision) loadError.set((e as Error).message) }
    finally { if (seq === revision && !stopped) { loading.set(false); fetching = false } }
  }
  async function write(action: 'config' | 'toggle' | 'probe') {
    const p = plugin(), d = form()
    if (!p || !d || blocked() || authorizing() || editing() || (action !== 'config' && dirty())) return
    busy.set(true)
    error.set('')
    notice.set('')
    connection.set('')
    try {
      if (action === 'probe') {
        const result = await request<{ summary: string }>('plugin.probe', { name })
        if (!stopped) connection.set(result.summary || '连接检查已完成')
        return
      }
      if (action === 'config') {
        saved.set(false)
        await request('plugin.config', { name, settings: d.serialize(p) })
        if (stopped) return
        saved.set(true)
        form.set(draft(p))
        last = ''
      } else {
        const result = await request<{ applying: boolean }>('plugin.toggle', { name, enabled: !p.enabled })
        if (stopped) return
        notice.set(result.applying ? '插件状态正在应用' : '插件状态已更新')
      }
      await load(false, tab() === 'skills', true)
    } catch (e) { if (!stopped) error.set((e as Error).message) }
    finally { if (!stopped) busy.set(false) }
  }
  effect(() => { load(false, tab() === 'skills') })
  const timer = setInterval(() => load(true, tab() === 'skills'), 2500)
  cleanup(() => { stopped = true; clearInterval(timer); host.post('plugin.cancel', { session }) })
  return (
    <Panel page={props} title={plugin()?.display_name || name} subtitle={plugin()?.presentation?.purpose || plugin()?.description}
      back={{ label: '返回插件列表', onPress: () => host.post('app.navigate', { url: '/plugins' }) }}
      notice={plugin() ? status().label : ''} tone={status().tone === 'success' ? 'ok' : status().tone === 'error' ? 'danger' : 'muted'}
      toggle={plugin() ? { label: '启用插件', checked: !!plugin()?.enabled, disabled: blocked() || dirty() || editing() || authorizing(),
        onPress: () => write('toggle') } : undefined}
      tabLabel="插件详情" tabs={plugin() ? options.map(t => ({ label: t.label, selected: tab() === t.id, disabled: editing(), onPress: () => navigate(t.id) })) : []}
      warning={plugin()?.error || (plugin()?.pending_reload ? '配置尚未应用，请检查连接配置后重试。' : '')}
      alert={plugin()?.pending_restart ? '插件无法安全停止，需要重启云团服务。' : ''}>
      <If when={loadError()}>
        <View style={row}>
          <Text role="alert" style={{ color: colors().danger }}>{loadError()}</Text>
          <Action colors={colors()} label="重试" onPress={() => load(false, tab() === 'skills')} />
        </View>
      </If>
      <If when={loading()}><Text role="status" style={{ color: colors().muted }}>正在获取插件详情…</Text></If>
      <If when={!loading() && !plugin() && !loadError()}><Label colors={colors()} text="该插件不存在或未编译安装" /></If>
      <If when={notice()}><Label colors={colors()} text={notice()} /></If>
      <If when={error()}>
        <View style={row}>
          <Text role="alert" style={{ color: colors().danger }}>{error()}</Text>
          <Action colors={colors()} label="关闭" onPress={() => error.set('')} />
        </View>
      </If>
      <If when={plugin()}>
        {p => (
          <View role="tabpanel" accessibilityLabel={options.find(t => t.id === tab())?.label} style={{ gap: 16 }}>
            <If when={tab() === 'overview'}>
              <View style={{ gap: 16, flexDirection: windowSize().width < 900 ? 'column' : 'row' }}>
                <View style={{ ...surface(colors()), flexGrow: 1, flexBasis: windowSize().width < 900 ? undefined : 0, minWidth: 0 }}>
                  <Label strong colors={colors()} text="命令入口" />
                  <Each of={commands()} key="index">{v => <Label colors={colors()} text={v()} />}</Each>
                  <If when={!commands().length}><Label colors={colors()} muted text="启用插件后显示可用命令" /></If>
                  <If when={p().presentation?.examples?.length}>
                    <Label colors={colors()} muted text="用法示例" />
                    <Each of={p().presentation?.examples || []} key="index">{v => <Label colors={colors()} text={v()} />}</Each>
                  </If>
                </View>
                <View style={{ ...surface(colors()), flexGrow: 1, flexBasis: windowSize().width < 900 ? undefined : 0, minWidth: 0 }}>
                  <Label colors={colors()} strong text={connector ? '连接与授权' : '使用设置'} />
                  <If when={guide || p().requires_onebot}>
                    <Label colors={colors()} text={guide?.help || '通过 OneBot 执行，实际调用受当前 QQ 账号和所在会话的权限约束。'} />
                  </If>
                  <View style={row}>
                    <Action colors={colors()} label={connector ? '前往连接账号' : '前往配置'} onPress={() => navigate('config')} />
                    <Action colors={colors()} label="查看能力与授权" onPress={() => navigate('skills')} />
                  </View>
                  <If when={guide?.url}><ExternalLink colors={colors()} url={guide?.url || ''} label="查看官方授权及安装说明 ↗" /></If>
                </View>
              </View>
            </If>
            <If when={tab() === 'config'}>
              <If when={name === 'self-manager'}><RuntimeExtensions colors={colors()} disabled={!p().loaded || blocked()} /></If>
              <If when={connector}>
                <ConnectorAuth colors={colors()} name={name} disabled={blocked() || dirty()} onConnected={() => load(false, false)}
                  onBusy={v => authorizing.set(v)} />
                <View style={row}>
                  <Action colors={colors()} label="检查连接" disabled={!p().enabled || !p().loaded || !!p().error || !!p().pending_reload ||
                    blocked() || dirty() || authorizing()} onPress={() => write('probe')} />
                  <Action colors={colors()} label={advanced() ? '收起高级配置' : '高级配置与调用限制'} onPress={() => advanced.set(!advanced())} />
                </View>
                <If when={connection()}><Label colors={colors()} text={connection()} /></If>
              </If>
              <If when={!connector || advanced() ? form() : null}>
                {d => <PluginConfig colors={colors()} draft={d()} disabled={busy() || authorizing() || !!p().pending_restart}
                  updating={!!p().updating} feedback={feedback()} undo={() => { saved.set(false); form.set(draft(p())) }} save={() => write('config')} />}
              </If>
            </If>
            <If when={tab() === 'skills'}>
              <PluginCapabilities colors={colors()} session={session} plugin={p()} capabilities={capabilities()} disabled={busy()}
                busy={value => editing.set(value)} updated={cap => {
                  lastCaps = ''
                  capabilities.set(capabilities().map(c => c.kind === cap.kind && c.name === cap.name ? cap : c))
                }} />
            </If>
            <If when={tab() === 'links'}><Watches colors={colors()} session={session} /></If>
            <If when={tab() === 'runtime'}><PluginHistory colors={colors()} session={session} plugin={p()} /></If>
          </View>
        )}
      </If>
    </Panel>
  )
}
