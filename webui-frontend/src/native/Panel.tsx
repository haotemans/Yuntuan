import { computed, nativeComponent, Scroll, signal, Text, View, windowSize, type JSX, type NativeComponentRef } from 'nsh'
import { Button, Dialog } from 'nsh/base'
import { palette, type PaletteTokens } from './palette'

export type PageProps = { view: string, url: string, dark: boolean, preset?: string, collapsed: boolean }
type Confirmation = { id: number, message: string, accept: string, cancel: string }
type Bridge = {
  native?: boolean
  answer: (id: number, confirmed: boolean) => void
  attach: (node: NativeComponentRef | undefined) => void
  receive: (data: object) => void
  mounted: (event: { ready: boolean }) => void
  ready: () => boolean
}

export const nativeBridge = { native: true, ready: () => true } as const

// A ref addresses this editor alone, including when another route has an
// editor with the same action names. Never queue mutations across navigation.
export function usePanel<T extends object>(initial: T) {
  const state = signal<T>(initial)
  const ready = signal(false)
  let editor: NativeComponentRef | undefined
  const bridge: Bridge = {
    answer: (id, confirmed) => editor?.command('answer', { id, confirmed }),
    attach: node => { editor = node },
    receive: data => state.set({ ...initial, ...data }),
    mounted: event => ready.set(event.ready),
    ready,
  }
  function send(name: string, value?: string) {
    if (ready()) editor?.command(name, value ?? null)
  }
  return { state, ready, send, bridge }
}

type Action = {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
}
type PanelProps = {
  page: PageProps
  title: string
  subtitle?: string
  bridge: Bridge | typeof nativeBridge
  back?: Action
  actions?: Action[]
  toggle?: Action & { checked: boolean }
  tabs?: (Action & { selected: boolean })[]
  tabLabel?: string
  tabsPosition?: 'top' | 'bottom'
  tabsRole?: 'group' | 'tablist'
  notice?: string
  tone?: 'ok' | 'danger' | 'muted'
  alert?: string
  warning?: string
  children?: JSX.Element
}

function Segments(props: { panel: PanelProps, colors: PaletteTokens }) {
  const group = computed(() => props.panel.tabsRole === 'group')
  return (
    <View role={group() ? 'group' : 'tablist'} accessibilityLabel={props.panel.tabLabel}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
      <Each of={props.panel.tabs || []} key="index">
        {tab => (
          <View role={group() ? 'button' : 'tab'} accessibilityLabel={tab().label}
            accessibilityState={group() ? { pressed: tab().selected, disabled: !!tab().disabled }
              : { selected: tab().selected, disabled: !!tab().disabled }}
            onPress={() => { if (!tab().disabled) tab().onPress() }}
            hoverStyle={{ backgroundColor: props.colors.surfaceSoft }}
            style={{ borderRadius: 8, paddingHorizontal: 13, paddingVertical: 8, opacity: tab().disabled ? .5 : 1,
              backgroundColor: tab().selected ? props.colors.primarySoft : props.colors.surface }}>
            <Text style={{ fontSize: 13, fontWeight: tab().selected ? '600' : '400',
              color: tab().selected ? props.colors.primary : props.colors.secondary }}>{tab().label}</Text>
          </View>
        )}
      </Each>
    </View>
  )
}

export function Panel(props: PanelProps) {
  const colors = computed(() => palette(props.page.dark, props.page.preset))
  const compact = computed(() => windowSize().width < 900)
  const padding = computed(() => compact() ? 16 : Math.max(20, Math.min(40, windowSize().width * .025)))
  return (
    <Scroll style={{ flex: 1, minWidth: 0, backgroundColor: colors().background }}>
      <View web={{ element: 'main' }} style={{ paddingHorizontal: padding(), paddingVertical: compact() ? 20 : padding(),
        alignItems: 'center' }}>
        <View style={{ width: '100%', maxWidth: 1360, gap: 16 }}>
          <If when={props.back || props.tabsPosition === 'top'}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
              <If when={props.back}>
                {back => (
                  <Button accessibilityLabel={back().label} onPress={() => back().onPress()} style={{ paddingVertical: 8 }}>
                    <Text style={{ color: colors().primary, fontSize: 13 }}>{'〈 ' + back().label}</Text>
                  </Button>
                )}
              </If>
              <If when={props.tabsPosition === 'top' && props.bridge.ready() && props.tabs?.length}>
                <Segments panel={props} colors={colors()} />
              </If>
            </View>
          </If>
          <View web={{ element: 'header' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12,
            flexWrap: 'wrap', justifyContent: 'space-between', minHeight: 36 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, maxWidth: '100%' }}>
              <Text role="header" accessibilityLevel={1} style={{ fontSize: compact() ? 20 : 23,
                fontWeight: '600', color: colors().text, maxWidth: '100%' }}>{props.title}</Text>
              <If when={props.subtitle}>
                {label => <Text accessibilityLiveRegion="polite" style={{ fontSize: 12, paddingHorizontal: 8, paddingVertical: 4,
                  borderRadius: 6, color: colors().muted, backgroundColor: colors().surfaceSoft }}>{label()}</Text>}
              </If>
            </View>
            <If when={props.actions?.length || props.notice || props.toggle}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, maxWidth: '100%' }}>
                <If when={props.notice}>
                  {notice => <Text role="status" accessibilityLiveRegion="polite" style={{ fontSize: 13, maxWidth: '100%',
                    color: props.tone === 'danger' ? colors().danger : props.tone === 'ok' ? colors().ok : colors().muted }}>{notice()}</Text>}
                </If>
                <If when={props.toggle}>
                  {toggle => (
                    <View role="switch" accessibilityLabel={toggle().label}
                      accessibilityState={{ checked: toggle().checked, disabled: !!toggle().disabled }}
                      onPress={() => { if (!toggle().disabled && props.bridge.ready()) toggle().onPress() }}
                      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8, opacity: toggle().disabled ? .5 : 1 }}>
                      <Text style={{ fontSize: 13, color: colors().secondary }}>{toggle().label}</Text>
                      <View style={{ borderRadius: 12, padding: 3, width: 38, alignItems: toggle().checked ? 'flex-end' : 'flex-start',
                        backgroundColor: toggle().checked ? colors().primary : colors().muted }}>
                        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#ffffff' }} />
                      </View>
                    </View>
                  )}
                </If>
                <Each of={props.actions || []} key="index">
                  {action => (
                    <Button accessibilityLabel={action().label} disabled={!props.bridge.ready() || !!action().disabled}
                      onPress={() => action().onPress()} hoverStyle={{ opacity: .82 }}
                      style={{ paddingHorizontal: 13, height: 32, justifyContent: 'center', alignItems: 'center', borderRadius: 8,
                        opacity: action().disabled ? .5 : 1, backgroundColor: action().primary ? colors().primary : colors().surfaceSoft }}>
                      <Text style={{ fontSize: 13, color: action().primary ? '#ffffff' : colors().text }}>{action().label}</Text>
                    </Button>
                  )}
                </Each>
              </View>
            </If>
          </View>
          <If when={props.alert}>
            {error => <Text role="alert" style={{ padding: 12, borderRadius: 8, fontSize: 14,
              color: colors().danger, backgroundColor: colors().dangerSoft }}>{error()}</Text>}
          </If>
          <If when={props.warning}>
            {warning => <Text role="alert" style={{ padding: 12, borderRadius: 8, fontSize: 14,
              color: colors().text, backgroundColor: colors().surfaceSoft }}>{warning()}</Text>}
          </If>
          <If when={props.tabsPosition !== 'top' && props.bridge.ready() && props.tabs?.length}>
            <Segments panel={props} colors={colors()} />
          </If>
          {props.children}
          <If when={!props.bridge.native}>
            <WebEditor page={props.page} bridge={props.bridge as Bridge} />
          </If>
        </View>
      </View>
    </Scroll>
  )
}

function WebEditor(props: { page: PageProps, bridge: Bridge }) {
  const colors = computed(() => palette(props.page.dark, props.page.preset))
  const confirmation = signal<Confirmation | undefined>(undefined)
  function answer(confirmed: boolean) {
    const request = confirmation()
    if (!request) return
    confirmation.set(undefined)
    props.bridge.answer(request.id, confirmed)
  }
  const Editor = nativeComponent<{ route: string }, { snapshot: object, confirm: Confirmation, mounted: { ready: boolean } }>(
    'yuntuan.' + props.page.view + 'Editor', { props: ['route'], events: ['snapshot', 'mounted', 'confirm'] })
  return (
    <View style={{ width: '100%' }}>
      <Editor ref={node => props.bridge.attach(node)} route={props.page.url}
        onConfirm={event => confirmation.set(event)}
        onSnapshot={data => props.bridge.receive(data)} onMounted={event => props.bridge.mounted(event)}
        style={{ width: '100%', minHeight: 1 }} />
      <Dialog open={!!confirmation()} accessibilityLabel="操作确认"
        onOpenChange={event => { if (!event.open) answer(false) }}
        backdropStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.34)' }}
        style={{ width: Math.min(380, windowSize().width - 24), gap: 16, padding: 18,
          borderRadius: 14, backgroundColor: colors().surface }}>
        <Text style={{ fontSize: 15, color: colors().text }}>{confirmation()?.message || ''}</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
          <Button accessibilityLabel={confirmation()?.cancel || ''} onPress={() => answer(false)}
            style={{ paddingHorizontal: 14, paddingVertical: 9 }}>
            <Text style={{ fontSize: 14, color: colors().secondary }}>{confirmation()?.cancel || ''}</Text>
          </Button>
          <Button accessibilityLabel={confirmation()?.accept || ''} onPress={() => answer(true)}
            style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: colors().primary }}>
            <Text style={{ fontSize: 14, color: '#ffffff' }}>{confirmation()?.accept || ''}</Text>
          </Button>
        </View>
      </Dialog>
    </View>
  )
}
