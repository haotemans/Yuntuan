import { Icon } from './Navigation'
import { Drawer } from './Drawer'
import { cleanup, computed, host, nativeComponent, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog, Input, Select } from 'nsh/base'
import { Panel, type PageProps } from './Panel'
import { palette, type PaletteTokens } from './palette'

type Item = { title: string, value: string }
type Binding = { provider: string, model: string, effort: string, protocol: string }
type Provider = { logo?: string, name: string, url: string, key: string, present: boolean, models: string[], images: string[], imageProtocol: string }
type Draft = { roles: Record<string, Binding>, providers: Provider[] }
type Response = Draft & { bindings?: string[], applied?: string[], error?: string }
type TestResult = { latency?: number, running?: boolean, ok?: boolean, text?: string }
type TestResponse = { ok: boolean, model: string, effort: string, protocol: string, error: string, latency: number }

const Mark = nativeComponent<{ src: string }>('yuntuan.ProviderMark', { props: ['src'] })
const later = [{ name: 'Memory', icon: 'memories' }, { name: 'Vision', icon: 'meme' }, { name: 'Embedding', icon: 'models' }]
const roles = [
  { id: 'decision', name: 'Router', icon: 'relations', label: '路由与任务分发', hint: '建议 low，优先快速判断是否回应及使用什么能力' },
  { id: 'bot_chat', name: 'Chat', icon: 'chat', label: '自然语言回复', hint: '建议 high，为组织回答和核实依据留更多思考空间' },
  { id: 'agent_exec', name: 'Agent', icon: 'spark', label: '工具与多步执行', hint: '按任务复杂度选择，留空沿用服务商设置' },
]
const reasoning = [
  { title: 'low · 轻量思考', value: 'low' }, { title: 'medium · 平衡', value: 'medium' }, { title: 'high · 深入思考', value: 'high' },
]
const protocols = [{ title: 'JSON 动作（兼容）', value: 'json' }, { title: '原生 tool_calls', value: 'native' }]
const option = (value: string) => ({ title: value, value })
const card = (colors: PaletteTokens) => ({
  padding: 18, gap: 14, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
})
const input = (colors: PaletteTokens) => ({
  paddingHorizontal: 10, height: 32, fontSize: 13, color: colors.text, placeholderColor: colors.muted,
  backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 8,
})

function Action(props: { label: string, colors: PaletteTokens, disabled?: boolean, tone?: 'muted' | 'solid', run: () => void }) {
  return (
    <Button accessibilityLabel={props.label} disabled={props.disabled} onPress={props.run}
      hoverStyle={{ opacity: .8 }} style={{ opacity: props.disabled ? .5 : 1, paddingHorizontal: 10, borderRadius: 8,
        height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: props.tone === 'solid' ? props.colors.primary : props.colors.surfaceSoft }}>
      <Text style={{ fontSize: 13, color: props.tone === 'solid' ? props.colors.onPrimary : props.tone === 'muted' ? props.colors.secondary : props.colors.primary }}>{props.label}</Text>
    </Button>
  )
}

function Picker(props: {
  label: string, items: Item[], value: string, placeholder?: string, colors: PaletteTokens, custom?: boolean,
  choose: (value: string) => void,
}) {
  const query = signal('')
  const options = computed(() => {
    const value = query().trim()
    return props.custom && value && !props.items.some(item => item.value === value)
      ? [option(value), ...props.items] : props.items
  })
  const title = computed(() => props.items.find(item => item.value === props.value)?.title || props.value || props.placeholder)
  return (
    <View style={{ gap: 5 }}>
      <Text style={{ fontSize: 12, color: props.colors.secondary }}>{props.label}</Text>
      <Select items={options()} accessibilityLabel={props.label} value={props.value || null} cleanable={!!props.placeholder}
        onChange={({ value }) => props.choose(value || '')} searchable={!!props.custom}
        query={query()} onQueryChange={event => query.set(event.query)} onClose={() => query.set('')}
        searchAccessibilityLabel={'搜索' + props.label} searchPlaceholder={props.placeholder}
        clearButtonAccessibilityLabel={'清除' + props.label}
        clearButton={<Text style={{ fontSize: 16, color: props.colors.secondary }}>×</Text>}
        clearButtonStyle={{ width: 30, height: 32, alignItems: 'center', justifyContent: 'center' }}
        popupStyle={{ width: Math.min(300, windowSize().width - 40), padding: 6, borderRadius: 10,
          backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border }}
        itemStyle={{ height: 38, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 6 }}
        searchStyle={input(props.colors)} itemClass="focus:bg-[#64748b26]"
        renderItem={item => <Text style={{ color: props.colors.text, fontSize: 13, numberOfLines: 1 }}>{item.title}</Text>}
        trigger={
          <View style={{ ...input(props.colors), paddingRight: props.placeholder ? 32 : 10, justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, numberOfLines: 1, color: props.value ? props.colors.text : props.colors.muted }}>{title()}</Text>
          </View>
        } />
    </View>
  )
}

function RoleCard(props: {
  role: typeof roles[number], binding: Binding, providers: Provider[], colors: PaletteTokens, result?: TestResult,
  update: (changes: Partial<Binding>) => void, test: () => void, locked: boolean,
}) {
  const models = computed(() => {
    const names = props.providers.find(p => p.name === props.binding.provider)?.models || []
    return [...new Set([...names, props.binding.model].filter(Boolean))].map(option)
  })
  return (
    <View role="group" accessibilityLabel={props.role.name} style={{ ...card(props.colors), flexGrow: 1, minWidth: 0,
      flexBasis: windowSize().width < 1024 ? undefined : 0, borderColor: props.binding.provider ? props.colors.primary : props.colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: props.colors.text }}>{props.role.name}</Text>
          <Text style={{ fontSize: 12, color: props.colors.secondary }}>{props.role.label}</Text>
        </View>
        <Text style={{ fontSize: 12, color: props.binding.provider ? props.colors.ok : props.colors.muted }}>
          {props.binding.provider ? '已绑定' : '未绑定'}
        </Text>
      </View>
      <Picker colors={props.colors} label="服务商" placeholder="选择 Provider" items={props.providers.map(p => option(p.name))}
        value={props.binding.provider} choose={provider => props.update({ provider })} />
      <Picker colors={props.colors} label="模型 ID" placeholder="输入或选择模型 ID" custom items={models()}
        value={props.binding.model} choose={model => props.update({ model })} />
      <Picker colors={props.colors} label="思考强度" placeholder="服务商默认" items={reasoning}
        value={props.binding.effort} choose={effort => props.update({ effort })} />
      <Text style={{ fontSize: 12, lineHeight: 18, color: props.colors.muted }}>
        {props.role.hint + '；实际效果取决于模型和服务商。'}
      </Text>
      <If when={props.role.id === 'agent_exec'}>
        <Picker colors={props.colors} label="工具协议" items={protocols}
          value={props.binding.protocol} choose={protocol => props.update({ protocol })} />
        <Text style={{ fontSize: 12, lineHeight: 18, color: props.colors.muted }}>原生模式需要服务商支持 tool_calls；连通测试不验证工具执行。</Text>
      </If>
      <View style={{ flexGrow: 1 }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Action colors={props.colors} label="保存并测试" run={props.test}
          disabled={props.locked || !!props.result?.running || !props.binding.provider || !props.binding.model} />
        <If when={props.result?.text}>
          <Text role="status" accessibilityLabel="测试结果" style={{ maxWidth: '100%', fontSize: 12,
            color: props.result?.ok ? props.colors.ok : props.colors.danger }}>{props.result?.text}</Text>
        </If>
      </View>
    </View>
  )
}

function ProviderCard(props: {
  provider: Provider, usage: string, latency?: number, open: boolean, toggle: () => void, colors: PaletteTokens, update: (changes: Partial<Provider>) => void, remove: () => void,
}) {
  const reveal = signal(false), probing = signal(false)
  const model = signal(''), available = signal<string[]>([]), error = signal('')
  let disposed = false
  cleanup(() => { disposed = true })
  const imageMode = signal(false)
  const selected = computed(() => imageMode() ? props.provider.images : props.provider.models)
  function switchMode(image: boolean) {
    imageMode.set(image)
    model.set('')
  }
  function toggle(id: string) {
    const ids = selected()
    const next = ids.includes(id) ? ids.filter(m => m !== id) : [...ids, id]
    props.update(imageMode() ? { images: next } : { models: next })
  }
  function add() {
    const id = model().trim()
    if (id && !selected().includes(id)) toggle(id)
    model.set('')
  }
  async function probe() {
    if (probing() || !props.provider.url) return
    probing.set(true)
    error.set('')
    const { name, url, key, present } = props.provider
    try {
      const result = await host.call('config.modelsProbe', { name, url, key, present }) as { models?: string[], error?: string }
      if (disposed || props.provider.url !== url || props.provider.key !== key) return
      available.set([...new Set(result.models || [])])
      if (!available().length) error.set(result.error || '远端返回空模型列表')
    } catch {
      if (!disposed) error.set('探测失败')
    } finally { if (!disposed) probing.set(false) }
  }
  function endpoint(changes: Partial<Provider>) {
    available.set([])
    error.set('')
    props.update(changes)
  }
  function expand() { props.toggle(); reveal.set(false) }
  const strength = computed(() => props.latency == null ? 0 : props.latency < 300 ? 4 : props.latency < 700 ? 3 : props.latency < 1500 ? 2 : 1)
  return (
    <View role="group" accessibilityLabel={props.provider.name} style={{ ...card(props.colors), flexGrow: 1, minWidth: 0, flexBasis: 330, maxWidth: 550 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: props.provider.logo ? '#fff' : props.colors.primarySoft,
          alignItems: 'center', justifyContent: 'center' }}>
          <If when={props.provider.logo} else={<Text style={{ fontSize: 18, color: props.colors.primary, fontWeight: '700' }}>
            {props.provider.name.slice(0, 1).toUpperCase()}</Text>}>
            {url => <Mark src={url()} style={{ width: 26, height: 26 }} />}
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ fontSize: 16, numberOfLines: 1, fontWeight: '700', color: props.colors.text }}>{props.provider.name}</Text>
          <Text style={{ fontSize: 12, color: props.colors.secondary }}>
            {(props.provider.images.length ? (props.provider.imageProtocol === 'nai' ? 'NAI 生图' : 'OpenAI Images') : 'OpenAI 兼容') + ' · ' + (props.provider.key ? '密钥待保存' : props.provider.present ? '已配置密钥' : '未设密钥')}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
            <Each of={[1, 2, 3, 4]}>{n => <View style={{ width: 4, height: n() * 4, borderRadius: 2,
              backgroundColor: n() <= strength() ? props.colors.primary : props.colors.border }} />}</Each>
          </View>
          <Text style={{ fontSize: 11, color: props.colors.secondary }}>{props.latency == null ? '未测速' : props.latency + ' ms'}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', flexGrow: 1, alignItems: 'flex-start' }}>
        <Each of={props.provider.models} key={id => id}>
          {id => <Text style={{ paddingVertical: 5, paddingHorizontal: 10, borderRadius: 16, maxWidth: '100%', numberOfLines: 1,
            color: props.colors.primary, backgroundColor: props.colors.primarySoft, fontSize: 12 }}>{id()}</Text>}
        </Each>
        <Each of={props.provider.images} key={id => id}>
          {id => <Text style={{ paddingVertical: 5, paddingHorizontal: 10, borderRadius: 16, maxWidth: '100%', numberOfLines: 1,
            color: props.colors.text, backgroundColor: props.colors.surfaceSoft, fontSize: 12 }}>{'生图 · ' + id()}</Text>}
        </Each>
        <If when={!props.provider.models.length && !props.provider.images.length}><Text style={{ fontSize: 13, color: props.colors.muted }}>尚未添加模型</Text></If>
      </View>
      <Text style={{ fontSize: 12, color: props.colors.secondary }}>{props.usage || '暂无角色引用'}</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Action colors={props.colors} label="配置与模型" run={expand} />
        <Action colors={props.colors} label="删除" tone="muted" run={props.remove} />
      </View>
      <If when={props.open}>
        <Drawer colors={props.colors} title={'配置与模型 · ' + props.provider.name} close={expand}>
          <Text style={{ fontSize: 13, color: props.colors.secondary }}>关闭后保留草稿，点击页面顶部的「保存配置」生效。思考强度按核心角色设置。</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            <View style={{ flexGrow: 1, flexBasis: 200, minWidth: 0, gap: 5 }}>
              <Text style={{ fontSize: 12, color: props.colors.secondary }}>标识名称</Text>
              <Input disabled value={props.provider.name} accessibilityLabel="标识名称" style={input(props.colors)} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 200, minWidth: 0 }}>
              <Picker label="接口协议" colors={props.colors} items={[{ title: 'OpenAI Chat Completions', value: 'openai_chat' }]}
                value="openai_chat" choose={() => {}} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 200, minWidth: 0, gap: 5 }}>
              <Text style={{ fontSize: 12, color: props.colors.secondary }}>Base URL</Text>
              <Input value={props.provider.url} accessibilityLabel="Base URL" onChange={({ value }) => endpoint({ url: value })}
                placeholder="https://api.example.com/v1" style={input(props.colors)} />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 200, minWidth: 0, gap: 5 }}>
              <Text style={{ fontSize: 12, color: props.colors.secondary }}>API Key / 环境变量</Text>
              <View style={{ flexDirection: 'row', gap: 5 }}>
                <Input masked={!reveal()} autoComplete="new-password" value={props.provider.key} accessibilityLabel="API Key / 环境变量"
                  onChange={({ value }) => endpoint({ key: value })} style={{ ...input(props.colors), flex: 1, minWidth: 0 }}
                  placeholder={props.provider.present ? '已配置，留空保持不变' : 'sk-... 或环境变量名'} />
                <Action colors={props.colors} label={reveal() ? '隐藏' : '显示'} run={() => reveal.set(!reveal())} />
              </View>
            </View>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Action colors={props.colors} label={'对话模型 · ' + props.provider.models.length} run={() => switchMode(false)} disabled={!imageMode()} />
            <Action colors={props.colors} label={'生图模型 · ' + props.provider.images.length} run={() => switchMode(true)} disabled={imageMode()} />
          </View>
          <If when={imageMode()}>
            <View style={{ gap: 8 }}>
              <Picker colors={props.colors} label="生图接口" items={[{ title: 'NAI · /v1/nai/generate-image', value: 'nai' },
                { title: 'OpenAI Images · /v1/images/generations', value: 'openai' }]}
                value={props.provider.imageProtocol} choose={imageProtocol => props.update({ imageProtocol })} />
              <Text style={{ fontSize: 12, color: props.colors.secondary }}>使用上方地址与密钥，需支持 JSON 返回 Base64 图片。保存后可在琼华插件中选择。</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Action colors={props.colors} label="添加 NAI 4.5" disabled={selected().includes('nai-diffusion-4-5-full')} run={() => toggle('nai-diffusion-4-5-full')} />
                <Action colors={props.colors} label="添加 NAI 5" disabled={selected().includes('nai-diffusion-5-curated')} run={() => toggle('nai-diffusion-5-curated')} />
              </View>
            </View>
          </If>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Input accessibilityLabel="输入模型 ID" placeholder={imageMode() ? '输入生图模型 ID' : '输入模型 ID'} value={model()}
              style={{ ...input(props.colors), width: 180 }} onChange={({ value }) => model.set(value)} onSubmit={add} />
            <Action colors={props.colors} label="添加" run={add} />
            <Action colors={props.colors} label={probing() ? '获取中…' : '获取模型列表'} disabled={probing() || !props.provider.url} run={probe} />
          </View>
          <If when={error()}><Text role="alert" style={{ fontSize: 13, color: props.colors.danger }}>{error()}</Text></If>
          <If when={available().length}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Each of={available()} key={id => id}>
                {id => (
                  <Button accessibilityLabel={id()} selected={selected().includes(id())} onPress={() => toggle(id())}
                    style={{ backgroundColor: selected().includes(id()) ? props.colors.primarySoft : props.colors.surfaceSoft,
                      padding: 8, borderRadius: 8, maxWidth: '100%' }}>
                    <Text style={{ fontSize: 12, color: props.colors.text }}>{id()}</Text>
                  </Button>
                )}
              </Each>
            </View>
          </If>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Each of={selected()} key={id => id}>
              {id => (
                <Button accessibilityLabel={'移除 ' + id()} onPress={() => toggle(id())}
                  style={{ padding: 8, borderRadius: 8, backgroundColor: props.colors.primarySoft, maxWidth: '100%' }}>
                  <Text style={{ fontSize: 12, color: props.colors.primary }}>{id() + ' ×'}</Text>
                </Button>
              )}
            </Each>
          </View>
        </Drawer>
      </If>
    </View>
  )
}

export function Models(props: PageProps) {
  const colors = computed(() => palette(props.dark, props.preset))
  const draft = signal<Draft>({ roles: {}, providers: [] })
  const loading = signal(false), loaded = signal(false), saving = signal(false)
  const locked = computed(() => loading() || saving())
  const message = signal(''), ok = signal(false), saved = signal('')
  const dirty = computed(() => loaded() && saved() !== JSON.stringify(draft()))
  const failed = computed(() => !loaded() && !loading() && !!message())
  const bindings = signal<string[]>([])
  const missing = computed(() => bindings().filter(ref => !draft().providers.some(p => p.images.some(id => p.name + '::' + id === ref))))
  const results = signal<Record<string, TestResult>>({})
  const editing = signal(''), adding = signal(false), routing = signal(false)
  const name = signal(''), addError = signal(''), removing = signal('')
  let revision = 0, disposed = false
  cleanup(() => { disposed = true })

  function change(next: Draft) {
    revision++
    message.set('')
    results.set({})
    draft.set(next)
  }
  function accept(data: Response) {
    bindings.set(data.bindings || [])
    const next = { providers: data.providers, roles: data.roles }
    saved.set(JSON.stringify(next))
    change(next)
    loaded.set(true)
  }
  function configure(role: string, patch: Partial<Binding>) {
    change({ ...draft(), roles: { ...draft().roles, [role]: { ...draft().roles[role], ...patch } } })
  }
  function recommend() {
    configure('decision', { effort: 'low' })
    configure('bot_chat', { effort: 'high' })
  }
  function addProvider() {
    const id = name().trim()
    if (!id) { addError.set('请先输入服务商标识名称（如 openai 或 deepseek）'); return }
    if (draft().providers.some(p => p.name === id)) { addError.set('服务商已存在'); return }
    addError.set('')
    change({ ...draft(), providers: [...draft().providers, { name: id, url: '', key: '', present: false, models: [], images: [], imageProtocol: 'nai' }] })
    name.set('')
    adding.set(false)
    editing.set(id)
  }
  function updateProvider(id: string, patch: Partial<Provider>) {
    change({ ...draft(), providers: draft().providers.map(p => p.name === id ? { ...p, ...patch } : p) })
  }
  function removeProvider() {
    const next = { ...draft().roles }
    for (const { id } of roles) {
      if (next[id].provider === removing()) next[id] = { ...next[id], provider: '' }
    }
    change({ roles: next, providers: draft().providers.filter(p => p.name !== removing()) })
    removing.set('')
  }

  async function refresh() {
    if (locked()) return
    loading.set(true)
    message.set('')
    ok.set(false)
    try {
      const data = await host.call('config.modelsRead', {}) as Response
      if (disposed) return
      if (data.error) message.set(data.error)
      else accept(data)
    } catch { if (!disposed) message.set('加载配置失败') }
    finally { if (!disposed) loading.set(false) }
  }
  async function save() {
    if (!loaded() || locked()) return false
    ok.set(false)
    message.set('')
    for (const role of roles) {
      const binding = draft().roles[role.id]
      if (binding.provider && !binding.model.trim()) {
        message.set('请为 ' + role.name + ' 选择模型')
        return false
      }
    }
    saving.set(true)
    const version = revision
    try {
      const data = await host.call('config.modelsSave', draft()) as Response
      if (disposed) return false
      if (data.error) { message.set(data.error); return false }
      if (version !== revision) {
        message.set('提交的配置已保存，编辑中的新更改请再次保存')
        return false
      }
      accept(data)
      ok.set(true)
      message.set('已保存（' + (data.applied?.join('、') || '已同步') + '）')
      return true
    } catch {
      if (!disposed) message.set('保存失败')
      return false
    } finally { if (!disposed) saving.set(false) }
  }
  async function test(role: string) {
    if (locked() || results()[role]?.running) return
    if (!await save()) {
      if (!disposed) results.set({ ...results(), [role]: { text: message() || '配置尚未保存，未发起测试' } })
      return
    }
    const version = revision
    const expected = draft().roles[role]
    results.set({ ...results(), [role]: { running: true } })
    try {
      const data = await host.call('config.modelsTest', { role }) as TestResponse
      if (disposed || version !== revision) return
      let issue = data.ok ? '' : data.error || '连接失败'
      if (!issue && data.model !== expected.model) issue = '实际测试模型与所选模型不一致'
      if (!issue && data.effort !== expected.effort) issue = '实际测试的思考强度与所选配置不一致'
      if (!issue && data.protocol !== expected.protocol) issue = '实际测试的工具协议与所选配置不一致'
      const text = issue || [data.model, expected.effort, data.latency + 'ms'].filter(Boolean).join(' · ')
      results.set({ ...results(), [role]: { text, ok: !issue, latency: issue ? undefined : data.latency } })
    } catch {
      if (!disposed && version === revision) results.set({ ...results(), [role]: { text: '请求失败' } })
    }
  }
  refresh()
  return (
    <Panel page={props} title="模型服务"
      subtitle={loaded() ? draft().providers.length + ' 个服务商' : loading() ? '加载中…' : '配置未加载'}
      alert={failed() ? message() : ''} notice={[dirty() ? '有未保存更改' : '', loaded() ? message() : ''].filter(Boolean).join(' · ')}
      tone={!message() ? 'muted' : ok() ? 'ok' : 'danger'}
      actions={[
        { label: failed() ? '重新加载' : '刷新', disabled: locked(), onPress: refresh },
        { label: '保存配置', primary: true, disabled: locked() || !loaded(), onPress: save },
      ]}>
      <View style={{ gap: 16 }}>
        <If when={!loaded() && loading()}>
          <Text role="status" style={{ padding: 18, borderRadius: 10, fontSize: 14,
            backgroundColor: colors().surfaceSoft, color: colors().secondary }}>正在加载模型配置…</Text>
          <View style={{ height: 320, borderRadius: 12, backgroundColor: colors().surface }} />
        </If>
        <If when={loaded()}>
          <View role="region" accessibilityLabel="角色模型路由" style={card(colors())}>
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontWeight: '600', fontSize: 15 }}>角色模型路由</Text>
              <Action colors={colors()} label={routing() ? '收起路由' : '调整路由'} run={() => routing.set(!routing())} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <Each of={roles} key={r => r.id}>
                {r => (
                  <Button accessibilityLabel={'编辑 ' + r().name + ' 路由'} onPress={() => routing.set(true)}
                    hoverStyle={{ backgroundColor: colors().primarySoft }}
                    style={{ minWidth: 0, flexGrow: 1, flexBasis: 135, gap: 7, borderRadius: 14, padding: 13,
                      borderWidth: 1, borderColor: colors().border, backgroundColor: colors().surface }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <View style={{ padding: 5, borderRadius: 8, backgroundColor: colors().primarySoft }}>
                        <Icon name={r().icon} color={colors().primary} style={{ width: 15, height: 15 }} />
                      </View>
                      <Text style={{ fontSize: 14, color: colors().text, fontWeight: '700' }}>{r().name}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6, borderRadius: 16, backgroundColor: colors().surfaceSoft, paddingVertical: 6, paddingHorizontal: 10 }}>
                      <Text style={{ fontSize: 12, flex: 1, color: colors().text, numberOfLines: 1 }}>{draft().roles[r().id].model || '未绑定'}</Text>
                      <Text style={{ fontSize: 12, color: colors().primary }}>⌄</Text>
                    </View>
                    <Text style={{ fontSize: 11, color: colors().secondary, numberOfLines: 1 }}>
                      {(draft().roles[r().id].provider || '未选服务商') + ' · 思考 ' + (draft().roles[r().id].effort || '默认')}
                    </Text>
                  </Button>
                )}
              </Each>
              <Each of={later} key="index">
                {label => <View style={{ flexGrow: 1, flexBasis: 135, minWidth: 0, gap: 9, padding: 13,
                  borderRadius: 14, backgroundColor: colors().surfaceSoft }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <Icon name={label().icon} color={colors().muted} style={{ width: 16, height: 16 }} />
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors().secondary }}>{label().name}</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: colors().secondary }}>独立路由未接入</Text>
                </View>}
              </Each>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <Action colors={colors()} label="琼华 · 生图设置 ↗" disabled={dirty()} run={() => host.post('app.navigate', { url: '/plugins/nai-image?tab=config' })} />
              <Text style={{ fontSize: 12, color: colors().secondary }}>
                {bindings().length ? '主模型 · ' + bindings().join('   备用 · ') : '尚未绑定 · 在「配置与模型」中添加生图模型后保存'}
              </Text>
              <If when={missing().length}>
                <Text style={{ fontSize: 12, color: colors().danger }}>{'插件引用的生图模型缺失 · ' + missing().join('、')}</Text>
              </If>
            </View>
            <If when={routing()}>
              <View style={{ alignSelf: 'flex-start' }}>
                <Action colors={colors()} label="决策 low / 回复 high" disabled={locked()} run={recommend} />
              </View>
              <View style={{ flexDirection: windowSize().width < 1024 ? 'column' : 'row', gap: 16 }}>
                <Each of={roles} key={role => role.id}>
                  {role => (
                    <RoleCard role={role()} colors={colors()} binding={draft().roles[role().id]} providers={draft().providers}
                      result={results()[role().id]} locked={locked()} test={() => test(role().id)}
                      update={patch => configure(role().id, patch)} />
                  )}
                </Each>
              </View>
            </If>
          </View>
          <View style={{ gap: 16 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
              <Text role="header" accessibilityLevel={2} style={{ color: colors().text, fontWeight: '600', fontSize: 16 }}>模型服务商</Text>
              <Action colors={colors()} label="新增服务商" run={() => { adding.set(true); addError.set('') }} />
            </View>
            <If when={adding()}>
              <Drawer title="新增服务商" colors={colors()} close={() => adding.set(false)} done="取消">
                <Text style={{ fontSize: 13, color: colors().secondary }}>使用 OpenAI Chat Completions 兼容接口，创建后继续填写地址与密钥。</Text>
                <Input value={name()} accessibilityLabel="输入新服务商标识" placeholder="如 deepseek 或 openai"
                  onChange={({ value }) => name.set(value)} onSubmit={addProvider} style={input(colors())} />
                <Action colors={colors()} label="继续配置" run={addProvider} />
                <If when={addError()}><Text role="alert" style={{ color: colors().danger, fontSize: 13 }}>{addError()}</Text></If>
              </Drawer>
            </If>
            <If when={!draft().providers.length}>
              <Text style={{ fontSize: 14, padding: 18, color: colors().muted }}>尚未添加模型服务商</Text>
            </If>
            <View role="region" accessibilityLabel="服务商列表" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
              <Each of={draft().providers} key={provider => provider.name}>
                {p => (
                  <ProviderCard colors={colors()} provider={p()} open={editing() === p().name}
                    toggle={() => editing.set(editing() === p().name ? '' : p().name)}
                    latency={roles.filter(r => draft().roles[r.id].provider === p().name).map(r => results()[r.id]?.latency).find(ms => ms != null)}
                    remove={() => removing.set(p().name)}
                    usage={roles.filter(r => draft().roles[r.id].provider === p().name).map(r => r.name).concat(bindings().some(ref => ref.startsWith(p().name + '::')) ? ['琼华'] : []).join(' · ')}
                    update={patch => updateProvider(p().name, patch)} />
                )}
              </Each>
            </View>
          </View>
        </If>
        <Dialog open={!!removing()} animation="fade" accessibilityLabel="操作确认" onOpenChange={({ open }) => { if (!open) removing.set('') }}
          backdropStyle={{ backgroundColor: 'rgba(15,23,42,.32)' }}
          style={{ width: Math.min(380, windowSize().width - 24), gap: 16, padding: 18, borderRadius: 14, backgroundColor: colors().surface }}>
          <View style={{ gap: 8 }}>
            <Text role="header" accessibilityLevel={2} style={{ fontSize: 17, fontWeight: '600', color: colors().text }}>删除服务商？</Text>
            <Text style={{ fontSize: 14, color: colors().secondary }}>{'将移除「' + removing() + '」。保存配置后生效。'}</Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
            <Action colors={colors()} label="取消" tone="muted" run={() => removing.set('')} />
            <Action colors={colors()} label="确认删除" tone="solid" run={removeProvider} />
          </View>
        </Dialog>
      </View>
    </Panel>
  )
}
