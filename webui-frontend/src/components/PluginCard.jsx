import { pluginStatus, pluginDuration } from '../plugin-ui'
import { Fragment } from 'preact'
import { NButton, NSwitch } from '../controls'
import { classes, computed, screen } from '../screen'
import './PluginCard.css'

export default screen(function PluginCard(props, emit) {
  const name = computed(() => props.plugin.display_name || props.plugin.name)
  const status = computed(() => pluginStatus(props.plugin, props.busy))

  return () => (
    <article
      class={classes("plugin-card", { 'needs-attention': status.value.tone === 'warning' || status.value.tone === 'error' })}
    >
      <button class="plugin-open" onClick={$event => { emit('open', props.plugin, 'overview') }} aria-label={`查看${name.value}详情`}>
        <div class="plugin-heading">
          <span class="plugin-seal" aria-hidden="true">{name.value[0]}</span>
          <span class={classes("plugin-state", status.value.tone)}>
            <i />
            {status.value.label}
          </span>
        </div>
        <h2>{name.value}</h2>
        <p class="plugin-purpose">{props.plugin.presentation?.purpose || props.plugin.description}</p>
        <div class="plugin-call-note">
          {(props.plugin.invocations?.active) ? <Fragment>{"正在处理请求，完成后自动更新"}</Fragment> : (props.plugin.invocations?.last_status === 'failed') ? <Fragment>{"最近一次调用未完成，查看原因"}</Fragment> : (props.plugin.invocations?.last_status === 'succeeded') ? <Fragment>
            {"最近调用成功 "}
            <span>{pluginDuration(props.plugin.invocations.last_duration_ms)}</span>
          </Fragment> : <Fragment>{"等待第一次调用"}</Fragment>}
        </div>
      </button>
      <footer>
        <NButton text class="plugin-configure" onClick={$event => { emit('open', props.plugin, 'config') }}>
          {"配置与用法 "}
          <span aria-hidden="true">{"›"}</span>
        </NButton>
        <NSwitch
          size="small"
          value={props.plugin.enabled}
          loading={props.busy || props.plugin.updating}
          disabled={props.busy || props.plugin.updating || props.plugin.pending_restart}
          aria-label={`启用${name.value}`}
          onUpdateValue={value => emit('toggle', props.plugin, value)}
         />
      </footer>
    </article>
  )
})
