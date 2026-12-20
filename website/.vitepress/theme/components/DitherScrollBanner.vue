<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { usePrometheusTheme } from '../utils/theme'

const props = withDefaults(
  defineProps<{
    text?: string
  }>(),
  { text: 'SYNC IT.' }
)

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((i) => (i + 0.5) / 16)

const wrapEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const { activeTheme } = usePrometheusTheme()

let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let currentProgress = 1

function parseCssColorToRgb(colorStr: string): [number, number, number] {
  const clean = colorStr.trim()
  if (clean.startsWith('#')) {
    const hex = clean.slice(1)
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16)
      ]
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ]
    }
  }
  const m = clean.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])]
  return [255, 181, 71]
}

function drawBanner(progress: number): void {
  const wrap = wrapEl.value
  const canvas = canvasEl.value
  if (!wrap || !canvas || typeof window === 'undefined') return

  const widthPx = wrap.getBoundingClientRect().width
  if (widthPx < 20) return

  const cell = 5
  const w = Math.max(80, Math.floor(widthPx / cell))
  const h = Math.max(24, Math.floor(w * 0.22))

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }

  const offscreen = document.createElement('canvas')
  offscreen.width = w
  offscreen.height = h
  const octx = offscreen.getContext('2d')
  if (!octx) return

  octx.clearRect(0, 0, w, h)
  const fontSize = Math.floor(h * 0.88)
  octx.font = `800 ${fontSize}px "Martian Mono", ui-monospace, monospace`
  octx.textAlign = 'center'
  octx.textBaseline = 'middle'
  octx.fillStyle = '#ffffff'
  octx.fillText(props.text, w / 2, h / 2 + 1)

  // Vertical density fade keeps Bayer halftone checkerboard crisp across the full letter height.
  octx.globalCompositeOperation = 'source-atop'
  const grad = octx.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, 'rgba(255,255,255,0.88)')
  grad.addColorStop(1, 'rgba(255,255,255,0.28)')
  octx.fillStyle = grad
  octx.fillRect(0, 0, w, h)

  const src = octx.getImageData(0, 0, w, h).data
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const out = ctx.createImageData(w, h)
  const dst = out.data

  const accent = window.getComputedStyle(document.documentElement).getPropertyValue('--accent') || '#ffb547'
  const rgb = parseCssColorToRgb(accent)
  const gate = Math.min(0.86, Math.max(0.22, progress * 0.92))

  for (let y = 0; y < h; y++) {
    const by = (y & 3) * 4
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4
      const alpha = src[idx + 3] / 255
      if (alpha < 0.05) continue
      const shade = (src[idx] / 255) * alpha * gate
      if (shade > BAYER_4X4[by + (x & 3)]) {
        dst[idx] = rgb[0]
        dst[idx + 1] = rgb[1]
        dst[idx + 2] = rgb[2]
        dst[idx + 3] = 255
      }
    }
  }
  ctx.putImageData(out, 0, 0)
}

function updateScrollProgress(): void {
  const wrap = wrapEl.value
  if (!wrap || typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    currentProgress = 1
    drawBanner(1)
    return
  }
  const rect = wrap.getBoundingClientRect()
  const vh = window.innerHeight || 800
  // Progress smoothly sweeps from 0 when entering bottom viewport to 1 when reaching center.
  const raw = (vh - rect.top) / (vh * 0.65)
  currentProgress = Math.min(1, Math.max(0.15, raw))
  drawBanner(currentProgress)
}

function onScroll(): void {
  if (rafId !== null) return
  rafId = window.requestAnimationFrame(() => {
    rafId = null
    updateScrollProgress()
  })
}

watch(activeTheme, () => {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() => drawBanner(currentProgress))
})

onMounted(() => {
  if (typeof window === 'undefined') return
  const fontsReady = document.fonts?.ready
  if (fontsReady) {
    fontsReady.then(() => updateScrollProgress())
  }
  updateScrollProgress()
  window.addEventListener('scroll', onScroll, { passive: true })

  if ('ResizeObserver' in window && wrapEl.value) {
    resizeObserver = new ResizeObserver(() => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        drawBanner(currentProgress)
      })
    })
    resizeObserver.observe(wrapEl.value)
  }
})

onUnmounted(() => {
  window.removeEventListener('scroll', onScroll)
  resizeObserver?.disconnect()
  if (rafId !== null) window.cancelAnimationFrame(rafId)
})
</script>

<template>
  <section ref="wrapEl" class="prom-dither-banner" :aria-label="props.text">
    <canvas ref="canvasEl" class="prom-banner-canvas" aria-hidden="true"></canvas>
    <span class="sr-only">{{ props.text }}</span>
  </section>
</template>

<style scoped>
.prom-dither-banner {
  max-width: var(--container-max);
  margin-inline: auto;
  padding: 72px 20px;
}

@media (min-width: 1024px) {
  .prom-dither-banner {
    padding-inline: 32px;
  }
}

.prom-banner-canvas {
  display: block;
  width: 100%;
  height: auto;
  image-rendering: pixelated;
  filter: drop-shadow(0 0 6px color-mix(in oklab, var(--accent) 42%, transparent));
}

html[data-theme="paper"] .prom-banner-canvas {
  filter: none;
}
</style>
