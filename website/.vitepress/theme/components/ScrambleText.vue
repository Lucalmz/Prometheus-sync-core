<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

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
let started = false

function runScramble(): void {
  if (started) return
  started = true

  const target = props.text
  const total = target.length
  const start = performance.now()

  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / props.duration)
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

onMounted(() => {
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    display.value = props.text
    return
  }

  const trigger = () => {
    if (props.delay > 0) {
      startTimer = setTimeout(runScramble, props.delay)
    } else {
      runScramble()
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
  if (startTimer) clearTimeout(startTimer)
  if (rafId !== null) window.cancelAnimationFrame(rafId)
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
