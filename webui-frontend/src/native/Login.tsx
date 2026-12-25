import { cleanup, computed, host, Image, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import mascot from '../assets/mascot.png'
import { palette } from './palette'
import type { AppState } from './Workspace'

const highlights = ['实时决策追踪与任务回放', '长期记忆与关系网络图谱', '多模型路由与扩展插件管理']

export default function Login(props: { dark: boolean, preset?: string, onLogin: (state: AppState) => void }) {
  const colors = computed(() => palette(props.dark, props.preset))
  const compact = computed(() => windowSize().width <= 860)
  const setup = signal(false)
  const password = signal('')
  const reveal = signal(false)
  const busy = signal(false)
  const error = signal('')
  let disposed = false
  cleanup(() => { disposed = true })

  host.call('auth.status', {}).then(value => {
    if (!disposed) setup.set((value as { need_setup: boolean }).need_setup === true)
  }).catch(() => {
    // Login still works if the status request is temporarily unavailable.
  })

  async function submit(value: string) {
    if (busy()) return
    if (!value) {
      error.set('请输入密码')
      return
    }
    error.set('')
    busy.set(true)
    try {
      const result = await host.call('auth.login', { password: value }) as AppState
      if (!disposed) {
        password.set('')
        props.onLogin(result)
      }
    } catch (reason) {
      if (!disposed) error.set(reason instanceof Error && reason.message || '登录失败')
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  return (
    <Scroll style={{ flex: 1, backgroundColor: colors().background }}>
      <View style={{ minHeight: windowSize().height, flexDirection: compact() ? 'column' : 'row' }}>
        <View style={{
          width: compact() ? '100%' : '44%', justifyContent: 'center',
          paddingVertical: compact() ? 32 : 64, paddingHorizontal: compact() ? 24 : 56,
          backgroundColor: '#0f172a', backgroundImage: 'linear-gradient(145deg, #0f172a 0%, #1e293b 55%, #1e3a8a 100%)',
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <Image src={mascot} style={{ width: 48, height: 48, borderRadius: 12 }} />
            <Text style={{ fontSize: 32, fontWeight: '700', color: '#f8fafc' }}>云团</Text>
          </View>
          <Text style={{ marginTop: 16, marginBottom: 32, fontSize: 15, color: '#cbd5e1' }}>智能群聊 Agent 管理控制台</Text>
          <View style={{ gap: 10, alignItems: 'flex-start' }}>
            <Each of={highlights}>
              {label => (
                <View style={{
                  flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 9, paddingHorizontal: 14, borderRadius: 8,
                  borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(255,255,255,0.05)',
                }}>
                  <View style={{ backgroundColor: '#93c5fd', width: 6, height: 6, borderRadius: 3 }} />
                  <Text style={{ fontSize: 13, color: '#e2e8f0' }}>{label()}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
        <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 24 }}>
          <View style={{
            width: '100%', maxWidth: 380, padding: 28, gap: 16,
            backgroundColor: colors().surface, borderWidth: 1, borderRadius: 12, borderColor: colors().border,
          }}>
            <Text role="header" accessibilityLevel={1} style={{ fontSize: 18, fontWeight: '600', color: colors().text }}>
              {setup() ? '初始化管理员密码' : '管理员登录'}
            </Text>
            <View style={{
              flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 8, borderColor: colors().border,
            }}>
              <Input accessibilityLabel="管理员密码" value={password()} onChange={({ value }) => password.set(value)}
                masked={!reveal()} autoComplete={setup() ? 'new-password' : 'current-password'}
                placeholder={setup() ? '设置初始管理员密码' : '输入管理员密码'}
                onSubmit={({ text }) => submit(text)} returnKeyType="go" disabled={busy()}
                style={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 12, fontSize: 15,
                  color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
              <Button accessibilityLabel={reveal() ? '隐藏密码' : '显示密码'} onPress={() => reveal.set(!reveal())}
                style={{ justifyContent: 'center', paddingHorizontal: 12, height: 44 }}>
                <Text style={{ color: colors().secondary, fontSize: 13 }}>{reveal() ? '隐藏' : '显示'}</Text>
              </Button>
            </View>
            <Button disabled={busy()} onPress={() => submit(password())}
              style={{ height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 8,
                backgroundColor: '#2563eb', opacity: busy() ? 0.65 : 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: '#ffffff' }}>
                {busy() ? '登录中…' : setup() ? '完成设置并登录' : '登录控制台'}
              </Text>
            </Button>
            <If when={error()}>
              <Text role="alert" style={{ color: colors().danger, fontSize: 14 }}>{error()}</Text>
            </If>
          </View>
        </View>
      </View>
    </Scroll>
  )
}
