<script setup lang="ts">
import { computed, onMounted, onUnmounted, watchEffect } from 'vue'
import { useData } from 'vitepress'
import ThemeSwitcherBar from './components/ThemeSwitcherBar.vue'
import { usePrometheusTheme } from './utils/theme'
import { usePrometheusLocale } from './utils/locale'

const { frontmatter } = useData()
const { initTheme, bindCrossTabSync } = usePrometheusTheme()
const { initLocale, bindCrossTabLocaleSync } = usePrometheusLocale()

const isDocs = computed(() => frontmatter.value.view === 'docs')

let unbindSync: (() => void) | null = null
let unbindLocaleSync: (() => void) | null = null

watchEffect(() => {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('is-docs', isDocs.value)
  document.documentElement.classList.toggle('is-home', !isDocs.value)
})

onMounted(() => {
  initTheme()
  initLocale()
  unbindSync = bindCrossTabSync()
  unbindLocaleSync = bindCrossTabLocaleSync()
  document.documentElement.classList.toggle('is-docs', isDocs.value)
  document.documentElement.classList.toggle('is-home', !isDocs.value)
})

onUnmounted(() => {
  if (unbindSync) {
    unbindSync()
    unbindSync = null
  }
  if (unbindLocaleSync) {
    unbindLocaleSync()
    unbindLocaleSync = null
  }
})
</script>

<template>
  <div class="prom-app-root" :class="{ 'prom-is-docs': isDocs }">
    <Content />
    <ThemeSwitcherBar />
  </div>
</template>
