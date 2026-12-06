<template>
  <nav class="yt-rail" :class="[`is-${variant}`, { 'is-collapsed': collapsed }]" aria-label="主导航">
    <div v-if="variant === 'rail'" class="yt-rail-top">
      <IconHint label="返回聊天" :disabled="!collapsed">
      <button type="button" class="yt-brand" aria-label="返回聊天" @click="$emit('home')">
        <img :src="mascot" class="yt-brand-logo" alt="云团" />
        <span class="yt-brand-name">云团</span>
      </button>
      </IconHint>
    </div>

    <div class="yt-rail-scroll">
      <section v-for="group in groups" :key="group.label" class="yt-rail-group" :aria-label="group.label">
        <h2 class="yt-rail-group-title">{{ group.label }}</h2>
        <ul class="yt-rail-list">
        <li v-for="item in group.items" :key="item.key">
        <IconHint :label="item.label" :disabled="variant === 'drawer' || !collapsed" block v-slot="{descriptionId}">
        <router-link
          :to="{ name: item.key }"
          class="yt-rail-item"
          :class="{ active: active === item.key }"
          :aria-label="item.label"
          :aria-describedby="descriptionId"
          :aria-current="active === item.key ? 'page' : undefined"
          @click="$emit('navigate')"
        >
          <yt-icon :name="item.icon" :size="18" />
          <span class="yt-rail-label">{{ item.label }}</span>
        </router-link>
        </IconHint>
        </li>
        </ul>
      </section>
    </div>
  </nav>
</template>

<script setup>
import YtIcon from './YtIcon.vue'
import IconHint from './IconHint.vue'
import mascot from '../assets/mascot.png'

defineProps({
  // groups: { label: string, items: { key: string, label: string, icon: string }[] }[]
  groups: { type: Array, required: true },
  active: { type: String, default: '' },
  collapsed: { type: Boolean, default: false },
  /** 'rail'：桌面可折叠导航；'drawer'：窄屏抽屉内的完整列表 */
  variant: { type: String, default: 'rail' },
})

defineEmits(['home', 'navigate'])
</script>

<style scoped>
.yt-rail {
  width: 208px;
  flex: none;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--yt-sidebar-bg);
  border-right: 1px solid var(--yt-card-border);
}

.yt-rail.is-collapsed {
  width: 56px;
}

.yt-rail-top {
  flex: none;
  padding: 16px 16px 12px;
  display: flex;
  justify-content: flex-start;
}

.yt-rail .yt-brand {
  flex-direction: row;
  gap: 10px;
  cursor: pointer;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
}

.yt-rail .yt-brand-name {
  font-size: 16px;
}

.yt-rail.is-collapsed .yt-brand-name {
  display: none;
}

.yt-rail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 2px 8px 16px;
  scrollbar-width: thin;
  scrollbar-color: var(--yt-ink-3) transparent;
}
@supports not (scrollbar-color: auto) {
  .yt-rail-scroll { scrollbar-width: auto; }
}

.yt-rail-group + .yt-rail-group {
  margin-top: 14px;
}

.yt-rail-group-title {
  margin: 0;
  padding: 8px 12px 6px;
  text-align: left;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--yt-ink-3);
}
.yt-rail-list { list-style:none; margin:0; padding:0; display:grid; gap:2px; }

.yt-rail-item {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 9px 12px;
  border-radius: 8px;
  color: var(--yt-ink-2);
  text-decoration: none;
  font-size: 13px;
  line-height: 20px;
  transition: background 0.14s ease, color 0.14s ease;
}

.yt-rail-item:hover {
  background: var(--yt-hover-bg);
  color: var(--yt-ink-1);
}

.yt-rail-item:focus-visible,.yt-rail .yt-brand:focus-visible {
  outline:2px solid var(--yt-primary);
  outline-offset:2px;
}

.yt-rail-item.active {
  background: var(--yt-active-bg);
  color: var(--yt-ink-1);
  font-weight: 600;
}
.yt-rail-item[aria-current="page"]::before { content:'';position:absolute;inset-inline-start:0;inset-block:11px;border-inline-start:2px solid currentColor; }

.yt-rail-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.yt-rail-item :deep(svg) { flex: none; }
.yt-rail.is-collapsed .yt-rail-top { padding: 16px 8px 12px; justify-content: center; }
.yt-rail.is-collapsed .yt-rail-item { justify-content: center; padding: 10px 0; }
.yt-rail.is-collapsed .yt-rail-scroll { padding-inline: 6px; }

.yt-rail.is-collapsed .yt-rail-group-title {
  height: 10px;
  padding: 0;
  overflow: hidden;
  color: transparent;
}

.yt-rail.is-collapsed .yt-rail-label {
  display: none;
}

/* 抽屉内展开为常规列表行 */
.yt-rail.is-drawer {
  width: 100%;
  height: auto;
  border-right: none;
  background: transparent;
}

.yt-rail.is-drawer .yt-rail-scroll {
  padding: 0 0 8px;
  overflow: visible;
}

.yt-rail.is-drawer .yt-rail-group-title {
  padding: 10px 12px 4px;
  text-align: left;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.yt-rail.is-drawer .yt-rail-item {
  flex-direction: row;
  gap: 10px;
  padding: 9px 12px;
  font-size: 13.5px;
}
</style>
