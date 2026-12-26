import { cleanup, computed, host } from 'nsh'
import { Panel, usePanel, type PageProps } from './Panel'
export { Backup } from './Backup'
export { Plugins } from './Plugins'

function pollEvery(ms: number, tick: () => void) {
  const timer = setInterval(tick, ms)
  cleanup(() => clearInterval(timer))
}

export { Logs } from './Logs'

export function Schedules(props: PageProps) {
  const { state, send, bridge } = usePanel({ mode: 'agent', loading: true, error: '' })
  pollEvery(10000, () => { if (!state().loading) send('poll') })
  return (
    <Panel page={props} bridge={bridge} title="定时任务" subtitle="北京时间" alert={state().error}
      actions={[{ label: '刷新', disabled: state().loading, onPress: () => send('refresh') }]}
      tabLabel="任务类别" tabs={[
        { label: '云团任务', selected: state().mode === 'agent', onPress: () => send('mode', 'agent') },
        { label: '固定工具', selected: state().mode === 'tool', onPress: () => send('mode', 'tool') },
      ]} />
  )
}

const pluginTabs = [
  { id: 'overview', label: '概览' }, { id: 'config', label: '连接配置' }, { id: 'skills', label: 'Skills / Tools' },
  { id: 'links', label: '分享守护' }, { id: 'runtime', label: '运行记录' },
]

export function PluginSettings(props: PageProps) {
  const { state, send, bridge } = usePanel({
    name: '', title: '', purpose: '', enabled: false, tab: 'overview', disabled: true, notice: '', tone: '',
  })
  const tabs = computed(() => !state().name ? [] : pluginTabs
    .filter(item => item.id !== 'links' || state().name === 'quark-drive')
    .map(item => ({ label: item.label, selected: state().tab === item.id, onPress: () => send('tab', item.id) })))
  pollEvery(2500, () => send('poll'))
  return (
    <Panel page={props} bridge={bridge} title={state().title || '插件设置'} subtitle={state().purpose}
      back={{ label: '返回插件列表', onPress: () => host.post('app.navigate', { url: '/plugins' }) }}
      notice={state().notice} tone={state().tone === 'success' ? 'ok' : state().tone === 'error' ? 'danger' : 'muted'}
      toggle={state().name ? {
        label: '启用插件', checked: state().enabled, disabled: state().disabled, onPress: () => send('toggle', state().name),
      } : undefined}
      tabLabel="插件详情" tabs={tabs()} />
  )
}
