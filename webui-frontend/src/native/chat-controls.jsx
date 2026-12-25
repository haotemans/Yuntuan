import { Fragment, render } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { actionColor } from '../fmt'
import { classes } from '../screen'
import { RouterLink } from '../router'
import { NButton, NDrawer, NDrawerContent, NInputNumber, NPopover, NSelect } from '../controls'
import YtSkeleton from '../components/YtSkeleton'
import EmptyState from '../components/EmptyState'
import fullMascot from '../assets/mascot.png'
import { mountStream } from './chat-stream'
import './chat-controls.css'

const mascot = document.querySelector('link[rel="apple-touch-icon"]')?.href || fullMascot

function Placeholder({ session }) {
  const { messagesLoading, activeId, creating, createSession } = session
  if (messagesLoading.value) return [1, 2, 3].map(i => <YtSkeleton key={i} height={44} radius={12} />)
  return (
    <div class="chat-welcome">
      <img src={mascot} class="chat-welcome-logo" alt="云团" />
      <h2>今天想聊些什么？</h2>
      <p>{activeId.value ? '从一个想法开始，和云团一起聊聊。' : '新建一个会话，开始和云团对话。'}</p>
      {!activeId.value && <NButton secondary loading={creating.value} onClick={createSession}>新建会话</NButton>}
    </div>
  )
}

function Composer({ session }) {
  const {
    input, activeId, sending, send, sendError, canSend, MAX_TEXT, modelDirty, modelMenuOpen, modelOptions,
    modelError, modelSaving, applyModel, panelOpen, speed, latestCall, contextPercent, viewportWidth,
    activeModel, ui, draftModel, draftWindow, runtime, thinking,
  } = session
  const inputEl = useRef(null)
  const sent = useRef(false)
  useLayoutEffect(() => {
    const el = inputEl.current
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 200) + 'px'
  }, [input.value, viewportWidth.value])
  useLayoutEffect(() => {
    if (sent.current && !sending.value && sent.current === activeId.value) inputEl.current.focus()
    sent.current = sending.value && activeId.value
  }, [sending.value, activeId.value])
  function onKeydown(event) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    event.preventDefault()
    void send()
  }
  return (
    <footer class="chat-composer-wrap">
      <div class="chat-composer">
        <textarea
          ref={inputEl}
          onInput={$event => { input.value = $event.currentTarget.value }}
          value={input.value}
          class="chat-input"
          rows="1"
          maxLength={MAX_TEXT}
          disabled={!activeId.value || sending.value}
          placeholder="给云团发消息"
          aria-label="消息输入框"
          onKeyDown={onKeydown}
         />
        {(modelDirty.value) ? <div class="chat-draft-warning" role="status">
          {"模型设置未应用 "}
          <button onClick={$event => { modelMenuOpen.value = true }}>{"继续设置"}</button>
        </div> : null}
        <div class="chat-composer-foot">
          <div class="chat-composer-status">
            <button class="chat-inline-metrics mono" onClick={$event => { panelOpen.value = true }} aria-label="查看生成统计">
              <span>{speed(latestCall.value?.tokens_per_second)}</span>
              <span class={classes({ 'is-high': (contextPercent.value ?? 0) >= 85 })}>
                {"上下文 "}
                {contextPercent.value != null ? contextPercent.value + '%' : '—'}
              </span>
            </button>
            <NPopover
              onUpdateShow={$event => { modelMenuOpen.value = $event }}
              show={modelMenuOpen.value}
              trigger="click"
              placement="top-start"
              width={Math.min(340, viewportWidth.value - 32)}
              showArrow={false}
              style={{ padding: '20px', borderRadius: '16px', maxHeight: 'min(480px, 70dvh)', overflowY: 'auto' }}
              slots={{ trigger: () => (<>
                <button class="chat-model-trigger" aria-label="选择聊天模型" aria-expanded={modelMenuOpen.value}>
                  <span class="chat-model-label">{"当前模型"}</span>
                  <span class="chat-live-model">{activeModel.value || '选择模型'}</span>
                  <svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg>
                </button>
              </>) }}
            >
              <section class={classes("chat-model-menu model-workbench", { 'is-dark': ui.dark })}>
                <div class="chat-panel-title">{"Chat 模型"}</div>
                <p class="metric-note">{"仅用于当前会话"}</p>
                <NSelect
                  aria-label="Chat 模型"
                  value={draftModel.value}
                  options={modelOptions.value}
                  filterable
                  clearable
                  placeholder="跟随默认 Chat"
                  disabled={!runtime.value || modelSaving.value}
                  onUpdateValue={$event => { draftModel.value = $event }}
                 />
                <label class="context-label">
                  {"上下文窗口 · tokens "}
                  <NInputNumber
                    onUpdateValue={$event => { draftWindow.value = $event }}
                    value={draftWindow.value}
                    aria-label="上下文窗口"
                    min={16384}
                    max={2097152}
                    step={1024}
                    clearable
                    placeholder="未知 / 不额外限制"
                    disabled={!runtime.value || modelSaving.value}
                   />
                </label>
                <p class="metric-note">{"留空跟随默认设置；容量由你指定。"}</p>
                <NButton
                  block
                  secondary
                  loading={modelSaving.value}
                  disabled={!activeId.value || !runtime.value || !modelDirty.value || sending.value || thinking.value}
                  onClick={applyModel}
                >{"应用到本会话"}</NButton>
                {(modelError.value) ? <p class="chat-error" role="alert">{modelError.value}</p> : null}
                <RouterLink to="/models" class="chat-panel-link">{"管理模型服务 ↗"}</RouterLink>
              </section>
            </NPopover>
          </div>
          {(input.value.length > 3000) ? <span class="chat-count mono">
            {input.value.length}
             / {MAX_TEXT}
          </span> : null}
          <button class="chat-send" aria-label="发送" disabled={!canSend.value} onClick={send}><svg viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
        </div>
      </div>
      {(sendError.value) ? <p class="chat-error" role="alert">{sendError.value}</p> : null}
      <div class="chat-composer-caption">{"云团也可能会出错，请核实重要信息。"}</div>
    </footer>
  )
}

function Details({ session }) {
  const {
    panelOpen, viewportWidth, ui, activeModel, binding, reasoning, activeId, loadRuntime, runtimeError,
    speed, latestCall, count, duration, contextPercent, runtime, status, modelNotReady, activeSession,
    messages, decisions, failures,
  } = session
  if (!panelOpen.value) return null
  return (
    <NDrawer
      onUpdateShow={$event => { panelOpen.value = $event }}
      show={panelOpen.value}
      width={Math.min(360, viewportWidth.value - 24)}
      placement="right"
      style={{ background: 'var(--yt-surface)' }}
    >
      <NDrawerContent
        title="会话信息"
        nativeScrollbar={false}
        bodyContentStyle={{ padding: '0 24px 24px' }}
        slots={{ header: () => (<>
          <div class="chat-panel-heading">
            {"会话信息"}
            <button class="chat-icon-button" aria-label="收起模型面板" onClick={$event => { panelOpen.value = false }}>{"×"}</button>
          </div>
        </>) }}
      >
        <aside class={classes("chat-panel", { 'is-dark': ui.dark })}>
          <section class="chat-panel-block">
            <div class="chat-panel-title">{"模型编排"}</div>
            {((['router', 'chat', 'agent']) ?? []).map((role) => (<div key={role} class="role-summary">
              <span class="role-pill">{({ router: 'Router', chat: 'Chat', agent: 'Agent' }[role])}</span>
              <span>
                {role === 'chat' ? activeModel.value || '未配置' : binding(role)?.model || '未配置'}
              </span>
            </div>))}
            {reasoning.value && <p class="metric-note">Chat 思考强度 · {reasoning.value[0]}，由模型服务的角色配置决定。<RouterLink to="/models" class="chat-panel-link">查看配置</RouterLink></p>}
          </section>
          <section class="chat-panel-block">
            <div class="chat-panel-title">
              {"生成统计 "}
              <NButton text size="tiny" disabled={!activeId.value} onClick={$event => { loadRuntime(activeId.value) }}>{"刷新"}</NButton>
            </div>
            {(runtimeError.value) ? <p class="chat-error" role="alert">{runtimeError.value}</p> : null}
            <div class="token-speed mono">{speed(latestCall.value?.tokens_per_second)}</div>
            <p class="metric-note">{"最近一次 Chat · 完整请求平均速度，含首 token 等待"}</p>
            <dl class="chat-facts">
              <div>
                <dt>{"输入 / 输出"}</dt>
                <dd class="mono">
                  {count(latestCall.value?.prompt_tokens)}
                  {" / "}
                  {count(latestCall.value?.completion_tokens)}
                </dd>
              </div>
              <div>
                <dt>{"请求 / 排队"}</dt>
                <dd class="mono">
                  {duration(latestCall.value?.elapsed_ms)}
                  {" / "}
                  {duration(latestCall.value?.queue_ms)}
                </dd>
              </div>
              <div>
                <dt>{"本轮窗口占用"}</dt>
                <dd class="mono">
                  {count(latestCall.value?.prompt_tokens)}
                  {" / "}
                  {count(latestCall.value?.context_window)}
                </dd>
              </div>
            </dl>
            <div
              class="context-meter"
              role="progressbar"
              aria-label="上下文窗口占用"
              aria-valuenow={contextPercent.value ?? undefined}
              aria-valuemin={0}
              aria-valuemax={100}
            ><span class={classes({ 'is-high': (contextPercent.value ?? 0) >= 85 })} style={{ width: `${contextPercent.value || 0}%` }} /></div>
            <p class="metric-note">
              {latestCall.value?.context_window ? '按该次请求返回的输入 token 计算；不等于完整聊天历史。' : '窗口容量未设置，暂不计算占用比例。'}
              {" 未返回用量时显示 —。"}
            </p>
            <p class="metric-note">
              {"宿主上下文预算 "}
              {runtime.value?.context_budget_chars?.toLocaleString() || '—'}
              {" 字符，与模型 token 容量不同。"}
            </p>
          </section>
          <section class="chat-panel-block">
            <div class="chat-panel-title">{"当前会话"}</div>
            <dl class="chat-facts">
              <div>
                <dt>{"会话 ID"}</dt>
                <dd class="mono">{activeId.value || '—'}</dd>
              </div>
              <div>
                <dt>{"接入平台"}</dt>
                <dd class="mono">{status.value?.platform || '—'}</dd>
              </div>
              <div>
                <dt>{"运行状态"}</dt>
                <dd class="mono">{status.value?.state || '—'}</dd>
              </div>
              <div>
                <dt>{"模型"}</dt>
                <dd>{modelNotReady.value ? '未就绪' : '就绪'}</dd>
              </div>
              <div>
                <dt>{"消息数"}</dt>
                <dd class="mono">{activeSession.value?.message_count ?? messages.value.length}</dd>
              </div>
            </dl>
          </section>
          <section class="chat-panel-block">
            <div class="chat-panel-title">{"Router 追踪"}</div>
            {(decisions.value.length) ? <Fragment>
              {((decisions.value) ?? []).map((decision, index) => (<div key={index} class="chat-decision">
                <span class="chat-decision-action" style={{ background: actionColor(decision.action) }} />
                <span class="chat-decision-text">
                  {decision.action || '未知动作'}
                  {" · "}
                  {decision.reason || '无理由'}
                </span>
                {(decision.elapsed_ms != null) ? <span class="mono chat-decision-time">
                  {decision.elapsed_ms}
                  {"ms"}
                </span> : null}
              </div>))}
            </Fragment> : <EmptyState title="暂无决策记录" />}
            <RouterLink to="/trace" class="chat-panel-link">{"查看全部记录"}</RouterLink>
          </section>
          {(failures.value.length) ? <section class="chat-panel-block">
            <div class="chat-panel-title">{"运行失败"}</div>
            {((failures.value) ?? []).map((failure, index) => (<div key={index} class="chat-decision">
              <span class="chat-decision-action" style="background: var(--yt-danger)" />
              <span class="chat-decision-text">
                {failure.stage || '未知阶段'}
                {" · "}
                {failure.code || '未知错误'}
              </span>
            </div>))}
          </section> : null}
          <section class="chat-panel-block">
            <div class="chat-panel-title">{"记忆与关系"}</div>
            <RouterLink to="/memories" class="chat-panel-link">{"记忆库"}</RouterLink>
            <RouterLink to="/relations" class="chat-panel-link">{"关系图谱"}</RouterLink>
          </section>
        </aside>
      </NDrawerContent>
    </NDrawer>
  )
}

// The NSH component owns both mounts. Only the form and transient overlays use
// Preact. Live rows update independently of typing, model edits and focus.
export function mountChatControls(element, session) {
  const container = document.createElement('div')
  container.className = 'chat-conversation'
  const widgets = document.createElement('div')
  widgets.style.display = 'contents'
  container.append(widgets)
  element.append(container)
  const stream = mountStream(container, session)
  render(<Placeholder session={session} />, stream.placeholder)
  render(<><Composer session={session} /><Details session={session} /></>, widgets)
  return () => {
    render(null, widgets)
    render(null, stream.placeholder)
    stream.destroy()
    container.remove()
  }
}
