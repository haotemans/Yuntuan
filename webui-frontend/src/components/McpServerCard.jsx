import { NSwitch } from '../controls'
import { classes, screen } from '../screen'
import './McpServerCard.css'

export default screen(function McpServerCard(props, emit) {


  return () => (
    <div
      class={classes("cap-card", { 'is-disabled': !props.server.enabled, 'is-dirty': props.dirty })}
      onClick={$event => { emit('open', props.server) }}
    >
      <div class="cap-card-head">
        <div class="cap-card-icon mcp">{props.server.name[0].toUpperCase()}</div>
        <div class="cap-card-title">
          <div class="cap-card-name">{props.server.name}</div>
          <div class="cap-card-status">
            {(props.server.running) ? <span class="ok">{"运行中"}</span> : (props.server.enabled) ? <span class="warn">{"待重启"}</span> : <span>{"已禁用"}</span>}
          </div>
        </div>
      </div>
      <div class="cap-card-body">
        <div class="cap-card-meta">
          {props.server.command}
          {" "}
          {(props.server.args || []).join(' ')}
        </div>
        <div class="cap-card-tags">
          {(props.server.running && (props.server.tools || []).length) ? <span class="chip tool">
            {" Tools "}
            {props.server.tools.length}
          </span> : null}
          {((props.server.env_keys || []).length) ? <span class="chip">
            {" Env "}
            {props.server.env_keys.length}
          </span> : null}
        </div>
      </div>
      <div class="cap-card-foot" onClick={$event => { $event.stopPropagation();  }}>
        <NSwitch size="small" value={props.server.enabled} onUpdateValue={(v) => emit('toggle', props.server, v)} />
        <span class="spacer" />
        <span class="cap-card-open" onClick={$event => { emit('open', props.server) }}>{"配置"}</span>
      </div>
    </div>
  )
}, { dirty: false })
