import { host } from 'nsh'

function navigate(url: string) {
  host.post('app.navigate', { url })
}

// A switch keeps the channel but deliberately leaves the previous person,
// search and date behind. The workspace keys the page by channel for the same reason.
export function channelTabs(platform: string, selected: string) {
  return [
    { label: '记忆库', path: 'memories' },
    { label: '关系图谱', path: 'relations' },
  ].map(({ label, path }) => ({
    label, selected: selected === path, disabled: !platform,
    onPress: () => { if (platform && path !== selected) navigate('/' + path + '/' + platform) },
  }))
}
