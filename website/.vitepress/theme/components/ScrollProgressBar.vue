<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const barRef = ref<HTMLDivElement | null>(null)
let rafId: number | null = null
let usingJsFallback = false

function updateProgress(): void {
  rafId = null
  const el = barRef.value
  if (!el) return
  const doc = document.documentElement
  const scrollable = doc.scrollHeight - window.innerHeight
  const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0
  el.style.transform = `scaleX(${ratio})`
}

function onScroll(): void {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(updateProgress)
}

onMounted(() => {
  const supportsCssTimeline =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('(animation-timeline: scroll()) and (animation-range: 0% 100%)')

  const noReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches

  if (!supportsCssTimeline && noReducedMotion) {
    usingJsFallback = true
    updateProgress()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll, { passive: true })
  }
})

onBeforeUnmount(() => {
  if (usingJsFallback) {
    window.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onScroll)
  }
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
})
</script>

<template>
  <div ref="barRef" class="pm-scroll-progress" aria-hidden="true"></div>
</template>

<style scoped>
.pm-scroll-progress {
  position: fixed;
  inset-block-start: 0;
  inset-inline: 0;
  height: 2px;
  z-index: 60;
  pointer-events: none;
  transform-origin: 0 50%;
  transform: scaleX(0);
  background: var(--nexa-grad-a);
  box-shadow: 0 0 12px rgba(28, 78, 255, 0.48);
}

@media (prefers-reduced-motion: reduce) {
  .pm-scroll-progress {
    display: none;
  }
}

@media (prefers-reduced-motion: no-preference) {
  @supports ((animation-timeline: scroll()) and (animation-range: 0% 100%)) {
    @keyframes pm-scroll-progress {
      from {
        transform: scaleX(0);
      }
      to {
        transform: scaleX(1);
      }
    }

    .pm-scroll-progress {
      animation: pm-scroll-progress auto linear;
      animation-timeline: scroll(root block);
    }
  }
}
</style>
