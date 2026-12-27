import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog, Link, Popover } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'
import { Action, Field } from './ProfileFields'

type Grant = { qq: string, plugins: string[], configure: boolean, toggle: boolean, reload: boolean }
type Plugin = {
  name: string, display_name: string, version: string, revision: string, updating: boolean,
  enabled: boolean, loaded: boolean, pending_restart: boolean, pending_reload: boolean, has_error: boolean
}
type Policy = {
  owner_qq?: string, configured_owner_qq?: string, official_owners?: string[], configured_official_owners?: string[],
  grants?: Grant[], restart_supported?: boolean
}
type Entry = { id: number, time: string, record: { action: string, plugin?: string, actor: string, fields?: string[], status: string } }
type Response = { skipped?: boolean, failed?: boolean, error?: string, requires_restart?: string[], message?: string, msg?: string }
const actions: Record<string, string> = { permissions: '修改授权', configure: '修改配置', enable: '启用', disable: '停用', reload: '重载', restart: '重启云团' }
const statuses: Record<string, string> = { accepted: '已受理', applying: '正在应用', applied: '已生效', denied: '权限拒绝', failed: '未生效', attention: '需检查', superseded: '已有后续修改' }
const rights = [{ key: 'configure', label: '修改常规配置' }, { key: 'toggle', label: '启停插件' }, { key: 'reload', label: '重载插件' }] as const
const row = { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 10 }

function Jump(props: { url: string, title: string, colors: PaletteTokens }) {
  return (
    <Link href={props.url} openWith="app" onOpen={() => host.post('app.navigate', { url: props.url })}>
      <Text style={{ color: props.colors.primary, fontSize: 13 }}>{props.title}</Text>
    </Link>
  )
}

function Permissions(props: {
  grant: Grant, index: number, plugins: Plugin[], colors: PaletteTokens, locked: boolean,
  update: (changes: Partial<Grant>) => void, remove: () => void
}) {
  const open = signal(false)
  const names = computed(() => props.grant.plugins.map(name => props.plugins.find(p => p.name === name)?.display_name || name))
  const text = computed(() => ({ fontSize: 13, color: props.colors.text }))
  function choose(name: string) {
    const current = props.grant.plugins
    props.update({ plugins: current.includes(name) ? current.filter(v => v !== name) : [...current, name] })
    open.set(false)
  }
  return (
    <View style={{ ...row, paddingVertical: 12, borderTopWidth: 1, borderTopColor: props.colors.border, gap: 14 }}>
      <View style={{ minWidth: 145, flexGrow: 1, gap: 8 }}>
        <Text style={text()}>QQ ID</Text>
        <Field name={'管理员 QQ ' + (props.index + 1)} colors={props.colors} value={props.grant.qq}
          placeholder="QQ ID" disabled={props.locked} onChange={qq => props.update({ qq })} />
      </View>
      <View style={{ minWidth: 195, flex: 2, gap: 8 }}>
        <Text style={text()}>允许管理的插件</Text>
        <Popover open={open()} onOpenChange={event => { if (!props.locked) open.set(event.open) }} placement="bottom" align="start"
          popupStyle={{ backgroundColor: props.colors.surface, padding: 6, borderRadius: 10, width: Math.min(280, windowSize().width - 32),
            borderWidth: 1, borderColor: props.colors.border }}
          trigger={
            <View role="combobox" accessibilityLabel={'管理员插件 ' + (props.index + 1)}
              accessibilityState={{ expanded: open(), disabled: props.locked }}
              style={{ height: 38, paddingHorizontal: 10, justifyContent: 'center', borderWidth: 1, borderColor: props.colors.border, borderRadius: 8 }}>
              <Text style={{ ...text(), numberOfLines: 1 }}>{(names().join('、') || '请选择') + '  ⌄'}</Text>
            </View>
          }>
          <Scroll style={{ maxHeight: Math.min(windowSize().height * .5, 270) }}>
            <Each of={props.plugins} key={p => p.name}>
              {p => (
                <View role="option" accessibilityLabel={p().display_name || p().name} onPress={() => choose(p().name)}
                  accessibilityState={{ selected: props.grant.plugins.includes(p().name) }}
                  style={{ padding: 10, backgroundColor: props.grant.plugins.includes(p().name) ? props.colors.primarySoft : props.colors.surface }}>
                  <Text style={text()}>{p().display_name || p().name}</Text>
                </View>
              )}
            </Each>
          </Scroll>
        </Popover>
        <View style={{ ...row, gap: 6 }}>
          <Each of={props.grant.plugins} key={p => p}>
            {name => <Button accessibilityLabel={'移除授权 ' + name()} disabled={props.locked} onPress={() => choose(name())}
              style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 16, backgroundColor: props.colors.primarySoft }}>
              <Text style={{ fontSize: 12, color: props.colors.primary }}>
                {(props.plugins.find(p => p.name === name())?.display_name || name()) + ' ×'}
              </Text>
            </Button>}
          </Each>
        </View>
      </View>
      <View style={{ flexDirection: windowSize().width > 1000 ? 'column' : 'row', flexWrap: 'wrap', gap: 8 }}>
        <Each of={[...rights]} key={item => item.key}>
          {item => (
            <View role="checkbox" accessibilityLabel={item().label} accessibilityState={{ checked: props.grant[item().key], disabled: props.locked }}
              onPress={() => { if (!props.locked) props.update({ [item().key]: !props.grant[item().key] }) }} style={row}>
              <Text style={{ ...text(), color: props.colors.primary }}>{props.grant[item().key] ? '☑' : '☐'}</Text>
              <Text style={text()}>{item().label}</Text>
            </View>
          )}
        </Each>
      </View>
      <Action label="移除" colors={props.colors} onPress={props.remove} disabled={props.locked} />
    </View>
  )
}

export function Management(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const wide = computed(() => windowSize().width > 1000)
  const card = computed(() => ({ borderRadius: 18, borderWidth: 1, borderColor: colors().border, padding: 18, gap: 13, backgroundColor: colors().surface }))
  const heading = computed(() => ({ color: colors().text, fontSize: 16, fontWeight: '600' as const }))
  const body = computed(() => ({ fontSize: 13, lineHeight: 21, color: colors().secondary }))
  const policy = signal<Policy>({}), plugins = signal<Plugin[]>([]), history = signal<Entry[]>([])
  const owner = signal(''), official = signal(''), grants = signal<Grant[]>([])
  const grantRows = computed(() => grants().map((grant, i) => ({ grant, i })))
  const keys = computed(() => official().split(/\r?\n/).map(s => s.trim()).filter(Boolean))
  const configured = computed(() => JSON.stringify(policy().configured_official_owners || []))
  const pending = computed(() => configured() !== JSON.stringify(policy().official_owners || []))
  const loading = signal(false), saving = signal(false), dirty = signal(false), restarting = signal(false)
  const error = signal(''), notice = signal('')
  const confirm = signal<'official' | 'restart' | ''>('')
  const locked = computed(() => saving() || restarting())
  const initialized = signal(false)
  let stopped = false, generation = 0

  async function load(poll = false) {
    if (stopped || restarting() || (poll && (loading() || saving()))) return
    const id = ++generation
    loading.set(true)
    try {
      const data = await host.call('management.read', { poll }) as Response & { policy: Policy, plugins: Plugin[], history: Entry[] }
      if (stopped || id !== generation || data.skipped) return
      if (data.failed) throw Error(data.error)
      policy.set(data.policy)
      plugins.set(data.plugins || [])
      history.set(data.history || [])
      if (!initialized()) {
        owner.set(data.policy.configured_owner_qq || data.policy.owner_qq || '')
        official.set((data.policy.configured_official_owners || []).join('\n'))
        grants.set(data.policy.grants || [])
        initialized.set(true)
      }
    } catch (e) {
      if (!stopped && id === generation) error.set((e as Error).message || '无法读取机器人管理状态')
    } finally { if (!stopped && id === generation) loading.set(false) }
  }
  function update(items: Grant[]) {
    grants.set(items)
    dirty.set(true)
  }
  async function submit(kind: 'grants' | 'owner' | 'official' | 'restart' | 'apply', plugin?: Plugin, operation?: string) {
    if (locked() || !initialized() || (kind === 'restart' && !policy().restart_supported)) return
    confirm.set('')
    saving.set(true)
    error.set('')
    notice.set('')
    const params = kind === 'grants' ? { grants: grants() } : kind === 'owner' ? { qq: owner() } :
      kind === 'official' ? { owners: keys() } : plugin ? { plugin: plugin.name, revision: plugin.revision, operation } : {}
    const failures = { grants: '保存授权失败', owner: '保存主人失败', official: '保存官方身份失败', restart: '重启请求失败', apply: '插件操作失败' }
    try {
      const data = await host.call('management.' + kind, params) as Response
      if (stopped) return
      if (data.failed) throw Error(data.error)
      if (kind === 'restart') {
        restarting.set(true)
        notice.set(data.msg || '重启请求已受理，完成后请重新登录')
        return
      }
      if (kind === 'grants') {
        dirty.set(false)
        notice.set('授权已保存，新的聊天管理操作立即使用当前权限')
      } else if (kind === 'official') notice.set('官方主人配置已保存')
      else if (kind === 'owner') notice.set(data.requires_restart?.length ? '主人 ID 已保存，重启云团后生效' : '主人 ID 已保存')
      else notice.set(data.message || '操作已生效')
      await load()
    } catch (e) {
      if (!stopped) error.set((e as Error).message || failures[kind])
      if (kind === 'apply') await load()
    } finally { if (!stopped) saving.set(false) }
  }
  function accept() {
    const action = confirm()
    if (action) submit(action)
  }
  load()
  const timer = setInterval(() => load(true), 5000)
  cleanup(() => { stopped = true; clearInterval(timer) })
  return (
    <Panel page={props} title="机器人管理" subtitle="身份授权、插件维护与应用重启"
      alert={error()} notice={notice()} actions={[{ label: '刷新', disabled: loading() || locked(), onPress: () => load() }]}>
      <View style={{ flexDirection: wide() ? 'row' : 'column', gap: 16 }}>
        <View role="region" accessibilityLabel="身份授权" style={{ ...card(), width: wide() ? '49%' : '100%' }}>
          <Text role="header" accessibilityLevel={2} style={heading()}>主人身份</Text>
          <Text style={body()}>主人拥有聊天管理和应用重启权限。群主、群管理员和记忆库身份关联不授予机器人管理权限，聊天管理仅在 QQ 私聊开放。</Text>
          <Text style={{ ...body(), color: colors().ok }}>{policy().owner_qq ? '当前主人 ' + policy().owner_qq : '尚未设置 OneBot 主人'}</Text>
          <If when={policy().configured_owner_qq && policy().configured_owner_qq !== policy().owner_qq}>
            <Text role="alert" style={body()}>{'新主人 ' + policy().configured_owner_qq + ' 已保存，重启云团后生效。'}</Text>
          </If>
          <Text style={body()}>主人 QQ ID</Text>
          <Field name="主人 QQ ID" value={owner()} placeholder="填写完整 QQ 号" colors={colors()} disabled={locked()}
            onChange={value => owner.set(value)} onSubmit={() => { if (/^\d+$/.test(owner())) submit('owner') }} />
          <View style={row}>
            <Action colors={colors()} label="保存主人 ID" onPress={() => submit('owner')} disabled={locked() || !/^\d+$/.test(owner())} />
          </View>
          <Text style={heading()}>QQ 官方机器人</Text>
          <Text style={body()}>在对应私聊或群聊中发送 /我的身份，复制自己的完整绑定标识。每行一个，私聊与各群分开授权。私聊主人可管理插件和重启应用，群身份仅在对应群内使用。请勿粘贴他人的标识。</Text>
          <Field name="官方主人绑定标识" value={official()} placeholder="粘贴完整标识，清空后保存可解除绑定"
            rows={2} maximumRows={5} colors={colors()} disabled={locked()} onChange={value => official.set(value)} />
          <View style={row}>
            <Each of={keys()} key="index">
              {key => <Button accessibilityLabel={'移除官方身份 ' + key()} disabled={locked()}
                onPress={() => official.set(keys().filter(value => value !== key()).join('\n'))}
                style={{ maxWidth: '100%', borderRadius: 18, backgroundColor: colors().primarySoft, paddingHorizontal: 10, paddingVertical: 6 }}>
                <Text style={{ fontSize: 13, numberOfLines: 1, color: colors().primary }}>{key() + ' ×'}</Text>
              </Button>}
            </Each>
          </View>
          <View style={row}>
            <Action colors={colors()} label="保存官方身份" onPress={() => confirm.set('official')}
              disabled={locked() || JSON.stringify(keys()) === configured()} />
            <Text style={body()}>{'当前生效 ' + (policy().official_owners?.length || 0) + ' 个'}</Text>
          </View>
          <If when={pending()}><Text role="alert" style={body()}>官方身份已保存，重启云团后生效。</Text></If>
          <Text style={body()}>网页管理员会话拥有主人级管理权限，请仅由可信人员使用。</Text>
        </View>
        <View role="region" accessibilityLabel="运行维护" style={{ ...card(), width: wide() ? '49%' : '100%' }}>
          <Text role="header" accessibilityLevel={2} style={heading()}>运行维护</Text>
          <Text style={{ ...body(), backgroundColor: colors().primarySoft, borderRadius: 12, padding: 12 }}>外部渠道仅支持观测，代发和群聊白名单管理尚未接入。</Text>
          <Text style={body()}>配置与插件重载</Text>
          <Text style={body()}>大部分插件配置保存后即可热重载，失败时可查看插件状态和运行日志。</Text>
          <Text style={{ ...body(), color: colors().ok }}>无需重启应用</Text>
          <Text style={heading()}>重启云团</Text>
          <Text style={body()}>停止接收消息、收尾发送队列并关闭数据库后，由进程守护拉起。QQ 登录容器保持运行。</Text>
          <Text style={body()}>{policy().restart_supported ? '已配置守护' : '守护未配置'}</Text>
          <View style={row}>
            <Jump url="/logs" title="查看运行日志" colors={colors()} />
            <Action label="重启云团" colors={colors()} disabled={!policy().restart_supported || locked()} onPress={() => confirm.set('restart')} />
          </View>
          <Text style={body()}>此页管理现有插件的配置、启停与重载。Skill / CLI 可通过自知安装，原生插件与渠道代码更新仍需发布应用版本。</Text>
          <Jump url="/plugins/self-manager" title="自知" colors={colors()} />
        </View>
      </View>
      <View style={card()}>
        <View style={{ ...row, justifyContent: 'space-between' }}>
          <Text role="header" accessibilityLevel={2} style={heading()}>运维管理员</Text>
          <Action colors={colors()} label="添加管理员" disabled={locked() || !initialized()}
            onPress={() => update([...grants(), { qq: '', plugins: [], configure: false, toggle: false, reload: false }])} />
        </View>
        <Text style={body()}>只授予选定插件的权限。运维管理员不能修改主人或授权、查看密钥、安装代码或重启应用。授权保存立即生效。</Text>
        <If when={!grants().length}><Text style={body()}>尚未授权其他管理员，只有主人能够通过私聊管理。</Text></If>
        <Each of={grantRows()} key="index">
          {item => (
            <Permissions colors={colors()} index={item().i} grant={item().grant} plugins={plugins()} locked={locked()}
              update={changes => update(grants().map((grant, i) => i === item().i ? { ...grant, ...changes } : grant))}
              remove={() => update(grants().filter((_, i) => i !== item().i))} />
          )}
        </Each>
        <View style={row}>
          <Action label="保存授权" primary colors={colors()} onPress={() => submit('grants')} disabled={locked() || !initialized()} />
          <If when={dirty()}><Text style={body()}>授权草稿尚未保存</Text></If>
        </View>
      </View>
      <View style={card()}>
        <Text role="header" accessibilityLevel={2} style={heading()}>插件维护</Text>
        <Text style={body()}>私聊示例：“检查采苓状态，把默认结果数改成 5 并保存”。云团先读取当前版本，再修改授权范围内的参数，并报告实际应用状态。凭据、地址和路径通过插件配置页管理。</Text>
        <Each of={plugins()} key={p => p.name}>
          {p => (
            <View style={{ ...row, justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors().border, paddingVertical: 12 }}>
              <View style={{ gap: 5 }}>
                <Text style={heading()}>{p().display_name || p().name}</Text>
                <Text style={body()}>{p().name + ' · ' + p().version}</Text>
                <Text style={{ ...body(), color: p().pending_restart || p().has_error ? colors().danger : p().loaded ? colors().ok : colors().muted }}>
                  {p().pending_restart ? '需要重启' : p().updating ? '正在应用' : p().pending_reload ? '待重新应用' : p().loaded ? '已加载' : '未加载'}
                </Text>
              </View>
              <View style={row}>
                <Jump url={'/plugins/' + p().name} title="配置与详情" colors={colors()} />
                <Action label={p().enabled ? '停用' : '启用'} colors={colors()} disabled={locked() || p().updating || p().pending_restart}
                  onPress={() => submit('apply', p(), p().enabled ? 'disable' : 'enable')} />
                <Action label="重载" colors={colors()} disabled={locked() || p().updating || p().pending_restart}
                  onPress={() => submit('apply', p(), 'reload')} />
              </View>
            </View>
          )}
        </Each>
      </View>
      <View role="region" accessibilityLabel="管理记录" style={card()}>
        <Text role="header" accessibilityLevel={2} style={heading()}>管理记录</Text>
        <If when={!history().length}><Text style={body()}>暂无管理操作记录</Text></If>
        <Each of={history()} key={item => item.id}>
          {item => (
            <View style={{ ...row, borderTopWidth: 1, borderTopColor: colors().border, paddingVertical: 10 }}>
              <Text style={body()}>{item().time}</Text>
              <View style={{ flex: 1, minWidth: 160 }}>
                <Text style={{ ...body(), color: colors().text }}>{[actions[item().record.action] || item().record.action, item().record.plugin].filter(Boolean).join(' · ')}</Text>
                <Text style={body()}>{item().record.actor + (item().record.fields?.length ? ' · 字段：' + item().record.fields?.join('、') : '')}</Text>
              </View>
              <Text style={{ ...body(), color: item().record.status === 'applied' ? colors().ok : colors().secondary }}>
                {statuses[item().record.status] || item().record.status}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Dialog open={!!confirm()} accessibilityLabel="操作确认" onOpenChange={event => { if (!event.open) confirm.set('') }}
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.34)' }} style={{ ...card(), width: Math.min(380, windowSize().width - 24) }}>
        <Text style={body()}>{confirm() === 'official' ? '确认用这 ' + keys().length + ' 个身份替换官方主人列表？重启后生效。'
          : '重启会短暂中断机器人服务，未完成的外部操作需核实。完成后请重新登录管理页。'}</Text>
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Action colors={colors()} label="取消" onPress={() => confirm.set('')} />
          <Action colors={colors()} label={confirm() === 'official' ? '确认保存' : '重启云团'} primary onPress={accept} />
        </View>
      </Dialog>
    </Panel>
  )
}
