import { cleanup, computed, host, signal, Text, View } from 'nsh'
import { CenteredDialog } from './Modal'
import { Action } from './ProfileFields'
import type { PaletteTokens } from './palette'

type Scope = 'official' | 'onebot' | 'group'
type Connection = { id: string, account?: string, state: string }
export type OwnerPolicy = {
  owner_qq?: string, configured_owner_qq?: string, official_owners?: string[], configured_official_owners?: string[],
  login_owner?: string, connections?: Connection[]
}
type Result = { id?: string, command?: string, account?: string, expires_in?: number, sender?: string, failed?: boolean, error?: string }
type Change = { action: 'remove' | 'disable_login' | 'confirm', sender: string, enable?: boolean }
const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: 9 }
const states: Record<string, string> = { online: '已连接', connecting: '连接中', reconnecting: '重连中', disabled: '未启用', offline: '未连接', error: '连接异常' }
const channels = [
  { id: 'qq_official', name: 'QQ 官方 Bot', field: 'AppID', scope: 'official' as const },
  { id: 'onebot', name: 'OneBot', field: '机器人 QQ', scope: 'onebot' as const },
]

function identity(key: string) {
  const value = key.replace(/^qq-official_(user|group)_/, '')
  return (key.startsWith('qq-official_group_') ? '群身份 ' : key.startsWith('qq-official_user_') ? '私聊 ' : 'QQ ') +
    (value.length > 24 ? value.slice(0, 13) + '…' + value.slice(-8) : value)
}

export function OwnerVerification(props: {
  policy: OwnerPolicy, colors: PaletteTokens, locked: boolean, refresh: () => void
}) {
  const body = computed(() => ({ fontSize: 13, lineHeight: 21, color: props.colors.secondary }))
  const heading = computed(() => ({ color: props.colors.text, fontSize: 15, fontWeight: '600' as const }))
  const scope = signal<Scope>('official'), task = signal(''), command = signal(''), sender = signal(''), account = signal('')
  const remaining = signal(0), busy = signal(false), copied = signal(false), change = signal<Change | null>(null)
  const error = signal(''), notice = signal('')
  const keys = computed(() => props.policy.configured_official_owners || [])
  const pending = computed(() => JSON.stringify(keys()) !== JSON.stringify(props.policy.official_owners || []))
  const locked = computed(() => props.locked || busy())
  const connection = (id: string) => props.policy.connections?.find(item => item.id === id)
  const online = (id: string) => connection(id)?.state === 'online' && !!connection(id)?.account
  const title = computed(() => scope() === 'onebot' ? 'OneBot 好友私聊' : scope() === 'group' ? 'QQ 官方 Bot 群身份' : 'QQ 官方 Bot 私聊')
  let stopped = false, checking = false, deadline = 0
  let timer: ReturnType<typeof setInterval> | undefined

  function reset() {
    clearInterval(timer)
    task.set('')
    command.set('')
    sender.set('')
    remaining.set(0)
    copied.set(false)
    change.set(null)
  }
  async function request(body: Record<string, unknown>) {
    const result = await host.call('management.owner', body) as Result
    if (result.failed) throw Error(result.error || '无法完成验证，请检查连接后重试')
    return result
  }
  async function check(id: string) {
    if (checking || busy() || sender() || task() !== id) return
    checking = true
    try {
      const result = await request({ action: 'check', id })
      if (stopped || task() !== id) return
      if (result.sender) {
        sender.set(result.sender)
        command.set('')
      }
      error.set('')
    } catch (e) {
      if (!stopped && task() === id) {
        error.set((e as Error).message)
        reset()
      }
    } finally { checking = false }
  }
  async function begin(kind: Scope) {
    if (locked() || task()) return
    busy.set(true)
    notice.set('')
    error.set('')
    try {
      const result = await request({ action: 'start', scope: kind })
      if (!result.id || !result.command || !result.expires_in) throw Error('没有取得验证指令')
      const id = result.id
      if (stopped) { void request({ action: 'cancel', id }).catch(() => {}); return }
      task.set(id)
      scope.set(kind)
      command.set(result.command)
      account.set(result.account || '')
      remaining.set(result.expires_in)
      deadline = Date.now() + result.expires_in * 1000
      timer = setInterval(() => {
        remaining.set(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
        if (!remaining()) {
          reset()
          error.set('验证已过期，请重新发起')
        } else if (remaining() % 2 === 0) void check(id)
      }, 1000)
    } catch (e) {
      if (!stopped) error.set((e as Error).message)
    } finally { if (!stopped) busy.set(false) }
  }
  function cancel() {
    const id = task()
    reset()
    if (id) void request({ action: 'cancel', id }).catch(() => {})
  }
  cleanup(() => {
    stopped = true
    clearInterval(timer)
    if (task()) void request({ action: 'cancel', id: task() }).catch(() => {})
  })

  async function copy() {
    const id = task()
    const done = await host.call('data.copy', { text: command() }).catch(() => false)
    if (stopped || task() !== id) return
    copied.set(done === true)
    error.set(done === true ? '' : '无法访问剪贴板，请手动复制上方指令')
  }
  async function save() {
    const item = change()
    if (!item || locked()) return
    busy.set(true)
    error.set('')
    notice.set('')
    const action = item.action
    change.set(null)
    try {
      await request(action === 'confirm'
        ? { action, id: task(), sender: item.sender, enable_login: !!item.enable }
        : { action, sender: item.sender })
      if (stopped) return
      reset()
      notice.set(action === 'disable_login' ? '已关闭 QQ 验证码登录，仍可使用密码。' :
        action === 'remove' ? '已移除该身份，关联的验证码登录已关闭。' :
        item.enable ? 'QQ 验证码登录已开启，下次登录即可使用。' : '主人验证完成。')
    } catch (e) {
      if (!stopped) { error.set((e as Error).message); reset() }
    } finally {
      if (!stopped) { busy.set(false); props.refresh() }
    }
  }
  const description = computed(() => {
    const item = change()
    if (!item) return ''
    if (item.action === 'disable_login') return '关闭 QQ 登录并退出通过验证码登录的会话？密码登录和聊天权限不变。'
    if (item.action === 'remove') return '移除该官方身份？关联的验证码登录和会话立即失效，聊天权限在重启云团后更新。'
    if (scope() === 'group') return '仅授予该成员在本群的身份。群身份不能登录控制台。'
    if (scope() === 'onebot') return '确认将此好友设为 OneBot 主人？重启云团后会替换原来的主人。'
    return item.enable
      ? '将该私聊设为主人并授予控制台登录权限。之后验证码只发给此账号，原收码账号的登录会话将失效。'
      : '将该私聊设为主人，允许管理插件和重启云团。现有登录设置不变。'
  })
  return (
    <View style={{ gap: 12 }}>
      <Text style={body()}>由本人向已连接的机器人发送一次性指令，核对发信人后再授权。请勿转发私聊指令。</Text>
      <Each of={channels} key={c => c.id}>
        {channel => (
          <View style={{ gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: props.colors.border }}>
            <View style={{ ...row, justifyContent: 'space-between' }}>
              <Text style={heading()}>{channel().name}</Text>
              <Text style={{ ...body(), color: online(channel().id) ? props.colors.ok : props.colors.secondary }}>
                {states[connection(channel().id)?.state || ''] || '未连接'}
              </Text>
            </View>
            <If when={connection(channel().id)?.account}>
              <Text style={body()}>{channel().field + '  ' + connection(channel().id)?.account}</Text>
            </If>
            <If when={channel().id === 'onebot'}>
              <Text style={body()}>{props.policy.owner_qq ? '当前主人 ' + props.policy.owner_qq : '尚未设置 OneBot 主人'}</Text>
              <If when={props.policy.configured_owner_qq && props.policy.configured_owner_qq !== props.policy.owner_qq}>
                <Text role="alert" style={body()}>{'新主人 ' + props.policy.configured_owner_qq + ' 已保存，重启云团后生效。'}</Text>
              </If>
            </If>
            <If when={channel().id === 'qq_official'}>
              <Text style={body()}>{'当前生效 ' + (props.policy.official_owners?.length || 0) + ' 个身份'}</Text>
              <Each of={keys()} key={key => key}>
                {key => <View style={row}>
                  <Text style={{ ...body(), flexShrink: 1 }}>{identity(key())}</Text>
                  <Action colors={props.colors} label="移除" name={'移除官方身份 ' + key()} disabled={locked() || !!task()}
                    onPress={() => change.set({ action: 'remove', sender: key() })} />
                </View>}
              </Each>
              <If when={pending()}><Text role="alert" style={body()}>官方身份已保存，重启云团后生效。</Text></If>
              <View style={row}>
                <Text style={{ ...body(), color: props.policy.login_owner ? props.colors.ok : props.colors.secondary, flexShrink: 1 }}>
                  {props.policy.login_owner ? '登录收码 · ' + identity(props.policy.login_owner) : 'QQ 验证码登录未开启，可在私聊验证后开通'}
                </Text>
                <If when={props.policy.login_owner}>
                  <Action colors={props.colors} label="关闭 QQ 登录" disabled={locked() || !!task()}
                    onPress={() => change.set({ action: 'disable_login', sender: props.policy.login_owner || '' })} />
                </If>
              </View>
            </If>
            <If when={!task()}>
              <View style={row}>
                <Action colors={props.colors} primary={channel().id === 'qq_official'}
                  label={channel().id === 'onebot' ? '验证 OneBot 主人' : '验证官方私聊'}
                  disabled={locked() || !online(channel().id)} onPress={() => begin(channel().scope)} />
                <If when={channel().id === 'qq_official'}>
                  <Action colors={props.colors} label="验证群身份" disabled={locked() || !online(channel().id)} onPress={() => begin('group')} />
                </If>
              </View>
            </If>
          </View>
        )}
      </Each>
      <If when={task()}>
        <View role="group" accessibilityLabel="验证主人账号" style={{ gap: 11, borderRadius: 16, padding: 15, backgroundColor: props.colors.primarySoft }}>
          <Text style={heading()}>{title() + ' · ' + remaining() + ' 秒'}</Text>
          <If when={!sender()}>
            <Text style={body()}>{scope() === 'group' ? '在目标群 @ 官方 Bot 发送以下群指令，仅验证本群身份。'
              : '请用主人账号私聊 ' + account() + ' 对应的机器人，单独发送以下指令。'}</Text>
            <Text style={{ fontSize: 14, lineHeight: 22, color: props.colors.text }}>{command()}</Text>
            <View style={row}>
              <Action colors={props.colors} primary label={copied() ? '已复制' : '复制指令'} onPress={copy} />
              <Text style={body()}>等待本人发信…</Text>
            </View>
          </If>
          <If when={sender()}>
            <Text style={body()}>已收到消息，请核对发信人。若不是本人，请取消验证。</Text>
            <Text style={{ fontSize: 13, lineHeight: 20, color: props.colors.text }}>{sender().replace(/(.{20})/g, '$1\u200b')}</Text>
            <View style={row}>
              <If when={scope() === 'official'}>
                <Action colors={props.colors} label="绑定并开启 QQ 登录" primary disabled={locked()}
                  onPress={() => change.set({ action: 'confirm', sender: sender(), enable: true })} />
              </If>
              <Action colors={props.colors} label={scope() === 'official' ? '只绑定主人' : scope() === 'group' ? '绑定群身份' : '绑定主人'}
                primary={scope() !== 'official'} disabled={locked()}
                onPress={() => change.set({ action: 'confirm', sender: sender() })} />
            </View>
          </If>
          <View style={row}><Action colors={props.colors} label="取消验证" disabled={busy()} onPress={cancel} /></View>
        </View>
      </If>
      <If when={notice()}><Text style={{ ...body(), color: props.colors.ok }}>{notice()}</Text></If>
      <If when={error()}><Text role="alert" style={{ ...body(), color: props.colors.danger }}>{error()}</Text></If>
      <CenteredDialog open={!!change()} label="操作确认" colors={props.colors} close={() => change.set(null)}>
        <Text style={heading()}>{identity(change()?.sender || '')}</Text>
        <Text style={body()}>{description()}</Text>
        <View style={{ ...row, justifyContent: 'flex-end' }}>
          <Action colors={props.colors} label="取消" onPress={() => change.set(null)} />
          <Action colors={props.colors} label="确认保存" primary disabled={locked()} onPress={save} />
        </View>
      </CenteredDialog>
    </View>
  )
}
