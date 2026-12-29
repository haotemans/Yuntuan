import { computed, host, nativeComponent, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Dialog, Input, Link, Popover, Progress, Select } from 'nsh/base'
import type { PaletteTokens } from './palette'

type Theme = { colors: PaletteTokens }
type Menu = {
  items: { title: string, value: string }[], model: string | null, window: string,
  disabled: boolean, locked: boolean, saving: boolean, error: string
}
type Details = {
  models: string[], usage: string, duration: string, window: string, known: boolean, budget: string,
  platform: string, status: string, ready: boolean, count: string, error: string,
  decisions: { action: string, reason: string, elapsed: string }[], failures: string[]
}
type State = {
  id: string, canAttach: boolean, imageCount: number, canSend: boolean, remaining: string, error: string, model: string, dirty: boolean,
  speed: string, percent: number | null, reasoning: string, info: Details | null, menu: Menu | null
}
const Draft = nativeComponent<{}, { state: State }>('yuntuan.ChatDraft', { props: [], events: ['state'] })

function Navigate(props: Theme & { url: string, label: string }) {
  return (
    <Link href={props.url} openWith="app" onOpen={() => host.post('app.navigate', { url: props.url })}
      style={{ alignSelf: 'flex-start', paddingVertical: 4 }}>
      <Text style={{ color: props.colors.primary, fontSize: 13 }}>{props.label}</Text>
    </Link>
  )
}

function Section(props: Theme & { label: string }) {
  return (
    <Text role="header" accessibilityLevel={2}
      style={{ color: props.colors.text, fontSize: 15, fontWeight: '600', marginTop: 10 }}>{props.label}</Text>
  )
}

function Fact(props: Theme & { label: string, value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
      <Text style={{ color: props.colors.muted, fontSize: 12 }}>{props.label}</Text>
      <Text style={{ color: props.colors.text, fontSize: 12, textAlign: 'right', maxWidth: '70%' }}>{props.value}</Text>
    </View>
  )
}

function Inspector(props: Theme & { info: Details, state: State }) {
  const note = computed(() => ({ fontSize: 12, lineHeight: 18, color: props.colors.muted }))
  const high = computed(() => (props.state.percent ?? 0) >= 85)
  return (
    <View style={{ width: Math.min(360, windowSize().width - 24), height: '100%', backgroundColor: props.colors.surface }}>
      <View style={{ flexDirection: 'row', paddingHorizontal: 22, height: 60, alignItems: 'center',
        justifyContent: 'space-between', borderBottomWidth: 1, borderColor: props.colors.border }}>
        <Text style={{ color: props.colors.text, fontSize: 17, fontWeight: '600' }}>会话信息</Text>
        <Button accessibilityLabel="收起模型面板" onPress={() => host.post('chat.panel', { open: false })}
          style={{ width: 40, height: 40, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ fontSize: 24, color: props.colors.secondary }}>×</Text>
        </Button>
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 24, paddingVertical: 14, gap: 12 }}>
          <Section colors={props.colors} label="模型编排" />
          <Each of={['Router', 'Chat', 'Agent'].map((label, index) => ({ label, index }))}>
            {role => (
              <View role="group" accessibilityLabel={role().label + ' 模型'}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ color: props.colors.primary, backgroundColor: props.colors.primarySoft,
                  borderRadius: 8, width: 60, paddingVertical: 5, textAlign: 'center', fontSize: 12 }}>{role().label}</Text>
                <Text style={{ color: props.colors.text, flex: 1, minWidth: 0, fontSize: 13 }}>{props.info.models[role().index]}</Text>
              </View>
            )}
          </Each>
          <If when={props.state.reasoning}>
            <Text style={note()}>{'Chat 思考强度 · ' + props.state.reasoning + '，由模型服务的角色配置决定。'}</Text>
            <Navigate url="/models" label="查看配置" colors={props.colors} />
          </If>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Section colors={props.colors} label="生成统计" />
            <Button disabled={!props.state.id} onPress={() => host.post('chat.refresh', { id: props.state.id })}
              style={{ padding: 8 }}>
              <Text style={{ fontSize: 13, color: props.colors.primary }}>刷新</Text>
            </Button>
          </View>
          <If when={props.info.error}>
            <Text role="alert" style={{ color: props.colors.danger, fontSize: 12 }}>{props.info.error}</Text>
          </If>
          <Text accessibilityLabel="最近一次生成速度" style={{ fontSize: 26, color: props.colors.text, fontWeight: '600' }}>{props.state.speed}</Text>
          <Text style={note()}>最近一次 Chat · 完整请求平均速度，含首 token 等待</Text>
          <Fact colors={props.colors} label="输入 / 输出" value={props.info.usage} />
          <Fact colors={props.colors} label="请求 / 排队" value={props.info.duration} />
          <Fact colors={props.colors} label="本轮窗口占用" value={props.info.window} />
          <Progress value={props.state.percent ?? 0} indeterminate={props.state.percent == null} accessibilityLabel="上下文窗口占用"
            trackStyle={{ height: 7, borderRadius: 4, backgroundColor: props.colors.surfaceSoft }}
            indicatorStyle={{ height: 7, borderRadius: 4, backgroundColor: high() ? props.colors.danger : props.colors.primary }} />
          <Text style={note()}>{(props.info.known ? '按该次请求返回的输入 token 计算，不等于完整聊天历史。' : '窗口容量未设置，暂不计算占用比例。') + '未返回用量时显示 —。'}</Text>
          <Text style={note()}>{'宿主上下文预算 ' + props.info.budget + ' 字符，与模型 token 容量不同。'}</Text>
          <Section colors={props.colors} label="当前会话" />
          <Fact colors={props.colors} label="会话 ID" value={props.state.id || '—'} />
          <Fact colors={props.colors} label="接入平台" value={props.info.platform} />
          <Fact colors={props.colors} label="运行状态" value={props.info.status} />
          <Fact colors={props.colors} label="模型" value={props.info.ready ? '就绪' : '未就绪'} />
          <Fact colors={props.colors} label="消息数" value={props.info.count} />
          <Section colors={props.colors} label="Router 追踪" />
          <If when={!props.info.decisions.length}><Text style={note()}>暂无决策记录</Text></If>
          <Each of={props.info.decisions}>
            {row => (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Text style={{ color: props.colors.text, fontSize: 12, flex: 1 }}>{row().action + ' · ' + row().reason}</Text>
                <Text style={note()}>{row().elapsed}</Text>
              </View>
            )}
          </Each>
          <Navigate url="/trace" label="查看全部记录" colors={props.colors} />
          <If when={props.info.failures.length}>
            <Section colors={props.colors} label="运行失败" />
            <Each of={props.info.failures}>
              {failure => <Text style={{ color: props.colors.danger, fontSize: 12 }}>{failure()}</Text>}
            </Each>
          </If>
          <Section colors={props.colors} label="记忆与关系" />
          <Navigate url="/memories" label="记忆库" colors={props.colors} />
          <Navigate url="/relations" label="关系图谱" colors={props.colors} />
        </View>
      </Scroll>
    </View>
  )
}

function ModelSettings(props: Theme & { menu: Menu, id: string }) {
  const selected = computed(() => props.menu.items.find(item => item.value === props.menu.model))
  const invalid = computed(() => !!props.menu.window && (!/^\d+$/.test(props.menu.window)
    || Number(props.menu.window) < 16384 || Number(props.menu.window) > 2097152))
  const field = computed(() => ({ backgroundColor: props.colors.surfaceSoft, borderWidth: 1,
    borderRadius: 8, borderColor: props.colors.border, height: 36, paddingHorizontal: 10 }))
  function adjust(delta: number) {
    const value = Number(props.menu.window) || 16384
    host.post('chat.model', { id: props.id, window: String(Math.min(2097152, Math.max(16384, value + delta))) })
  }
  return (
    <View role="group" accessibilityLabel="会话模型设置" style={{ gap: 10, padding: 16 }}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: props.colors.text }}>Chat 模型</Text>
      <Text style={{ fontSize: 12, color: props.colors.muted }}>仅用于当前会话</Text>
      <Select items={props.menu.items} value={props.menu.model} searchable cleanable
        disabled={props.menu.locked} accessibilityLabel="Chat 模型"
        searchAccessibilityLabel="搜索 Chat 模型" searchPlaceholder="搜索模型"
        onChange={({ value }) => host.post('chat.model', { id: props.id, model: value })}
        clearButtonAccessibilityLabel="清除模型"
        clearButton={<Text style={{ fontSize: 16, color: props.colors.secondary }}>×</Text>}
        clearButtonStyle={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
        popupStyle={{ width: Math.min(310, windowSize().width - 36), padding: 6, borderRadius: 10,
          backgroundColor: props.colors.surface, borderWidth: 1, borderColor: props.colors.border }}
        itemStyle={{ height: 38, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 6 }}
        searchStyle={{ ...field(), fontSize: 13, color: props.colors.text, placeholderColor: props.colors.muted }}
        itemClass="focus:bg-[#64748b26]"
        renderItem={item => <Text style={{ color: props.colors.text, fontSize: 13, numberOfLines: 1 }}>{item.title}</Text>}
        trigger={
          <View style={{ ...field(), justifyContent: 'center', paddingRight: 34 }}>
            <Text style={{ fontSize: 13, numberOfLines: 1, color: props.colors.text }}>{selected()?.title || '跟随默认 Chat'}</Text>
          </View>
        } />
      <Text style={{ fontSize: 12, color: props.colors.secondary }}>上下文窗口 · tokens</Text>
      <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
        <Input accessibilityLabel="上下文窗口" value={props.menu.window} placeholder="未知 / 不额外限制"
          disabled={props.menu.locked} onChange={({ value }) => host.post('chat.model', { id: props.id, window: value })}
          style={{ ...field(), flex: 1, minWidth: 0, fontSize: 12, color: props.colors.text,
            caretColor: props.colors.primary, placeholderColor: props.colors.muted }} />
        <Each of={[-1024, 1024, 0]}>
          {step => (
            <Button accessibilityLabel={step() === 0 ? '清除上下文窗口' : step() < 0 ? '减少窗口' : '增加窗口'}
              disabled={props.menu.locked} onPress={() => {
                if (step() === 0) host.post('chat.model', { id: props.id, window: '' })
                else adjust(step())
              }}
              style={{ width: 28, height: 34, justifyContent: 'center', alignItems: 'center', borderRadius: 7,
                backgroundColor: props.colors.surfaceSoft }}>
              <Text style={{ fontSize: 15, color: props.colors.text }}>{step() === 0 ? '×' : step() < 0 ? '−' : '+'}</Text>
            </Button>
          )}
        </Each>
      </View>
      <Text style={{ fontSize: 12, color: invalid() ? props.colors.danger : props.colors.muted }}>
        {invalid() ? '请输入 16384 至 2097152 之间的整数' : '留空跟随默认设置，容量由你指定。'}
      </Text>
      <Button disabled={props.menu.disabled || invalid()} onPress={() => host.post('chat.model', { id: props.id, apply: true })}
        style={{ height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
          backgroundColor: props.colors.primarySoft, opacity: props.menu.disabled || invalid() ? .55 : 1 }}>
        <Text style={{ fontSize: 13, color: props.colors.primary }}>{props.menu.saving ? '保存中…' : '应用到本会话'}</Text>
      </Button>
      <If when={props.menu.error}><Text role="alert" style={{ fontSize: 12, color: props.colors.danger }}>{props.menu.error}</Text></If>
      <Navigate colors={props.colors} url="/models" label="管理模型服务 ↗" />
    </View>
  )
}

export default function ChatComposer(props: Theme & { width: number }) {
  const state = signal<State>({
    id: '', canAttach: false, imageCount: 0, canSend: false, remaining: '', error: '', model: '', dirty: false,
    speed: '— t/s', percent: null, info: null, menu: null, reasoning: '',
  })
  const high = computed(() => (state().percent ?? 0) >= 85)
  const narrow = computed(() => props.width < 560)
  function toggle(open: boolean) { host.post('chat.model', { id: state().id, open }) }
  return (
    <View role="group" accessibilityLabel="消息编辑区" style={{ alignSelf: 'center', width: '100%', maxWidth: 816,
      paddingHorizontal: windowSize().width < 900 ? 12 : 24, paddingTop: 8, paddingBottom: 12, gap: 8 }}>
      <View style={{ borderRadius: 23, backgroundColor: props.colors.surface, borderWidth: 1,
        borderColor: props.colors.border, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, gap: 10 }}>
        <Draft onState={next => state.set(next)} style={{ width: '100%', minHeight: 28, maxHeight: 264 }} />
        <If when={state().dirty}>
          <View role="status" style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <Text style={{ fontSize: 11, color: props.colors.secondary }}>模型设置未应用</Text>
            <Button onPress={() => toggle(true)}>
              <Text style={{ fontSize: 12, color: props.colors.primary }}>继续设置</Text>
            </Button>
          </View>
        </If>
        <View role="group" accessibilityLabel="聊天发送操作" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, gap: narrow() ? 4 : 12,
            flexDirection: narrow() ? 'column' : 'row', alignItems: narrow() ? 'flex-start' : 'center' }}>
            <Button accessibilityLabel="查看生成统计" onPress={() => host.post('chat.panel', { open: true })}
              style={{ flexDirection: 'row', gap: 10, paddingVertical: 4 }}>
              <Text style={{ color: props.colors.muted, fontSize: 11 }}>{state().speed}</Text>
              <Text style={{ color: high() ? props.colors.danger : props.colors.muted, fontSize: 11 }}>
                {'上下文 ' + (state().percent == null ? '—' : state().percent + '%')}
              </Text>
            </Button>
            <Popover open={!!state().menu} onOpenChange={({ open }) => toggle(open)} placement="top" align="start" offset={8} margin={8}
              popupStyle={{ width: Math.min(340, windowSize().width - 32), borderRadius: 16, backgroundColor: props.colors.surface,
                borderColor: props.colors.border, borderWidth: 1 }}
              trigger={
                <View role="button" accessibilityLabel={state().model ? '选择聊天模型，当前模型 ' + state().model : '选择聊天模型'}
                  style={{ flexDirection: 'row', alignItems: 'center',
                  flexShrink: 1, minWidth: 0, maxWidth: '100%', paddingHorizontal: 10, height: 30, gap: 6, borderWidth: 1,
                  borderRadius: 15, borderColor: props.colors.border, backgroundColor: props.colors.surfaceSoft }}>
                  <If when={!narrow()}><Text style={{ fontSize: 11, color: props.colors.muted }}>当前模型</Text></If>
                  <Text style={{ flexShrink: 1, minWidth: 0, fontSize: 12, fontWeight: '600', color: props.colors.primary,
                    numberOfLines: 1 }}>{state().model || '选择模型'}</Text>
                  <Text style={{ fontSize: 12, color: props.colors.muted }}>⌄</Text>
                </View>
              }>
              <Scroll style={{ maxHeight: Math.min(480, windowSize().height * .7) }}>
                <If when={state().menu}>
                  {menu => <ModelSettings id={state().id} menu={menu()} colors={props.colors} />}
                </If>
              </Scroll>
            </Popover>
          </View>
          <If when={state().remaining}><Text style={{ fontSize: 10, color: props.colors.muted }}>{state().remaining}</Text></If>
          <Button accessibilityLabel={state().imageCount ? '继续添加图片' : '添加图片'} disabled={!state().canAttach}
            onPress={() => host.post('chat.pickImage', { id: state().id })}
            style={{ height: 34, borderRadius: 17, paddingHorizontal: 12, justifyContent: 'center',
              opacity: state().canAttach ? 1 : .5, backgroundColor: props.colors.surfaceSoft }}>
            <Text style={{ fontSize: 13, color: props.colors.primary }}>{state().imageCount ? state().imageCount + '/3' : '图片'}</Text>
          </Button>
          <Button accessibilityLabel="发送" disabled={!state().canSend}
            onPress={() => host.post('chat.send', { id: state().id })}
            style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: state().canSend ? props.colors.accent : props.colors.surfaceSoft,
              opacity: state().canSend ? 1 : .8, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 22, fontWeight: '600', color: state().canSend ? props.colors.onAccent : props.colors.muted }}>↑</Text>
          </Button>
        </View>
      </View>
      <If when={state().error}><Text role="alert" style={{ color: props.colors.danger, fontSize: 12 }}>{state().error}</Text></If>
      <Text style={{ fontSize: 10, color: props.colors.muted, textAlign: 'center' }}>云团也可能会出错，请核实重要信息。</Text>
      <Dialog open={!!state().info} accessibilityLabel="会话信息" onOpenChange={({ open }) => host.post('chat.panel', { open })}
        backdropStyle={{ backgroundColor: 'rgba(15,23,42,.32)' }}
        style={{ height: '100%', width: Math.min(360, windowSize().width - 24), marginLeft: Math.max(24, windowSize().width - 360) }}>
        <If when={state().info}>
          {info => <Inspector state={state()} info={info()} colors={props.colors} />}
        </If>
      </Dialog>
    </View>
  )
}
