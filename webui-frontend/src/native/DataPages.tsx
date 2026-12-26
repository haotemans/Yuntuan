import { computed, host } from 'nsh'
import { platformTitle } from '../platforms'
import { Panel, usePanel, type PageProps } from './Panel'

function navigate(url: string) {
  host.post('app.navigate', { url })
}

// A switch keeps the channel but deliberately leaves the previous person,
// search and date behind. The host keys the editor by channel for the same reason.
function channelTabs(platform: string, selected: string) {
  return [
    { label: '记忆库', path: 'memories' },
    { label: '关系图谱', path: 'relations' },
  ].map(({ label, path }) => ({
    label, selected: selected === path, disabled: !platform,
    onPress: () => { if (platform && path !== selected) navigate('/' + path + '/' + platform) },
  }))
}

export function Memories(props: PageProps) {
  const { state, send, bridge } = usePanel({ platform: '', count: 0, busy: true })
  return (
    <Panel page={props} bridge={bridge} title={'记忆库 · ' + (platformTitle(state().platform) || '加载中…')}
      subtitle={state().count + ' 位人物'}
      back={{ label: '返回平台列表', onPress: () => navigate('/memories') }}
      tabs={channelTabs(state().platform, 'memories')} tabLabel="渠道视图切换" tabsPosition="top"
      actions={[{ label: '刷新', onPress: () => send('refresh'), disabled: state().busy }]} />
  )
}

export function Relations(props: PageProps) {
  const { state, send, bridge } = usePanel({ platform: '', nodes: 0, edges: 0, canFit: false })
  return (
    <Panel page={props} bridge={bridge} title={'关系图谱 · ' + (platformTitle(state().platform) || '加载中…')}
      subtitle={state().nodes + ' 节点 · ' + state().edges + ' 关系'}
      back={{ label: '返回平台列表', onPress: () => navigate('/relations') }}
      tabs={channelTabs(state().platform, 'relations')} tabLabel="渠道视图切换" tabsPosition="top"
      actions={[{ label: '重置视图', onPress: () => send('fit'), disabled: !state().canFit }]} />
  )
}

export function Meme(props: PageProps) {
  const { state, send, bridge, ready } = usePanel({ pending: 0, active: 0, status: 'pending', busy: false, loading: true })
  const disabled = computed(() => !ready() || state().busy)
  return (
    <Panel page={props} bridge={bridge} title="表情图库"
      subtitle={'待审 ' + state().pending + ' · 已入库 ' + state().active}
      actions={[{ label: '刷新', onPress: () => send('refresh'), disabled: disabled() || state().loading }]}
      tabLabel="审核状态" tabs={[
        { label: '待审队列 (' + state().pending + ')', selected: state().status === 'pending',
          disabled: disabled(), onPress: () => send('status', 'pending') },
        { label: '已入库 (' + state().active + ')', selected: state().status === 'active',
          disabled: disabled(), onPress: () => send('status', 'active') },
      ]} />
  )
}

export { Trace } from './Trace'
export { Tasks } from './Tasks'
