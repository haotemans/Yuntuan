<template>
  <n-tooltip trigger="manual" :show="show" :placement="placement === 'bottom' ? 'bottom' : 'right'" :show-arrow="false" :keep-alive-on-hover="false">
    <template #trigger>
      <span class="yt-icon-hint" :class="{'is-block':block}" @pointerenter="enter" @pointerleave="leave" @focusin="focus" @focusout="blur" @keydown.esc="close" @click="close">
        <slot :description-id="show ? descriptionId : undefined" />
      </span>
    </template>
    <span :id="descriptionId" role="tooltip">{{ label }}</span>
  </n-tooltip>
</template>

<script setup>
import {onBeforeUnmount,ref,useId,watch} from 'vue'
import {NTooltip} from 'naive-ui'
const props=defineProps({label:{type:String,required:true},disabled:Boolean,block:Boolean,placement:{type:String,default:'right'}})
const descriptionId=`icon-hint-${useId()}`,show=ref(false)
let hovered=false,focused=false,timer
function update(){
  clearTimeout(timer)
  if(props.disabled || (!hovered && !focused)){show.value=false;return}
  if(focused){show.value=true;return}
  if(!show.value)timer=setTimeout(()=>{show.value=true},160)
}
function enter(event){hovered=event.pointerType!=='touch';update()}
function leave(){hovered=false;update()}
function focus(event){focused=event.target instanceof Element && event.target.matches(':focus-visible');update()}
function blur(){focused=false;update()}
function close(){hovered=false;focused=false;clearTimeout(timer);show.value=false}
watch(()=>props.disabled,update)
onBeforeUnmount(()=>clearTimeout(timer))
</script>

<style scoped>
.yt-icon-hint{display:inline-flex;vertical-align:middle;min-width:0}.yt-icon-hint.is-block{display:block}
</style>
