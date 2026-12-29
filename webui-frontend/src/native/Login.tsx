import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import { BrandIcon, Cloud, Icon } from './Navigation'
import { palette } from './palette'
import type { AppState } from './Workspace'

export default function Login(props: { dark: boolean, onLogin: (state: AppState) => void }) {
  const colors = computed(() => palette(props.dark))
  const compact = computed(() => windowSize().width <= 860)
  const short = computed(() => windowSize().height < 640)
  const illustration = computed(() => compact()
    ? Math.min(232, windowSize().width * .5, windowSize().height * .28)
    : Math.min(452, windowSize().width * .37, windowSize().height * .56))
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
    <Scroll style={{ flex: 1, backgroundColor: colors().surface }}>
      <View web={{ element: 'main' }} accessibilityLabel="云团登录"
        style={{ minHeight: windowSize().height, alignItems: 'center', paddingHorizontal: compact() ? 20 : 48 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: 1440, gap: 10, height: compact() ? 68 : 88 }}>
          <BrandIcon size={36} radius={12} />
          <Text style={{ fontSize: 20, fontWeight: '600', color: colors().text }}>Yuntuan</Text>
          <View style={{ flex: 1 }} />
          <Button accessibilityLabel="切换主题" onPress={() => host.post('app.theme', { dark: !props.dark })}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
              backgroundColor: colors().surfaceSoft, borderWidth: 1, borderColor: colors().border }}>
            <Icon name={props.dark ? 'sun' : 'moon'} color={colors().text} style={{ width: 20, height: 20 }} />
          </Button>
        </View>
        <View style={{ flexGrow: 1, flexDirection: compact() ? 'column' : 'row', alignItems: 'center',
          justifyContent: compact() ? 'center' : 'space-between', width: '100%', maxWidth: 1120,
          gap: compact() ? 26 : 42, paddingTop: 16, paddingBottom: compact() ? 44 : 92 }}>
          <View style={{ alignItems: 'center', gap: 10, minWidth: 0, flexShrink: 1 }}>
            <If when={!compact() || !short()}><Cloud width={illustration()} /></If>
            <Text style={{ fontSize: compact() ? 32 : 50, fontWeight: '600', color: colors().text }}>云团工作台</Text>
            <If when={!compact() || !short()}>
              <Text style={{ fontSize: compact() ? 14 : 17, color: colors().secondary, textAlign: 'center' }}>
                管理各个渠道，查看云团的记忆和任务。
              </Text>
            </If>
          </View>
          <View role="group" accessibilityLabel="登录表单" style={{
            width: '100%', maxWidth: 424, minWidth: 0, flexShrink: 1, padding: compact() ? 24 : 36, gap: 19,
            backgroundColor: colors().surface, borderWidth: 1, borderRadius: 30, borderColor: colors().border,
          }}>
            <Text role="header" accessibilityLevel={1} style={{ fontSize: compact() ? 22 : 26, fontWeight: '600', color: colors().text }}>
              {setup() ? '初始化管理员密码' : '管理员登录'}
            </Text>
            <View role="group" accessibilityLabel="输入密码" style={{
              flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14,
              borderColor: colors().border, backgroundColor: colors().surface,
            }}>
              <Input accessibilityLabel="管理员密码" value={password()} onChange={({ value }) => password.set(value)}
                masked={!reveal()} autoComplete={setup() ? 'new-password' : 'current-password'}
                placeholder={setup() ? '设置初始管理员密码' : '输入管理员密码'}
                onSubmit={({ text }) => submit(text)} returnKeyType="go" disabled={busy()}
                style={{ flex: 1, minWidth: 0, height: 52, paddingHorizontal: 15, fontSize: 16,
                  color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
              <Button accessibilityLabel={reveal() ? '隐藏密码' : '显示密码'} onPress={() => reveal.set(!reveal())}
                style={{ justifyContent: 'center', paddingHorizontal: 12, height: 44 }}>
                <Text style={{ color: colors().secondary, fontSize: 13 }}>{reveal() ? '隐藏' : '显示'}</Text>
              </Button>
            </View>
            <Button disabled={busy()} onPress={() => submit(password())}
              style={{ height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: 25,
                backgroundColor: colors().accent, opacity: busy() ? 0.65 : 1 }}>
              <Text style={{ fontSize: 16, fontWeight: '600', color: colors().onAccent }}>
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
