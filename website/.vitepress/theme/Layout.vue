<script setup lang="ts">
import { computed, onMounted, onUnmounted, watchEffect } from 'vue'
import { useData } from 'vitepress'
import ThemeSwitcherBar from './components/ThemeSwitcherBar.vue'
import { usePrometheusTheme } from './utils/theme'

const { frontmatter } = useData()
const { initTheme, bindCrossTabSync } = usePrometheusTheme()

const isDocs = computed(() => frontmatter.value.view === 'docs')

let unbindSync: (() => void) | null = null

watchEffect(() => {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('is-docs', isDocs.value)
  document.documentElement.classList.toggle('is-home', !isDocs.value)
})

onMounted(() => {
  initTheme()
  unbindSync = bindCrossTabSync()
  document.documentElement.classList.toggle('is-docs', isDocs.value)
  document.documentElement.classList.toggle('is-home', !isDocs.value)
})

onUnmounted(() => {
  if (unbindSync) {
    unbindSync()
    unbindSync = null
  }
})
</script>

<template>
  <div class="prom-app-root" :class="{ 'prom-is-docs': isDocs }">
    <Content />
    <ThemeSwitcherBar />
  </div>
</template>
