<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    paused?: boolean
  }>(),
  { paused: false }
)

const canvasRef = ref<HTMLCanvasElement | null>(null)

let ctx: CanvasRenderingContext2D | null = null
let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let width = 0
let height = 0
let dpr = 1
let isVisible = true
let reducedMotion = false
let startTime = 0
let elapsedPaused = 0
let lastTimestamp = 0

function spectrumColor(u: number): [number, number, number] {
  // Interpolate smoothly: cobalt (#1c4eff) -> violet (#b038ff) -> rose (#e056b0) -> amber (#fe881b)
  const clamped = Math.max(0, Math.min(1, u))
  const stops: [number, [number, number, number]][] = [
    [0.0, [28, 78, 255]],
    [0.38, [172, 36, 255]],
    [0.68, [224, 88, 176]],
    [1.0, [254, 136, 27]]
  ]

  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i]
    const [t1, c1] = stops[i + 1]
    if (clamped >= t0 && clamped <= t1) {
      const f = (clamped - t0) / (t1 - t0)
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f)
      ]
    }
  }
  return [254, 136, 27]
}

function drawFrame(t: number): void {
  if (!ctx || width <= 0 || height <= 0) return

  const w = width
  const h = height
  const horizonY = h * 0.565

  // 1. Deep obsidian base
  ctx.fillStyle = '#05020d'
  ctx.fillRect(0, 0, w, h)

  // 2. Upper-sky atmospheric horizon glow + sweeping diagonal light shafts
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, horizonY)
  ctx.clip()

  const skyDrift = 0.04 * Math.sin(t * 0.42)
  const leftGlow = ctx.createRadialGradient(w * (0.2 + skyDrift), horizonY * 0.95, 0, w * (0.2 + skyDrift), horizonY * 0.95, w * 0.42)
  leftGlow.addColorStop(0, 'rgba(28, 78, 255, 0.36)')
  leftGlow.addColorStop(0.55, 'rgba(110, 48, 240, 0.12)')
  leftGlow.addColorStop(1, 'rgba(5, 2, 13, 0)')
  ctx.fillStyle = leftGlow
  ctx.fillRect(0, 0, w, horizonY)

  const midGlow = ctx.createRadialGradient(w * (0.5 - skyDrift * 0.7), horizonY * 0.98, 0, w * (0.5 - skyDrift * 0.7), horizonY * 0.98, w * 0.34)
  midGlow.addColorStop(0, 'rgba(172, 36, 255, 0.30)')
  midGlow.addColorStop(0.6, 'rgba(172, 36, 255, 0.08)')
  midGlow.addColorStop(1, 'rgba(5, 2, 13, 0)')
  ctx.fillStyle = midGlow
  ctx.fillRect(0, 0, w, horizonY)

  const rightGlow = ctx.createRadialGradient(w * (0.82 + skyDrift * 0.8), horizonY * 0.95, 0, w * (0.82 + skyDrift * 0.8), horizonY * 0.95, w * 0.4)
  rightGlow.addColorStop(0, 'rgba(254, 136, 27, 0.34)')
  rightGlow.addColorStop(0.55, 'rgba(220, 88, 120, 0.1)')
  rightGlow.addColorStop(1, 'rgba(5, 2, 13, 0)')
  ctx.fillStyle = rightGlow
  ctx.fillRect(0, 0, w, horizonY)

  // Sweeping upper light shafts above the horizon
  const shaftCount = 5
  for (let i = 0; i < shaftCount; i++) {
    const frac = (i + 0.5) / shaftCount
    const sway = Math.sin(t * 0.48 + i * 1.35) * 0.06
    const xBase = w * (frac + sway)
    const xTop = xBase + (frac - 0.5) * w * 0.85 + Math.sin(t * 0.36 + i) * w * 0.08
    const halfW = w * 0.14
    const [r, g, b] = spectrumColor(frac)
    const alpha = 0.065 + 0.03 * Math.sin(t * 0.75 + i * 1.1)

    const shaftGrad = ctx.createLinearGradient(xBase, horizonY, xTop, 0)
    shaftGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha})`)
    shaftGrad.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, ${alpha * 0.25})`)
    shaftGrad.addColorStop(1, 'rgba(5, 2, 13, 0)')

    ctx.fillStyle = shaftGrad
    ctx.beginPath()
    ctx.moveTo(xBase - halfW * 0.55, horizonY)
    ctx.lineTo(xBase + halfW * 0.55, horizonY)
    ctx.lineTo(xTop + halfW * 1.1, 0)
    ctx.lineTo(xTop - halfW * 1.1, 0)
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()

  // 3. Lower-half perspective pleated geometric light-ray planes
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, horizonY, w, h - horizonY)
  ctx.clip()

  const vpX = w * (0.5 + 0.055 * Math.sin(t * 0.55))
  const vpY = horizonY - h * 0.13
  const reach = Math.hypot(w, h) * 1.25
  const bladeCount = 18
  const spread = Math.PI * 0.86
  const startAngle = Math.PI * 0.5 - spread * 0.5
  const sweepShift = 0.045 * Math.sin(t * 0.52)

  for (let i = 0; i < bladeCount; i++) {
    const u0 = i / bladeCount
    const u1 = (i + 1) / bladeCount
    const a0 = startAngle + (u0 + sweepShift * Math.sin(u0 * Math.PI)) * spread
    const a1 = startAngle + (u1 + sweepShift * Math.sin(u1 * Math.PI)) * spread

    const x0 = vpX + Math.cos(a0) * reach
    const y0 = vpY + Math.sin(a0) * reach
    const x1 = vpX + Math.cos(a1) * reach
    const y1 = vpY + Math.sin(a1) * reach

    const midA = (a0 + a1) * 0.5
    const midX = vpX + Math.cos(midA) * (h * 0.36)
    const midY = vpY + Math.sin(midA) * (h * 0.36)
    const perpX = Math.cos(midA + Math.PI * 0.5) * (w * 0.07)
    const perpY = Math.sin(midA + Math.PI * 0.5) * (w * 0.07)

    const spectrumPos = 1 - (u0 + u1) * 0.5
    const [r, g, b] = spectrumColor(spectrumPos)
    const shimmer = 0.62 + 0.28 * Math.sin(t * 1.15 - i * 0.65)
    const isLeftSide = spectrumPos < 0.5

    // Directional gradient across the blade creates crisp 3D pleated facets
    const facetGrad = ctx.createLinearGradient(
      midX - perpX,
      midY - perpY,
      midX + perpX,
      midY + perpY
    )
    if (isLeftSide) {
      facetGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.62 * shimmer).toFixed(3)})`)
      facetGrad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${(0.22 * shimmer).toFixed(3)})`)
      facetGrad.addColorStop(1, 'rgba(5, 2, 13, 0.94)')
    } else {
      facetGrad.addColorStop(0, 'rgba(5, 2, 13, 0.94)')
      facetGrad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, ${(0.22 * shimmer).toFixed(3)})`)
      facetGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${(0.62 * shimmer).toFixed(3)})`)
    }

    ctx.fillStyle = facetGrad
    ctx.beginPath()
    ctx.moveTo(vpX, vpY)
    ctx.lineTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.closePath()
    ctx.fill()
  }

  // Horizon floor radial darkening toward edges and bottom
  const lowerVignette = ctx.createLinearGradient(0, horizonY, 0, h)
  lowerVignette.addColorStop(0, 'rgba(5, 2, 13, 0.16)')
  lowerVignette.addColorStop(0.42, 'rgba(5, 2, 13, 0.0)')
  lowerVignette.addColorStop(0.82, 'rgba(5, 2, 13, 0.72)')
  lowerVignette.addColorStop(1, '#05020d')
  ctx.fillStyle = lowerVignette
  ctx.fillRect(0, horizonY, w, h - horizonY)

  ctx.restore()

  // 4. Subtle horizon seam glow & top/side reading vignette for crisp white H1 contrast
  const horizonSeam = ctx.createLinearGradient(0, horizonY - 2, 0, horizonY + 12)
  horizonSeam.addColorStop(0, 'rgba(5, 2, 13, 0.3)')
  horizonSeam.addColorStop(0.25, 'rgba(180, 140, 255, 0.12)')
  horizonSeam.addColorStop(1, 'rgba(5, 2, 13, 0)')
  ctx.fillStyle = horizonSeam
  ctx.fillRect(0, horizonY - 2, w, 14)

  const centerReadability = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.06, w * 0.5, h * 0.44, w * 0.45)
  centerReadability.addColorStop(0, 'rgba(5, 2, 13, 0.52)')
  centerReadability.addColorStop(1, 'rgba(5, 2, 13, 0)')
  ctx.fillStyle = centerReadability
  ctx.fillRect(0, 0, w, h)
}

function renderTick(now: number): void {
  if (!startTime) startTime = now
  lastTimestamp = now
  const t = (now - startTime - elapsedPaused) / 1000
  drawFrame(t)

  if (!reducedMotion && !props.paused && isVisible) {
    rafId = window.requestAnimationFrame(renderTick)
  } else {
    rafId = null
  }
}

function stopLoop(): void {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
}

function startOrDraw(): void {
  if (!ctx || width <= 0 || height <= 0) return
  if (reducedMotion || props.paused || !isVisible) {
    stopLoop()
    drawFrame(lastTimestamp && startTime ? (lastTimestamp - startTime - elapsedPaused) / 1000 : 1.2)
    return
  }
  if (rafId === null) {
    if (lastTimestamp) {
      elapsedPaused += performance.now() - lastTimestamp
    }
    rafId = window.requestAnimationFrame(renderTick)
  }
}

function updateSize(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  dpr = Math.min(window.devicePixelRatio || 1, 2)
  width = rect.width
  height = rect.height
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  drawFrame(lastTimestamp && startTime ? (lastTimestamp - startTime - elapsedPaused) / 1000 : 1.2)
}

watch(
  () => props.paused,
  (isPaused) => {
    if (!isPaused) {
      startOrDraw()
    } else {
      stopLoop()
      lastTimestamp = performance.now()
    }
  }
)

onMounted(() => {
  if (typeof window === 'undefined') return
  reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  updateSize()

  if (canvasRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      updateSize()
    })
    resizeObserver.observe(canvasRef.value)
  }

  if (canvasRef.value && typeof IntersectionObserver !== 'undefined') {
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true
        startOrDraw()
      },
      { threshold: 0.02 }
    )
    intersectionObserver.observe(canvasRef.value)
  }

  startOrDraw()
})

onBeforeUnmount(() => {
  stopLoop()
  resizeObserver?.disconnect()
  intersectionObserver?.disconnect()
})
</script>

<template>
  <canvas ref="canvasRef" class="nexa-hero-canvas" aria-hidden="true"></canvas>
</template>

<style scoped>
.nexa-hero-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}
</style>
