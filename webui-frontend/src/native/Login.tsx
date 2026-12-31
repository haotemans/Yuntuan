import { cleanup, computed, host, Scroll, signal, Text, View, windowSize } from 'nsh'
import { Button, Input } from 'nsh/base'
import { BrandIcon, Cloud, Icon } from './Navigation'
import { palette } from './palette'
import type { AppState } from './Workspace'

const modes = [{ title: '密码登录', otp: false }, { title: 'QQ 验证码', otp: true }]

export default function Login(props: { dark: boolean, onLogin: (state: AppState) => void }) {
  const colors = computed(() => palette(props.dark))
  const compact = computed(() => windowSize().width <= 860)
  const short = computed(() => windowSize().height < 640)
  const illustration = computed(() => compact()
    ? Math.min(232, windowSize().width * .5, windowSize().height * .28)
    : Math.min(452, windowSize().width * .37, windowSize().height * .56))
  const setup = signal(false)
  const available = signal(false), useCode = signal(false), sending = signal(false)
  const code = signal(''), ticket = signal(''), cooldown = signal(0)
  let retryAt = 0, expiresAt = 0
  const password = signal('')
  const reveal = signal(false)
  const busy = signal(false)
  const error = signal('')
  let disposed = false
  const clock = setInterval(() => {
    if (cooldown()) cooldown.set(Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)))
    if (ticket() && Date.now() >= expiresAt) {
      ticket.set('')
      code.set('')
      if (useCode()) error.set('验证码已过期，请重新发送')
    }
  }, 1000)
  cleanup(() => { disposed = true; clearInterval(clock) })

  host.call('auth.status', {}).then(value => {
    if (disposed) return
    const status = value as { need_setup: boolean, qq_login?: boolean }
    setup.set(status.need_setup === true)
    available.set(!setup() && status.qq_login === true)
  }).catch(() => {
    // Login still works if the status request is temporarily unavailable.
  })

  async function send() {
    if (!available() || sending() || busy() || cooldown()) return
    sending.set(true)
    error.set('')
    ticket.set('')
    code.set('')
    const started = Date.now()
    try {
      const res = await host.call('auth.qq.send', {}) as { ticket?: string, expires_in: number, retry_after: number, error?: string }
      if (disposed) return
      retryAt = Date.now() + res.retry_after * 1000
      cooldown.set(res.retry_after)
      if (!res.ticket) { error.set(res.error || '验证码发送失败，请使用密码登录'); return }
      expiresAt = started + res.expires_in * 1000
      ticket.set(res.ticket)
    } catch {
      if (!disposed) error.set('发送失败，请使用密码登录')
    } finally { if (!disposed) sending.set(false) }
  }

  function switchMode() {
    if (busy() || sending()) return
    useCode.set(!useCode())
    reveal.set(false)
    code.set('')
    error.set('')
  }

  async function submit(value: string) {
    if (busy() || sending()) return
    if (useCode() && !ticket()) { error.set('请先获取验证码'); return }
    if (!value || (useCode() && !/^\d{8}$/.test(value))) {
      error.set(useCode() ? '请输入 8 位数字验证码' : '请输入密码')
      return
    }
    error.set('')
    busy.set(true)
    try {
      const result = await (useCode()
        ? host.call('auth.qq.login', { code: value, ticket: ticket() })
        : host.call('auth.login', { password: value })) as AppState
      if (!disposed) {
        password.set('')
        code.set('')
        ticket.set('')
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
            <If when={available()}>
              <View role="tablist" accessibilityLabel="登录方式" style={{ flexDirection: 'row', padding: 4, borderRadius: 23, backgroundColor: colors().surfaceSoft }}>
                <Each of={modes} key={item => item.title}>
                  {mode => (
                    <View role="tab" accessibilityLabel={mode().title} onPress={() => { if (useCode() !== mode().otp) switchMode() }}
                      accessibilityState={{ selected: useCode() === mode().otp, disabled: busy() || sending() }}
                      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 20, height: 38,
                        backgroundColor: useCode() === mode().otp ? colors().surface : colors().surfaceSoft }}>
                      <Text style={{ fontSize: 14, color: useCode() === mode().otp ? colors().primary : colors().secondary }}>{mode().title}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
            <If when={!useCode()}>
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
            </If>
            <If when={useCode()}>
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14,
                  borderColor: colors().border, backgroundColor: colors().surface }}>
                  <Input accessibilityLabel="QQ 登录验证码" value={code()} onChange={({ value }) => code.set(value.trim())}
                    autoComplete="off" maxLength={8} placeholder="8 位验证码" returnKeyType="go" disabled={busy() || sending()}
                    onSubmit={({ text }) => submit(text.trim())}
                    style={{ flex: 1, minWidth: 0, height: 52, paddingHorizontal: 12, fontSize: 16,
                      color: colors().text, placeholderColor: colors().muted, caretColor: colors().primary }} />
                  <Button disabled={sending() || busy() || !!cooldown()} onPress={send}
                    style={{ justifyContent: 'center', paddingHorizontal: 12, height: 44 }}>
                    <Text style={{ color: cooldown() ? colors().secondary : colors().primary, fontSize: 13 }}>
                      {sending() ? '发送中…' : cooldown() ? cooldown() + ' 秒后重发' : ticket() ? '重新发送' : '发送验证码'}
                    </Text>
                  </Button>
                </View>
                <Text style={{ fontSize: 13, lineHeight: 20, color: ticket() ? colors().ok : colors().secondary }}>
                  {ticket() ? '已发至 QQ 官方 Bot 私聊，5 分钟内在本页填写。' : '验证码仅发送至已验证的主人私聊。'}
                </Text>
              </View>
            </If>
            <Button disabled={busy() || sending()} onPress={() => submit(useCode() ? code() : password())}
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
