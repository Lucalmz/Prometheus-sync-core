<script setup lang="ts">
import { usePrometheusTheme } from '../utils/theme'
import { usePrometheusLocale } from '../utils/locale'

const { activeTheme, themes, setTheme } = usePrometheusTheme()
const { isZh } = usePrometheusLocale()
</script>

<template>
  <aside class="prom-theme-bar" :aria-label="isZh ? '配色主题切换' : 'Color theme switcher'">
    <span class="prom-theme-label">{{ isZh ? '主题:' : 'theme:' }}</span>
    <div class="prom-theme-list" role="radiogroup" :aria-label="isZh ? '选择终端主题' : 'Select terminal theme'">
      <button
        v-for="theme in themes"
        :key="theme.id"
        type="button"
        role="radio"
        class="prom-theme-btn"
        :class="{ 'is-active': activeTheme === theme.id }"
        :aria-checked="activeTheme === theme.id"
        @click="setTheme(theme.id)"
      >
        <span
          class="prom-theme-swatch"
          aria-hidden="true"
          :style="{
            backgroundColor: theme.swatch,
            borderColor: theme.borderSwatch || theme.swatch
          }"
        ></span>
        <span class="prom-theme-name">{{ theme.label }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.prom-theme-bar {
  position: fixed;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 20px);
  padding: 4px 6px;
  border: 1px solid var(--line);
  background: var(--bar-bg);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.prom-theme-label {
  color: var(--muted);
  padding-inline: 6px 2px;
  white-space: nowrap;
}

.prom-theme-list {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}

.prom-theme-list::-webkit-scrollbar {
  display: none;
}

.prom-theme-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  padding: 4px 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  white-space: nowrap;
  text-transform: none;
  letter-spacing: 0.02em;
  transition: color 160ms ease, background-color 160ms ease, border-color 160ms ease;
}

.prom-theme-btn:hover {
  color: var(--fg);
  border-color: var(--line);
}

.prom-theme-btn.is-active {
  color: var(--fg);
  background: var(--bg-2);
  border-color: var(--line);
}

.prom-theme-swatch {
  width: 9px;
  height: 9px;
  border: 1px solid transparent;
  flex-shrink: 0;
}

@media (max-width: 640px) {
  .prom-theme-bar {
    bottom: 10px;
    padding: 3px 4px;
    gap: 4px;
  }

  .prom-theme-label {
    display: none;
  }

  .prom-theme-btn {
    padding: 4px 6px;
    gap: 4px;
    font-size: 10px;
  }

  .prom-theme-name {
    display: inline;
  }
}

@media (max-width: 440px) {
  .prom-theme-btn {
    padding: 5px 6px;
  }

  .prom-theme-btn:not(.is-active) .prom-theme-name {
    display: none;
  }
}
</style>
