<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    text: string
    duration?: number
    delay?: number
  }>(),
  {
    duration: 720,
    delay: 0
  }
)

const GLYPHS = '!<>-_\\/[]{}=+*^?#%&$@01'

// Render the real text at rest (SSR + initial HTML) so headings are always readable
// and indexed even before IntersectionObserver or JavaScript kicks in.
const display = ref(props.text)
const rootEl = ref<HTMLElement | null>(null)

let observer: IntersectionObserver | null = null
let rafId: number | null = null
let startTimer: ReturnType<typeof setTimeout> | null = null
let hasMounted = false

function cancelPending(): void {
  if (startTimer) {
    clearTimeout(startTimer)
    startTimer = null
  }
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
}

function runScramble(target: string, durationMs = props.duration): void {
  cancelPending()
  const total = target.length
  const start = performance.now()

  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / durationMs)
    const revealed = Math.floor(t * total)
    let out = ''
    for (let i = 0; i < total; i++) {
      const ch = target[i]
      if (ch === ' ') {
        out += ' '
      } else if (i < revealed) {
        out += ch
      } else if (i < revealed + 6) {
        const idx = Math.floor((now * 0.04 + i * 7.3) % GLYPHS.length)
        out += GLYPHS[idx]
      } else {
        out += ch
      }
    }
    display.value = out

    if (t < 1) {
      rafId = window.requestAnimationFrame(tick)
    } else {
      display.value = target
      rafId = null
    }
  }

  rafId = window.requestAnimationFrame(tick)
}

watch(
  () => props.text,
  (next) => {
    if (!hasMounted || typeof window === 'undefined') {
      display.value = next
      return
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cancelPending()
      display.value = next
      return
    }
    // Snappier decode when switching language so UI feedback feels immediate.
    runScramble(next, 360)
  }
)

onMounted(() => {
  hasMounted = true
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    display.value = props.text
    return
  }

  const trigger = () => {
    if (props.delay > 0) {
      startTimer = setTimeout(() => runScramble(props.text), props.delay)
    } else {
      runScramble(props.text)
    }
  }

  if (!('IntersectionObserver' in window) || !rootEl.value) {
    trigger()
    return
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect()
        observer = null
        trigger()
      }
    },
    { rootMargin: '-40px' }
  )
  observer.observe(rootEl.value)
})

onUnmounted(() => {
  observer?.disconnect()
  cancelPending()
})
</script>

<template>
  <span ref="rootEl" class="prom-scramble">{{ display }}</span>
</template>

<style scoped>
.prom-scramble {
  display: inline;
}
</style>
