<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'

const props = withDefaults(
  defineProps<{
    paused?: boolean
  }>(),
  { paused: false }
)

const { isDark } = useData()
const canvasRef = ref<HTMLCanvasElement | null>(null)

let ctx: CanvasRenderingContext2D | null = null
let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let size = 0
let dpr = 1
let isVisible = true
let reducedMotion = false
let startTime = 0
let elapsedPaused = 0
let lastTimestamp = 0

function wheelColor(t: number, alpha: number): string {
  // Smooth wheel: cobalt (#1c4eff) -> violet (#ac24ff) -> magenta (#e058b8) -> amber (#fe881b) -> cobalt
  const u = ((t % 1) + 1) % 1
  const stops: [number, [number, number, number]][] = [
    [0.0, [28, 78, 255]],
    [0.28, [172, 36, 255]],
    [0.54, [236, 92, 176]],
    [0.78, [254, 140, 32]],
    [1.0, [28, 78, 255]]
  ]
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i]
    const [t1, c1] = stops[i + 1]
    if (u >= t0 && u <= t1) {
      const f = (u - t0) / (t1 - t0)
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f)
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f)
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f)
      return `rgba(${r}, ${g}, ${b}, ${alpha})`
    }
  }
  return `rgba(28, 78, 255, ${alpha})`
}

function drawOrb(t: number): void {
  if (!ctx || size <= 0) return

  const dark = isDark.value
  const cx = size * 0.5
  const cy = size * 0.5
  const R = size * 0.345
  const angle = t * 1.48 // ~4.2s per full revolution, matching NexaCore's freedom.mp4

  ctx.clearRect(0, 0, size, size)

  // 1. Soft multi-chromatic outer ambient halo rotating gently
  const haloSpecs: [number, string][] = [
    [angle * 0.65, dark ? 'rgba(28, 78, 255, 0.28)' : 'rgba(28, 78, 255, 0.16)'],
    [angle * 0.65 + (Math.PI * 2) / 3, dark ? 'rgba(200, 111, 255, 0.28)' : 'rgba(186, 108, 255, 0.19)'],
    [angle * 0.65 + (Math.PI * 4) / 3, dark ? 'rgba(254, 136, 27, 0.24)' : 'rgba(254, 152, 56, 0.17)']
  ]

  for (const [theta, color] of haloSpecs) {
    const hx = cx + Math.cos(theta) * (R * 0.24)
    const hy = cy + Math.sin(theta) * (R * 0.24)
    const grad = ctx.createRadialGradient(hx, hy, R * 0.1, hx, hy, R * 1.25)
    grad.addColorStop(0, color)
    grad.addColorStop(0.55, color.replace(/[\d.]+\)$/, '0.06)'))
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2)
    ctx.fill()
  }

  // 2. Crisp translucent orb interior base
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.fillStyle = dark ? 'rgba(14, 9, 32, 0.72)' : 'rgba(255, 255, 255, 0.68)'
  ctx.fill()
  ctx.clip()

  // 3. Overlapping toroidal spirograph wireframe lattice (40 rotated circles)
  const loopCount = 40
  const ringOffset = R * 0.34
  const circleR = R * 0.64
  ctx.lineWidth = Math.max(0.75, size * 0.0024)

  for (let i = 0; i < loopCount; i++) {
    const frac = i / loopCount
    const theta = angle + frac * Math.PI * 2
    const lx = cx + Math.cos(theta) * ringOffset
    const ly = cy + Math.sin(theta) * ringOffset

    ctx.strokeStyle = wheelColor(frac + angle / (Math.PI * 2), dark ? 0.27 : 0.22)
    ctx.beginPath()
    ctx.arc(lx, ly, circleR, 0, Math.PI * 2)
    ctx.stroke()
  }

  // 4. Orbiting glowing energy nodes inside the lattice
  const nodes = [
    { baseAngle: 0.4, dist: 0.66, color: '172, 36, 255' },
    { baseAngle: 1.5, dist: 0.74, color: '28, 78, 255' },
    { baseAngle: 2.3, dist: 0.58, color: '200, 111, 255' },
    { baseAngle: 3.1, dist: 0.78, color: '254, 136, 27' },
    { baseAngle: 4.1, dist: 0.64, color: '124, 92, 255' },
    { baseAngle: 5.0, dist: 0.72, color: '236, 92, 176' },
    { baseAngle: 5.7, dist: 0.6, color: '28, 78, 255' }
  ]

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const nAngle = angle + node.baseAngle
    const nx = cx + Math.cos(nAngle) * (R * node.dist)
    const ny = cy + Math.sin(nAngle) * (R * node.dist)
    const pulse = 0.65 + 0.35 * Math.sin(t * 2.6 + i * 1.4)
    const glowR = R * 0.14 * pulse

    const nodeGlow = ctx.createRadialGradient(nx, ny, 0, nx, ny, glowR)
    nodeGlow.addColorStop(0, `rgba(255, 255, 255, ${(0.85 * pulse).toFixed(2)})`)
    nodeGlow.addColorStop(0.28, `rgba(${node.color}, ${(0.55 * pulse).toFixed(2)})`)
    nodeGlow.addColorStop(1, `rgba(${node.color}, 0)`)
    ctx.fillStyle = nodeGlow
    ctx.beginPath()
    ctx.arc(nx, ny, glowR, 0, Math.PI * 2)
    ctx.fill()
  }

  // 5. Luminous central core eye
  const eyeGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.36)
  if (dark) {
    eyeGrad.addColorStop(0, 'rgba(245, 243, 255, 0.92)')
    eyeGrad.addColorStop(0.45, 'rgba(189, 174, 231, 0.32)')
    eyeGrad.addColorStop(1, 'rgba(14, 9, 32, 0)')
  } else {
    eyeGrad.addColorStop(0, 'rgba(255, 255, 255, 1)')
    eyeGrad.addColorStop(0.48, 'rgba(255, 255, 255, 0.78)')
    eyeGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
  }
  ctx.fillStyle = eyeGrad
  ctx.beginPath()
  ctx.arc(cx, cy, R * 0.36, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()

  // 6. Crisp rotating iridescent perimeter ring
  const strokeWidth = Math.max(2.4, size * 0.0085)
  if (typeof ctx.createConicGradient === 'function') {
    const ringGrad = ctx.createConicGradient(angle, cx, cy)
    ringGrad.addColorStop(0.0, '#1c4eff')
    ringGrad.addColorStop(0.25, '#ac24ff')
    ringGrad.addColorStop(0.5, '#e85cb8')
    ringGrad.addColorStop(0.7, '#ffd600')
    ringGrad.addColorStop(0.84, '#fe881b')
    ringGrad.addColorStop(1.0, '#1c4eff')

    ctx.save()
    ctx.strokeStyle = ringGrad
    ctx.lineWidth = strokeWidth
    ctx.shadowColor = dark ? 'rgba(200, 111, 255, 0.55)' : 'rgba(172, 36, 255, 0.32)'
    ctx.shadowBlur = 14
    ctx.beginPath()
    ctx.arc(cx, cy, R, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  } else {
    // Segmented arc fallback if createConicGradient is unavailable
    const segs = 36
    ctx.lineWidth = strokeWidth
    for (let i = 0; i < segs; i++) {
      const a0 = angle + (i / segs) * Math.PI * 2
      const a1 = angle + ((i + 1.1) / segs) * Math.PI * 2
      ctx.strokeStyle = wheelColor(i / segs, 0.95)
      ctx.beginPath()
      ctx.arc(cx, cy, R, a0, a1)
      ctx.stroke()
    }
  }
}

function renderTick(now: number): void {
  if (!startTime) startTime = now
  lastTimestamp = now
  const t = (now - startTime - elapsedPaused) / 1000
  drawOrb(t)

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
  if (!ctx || size <= 0) return
  if (reducedMotion || props.paused || !isVisible) {
    stopLoop()
    drawOrb(lastTimestamp && startTime ? (lastTimestamp - startTime - elapsedPaused) / 1000 : 0.4)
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
  const nextSize = Math.min(rect.width, rect.height)
  if (nextSize <= 0) return

  dpr = Math.min(window.devicePixelRatio || 1, 2)
  size = nextSize
  canvas.width = Math.round(size * dpr)
  canvas.height = Math.round(size * dpr)
  ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  drawOrb(lastTimestamp && startTime ? (lastTimestamp - startTime - elapsedPaused) / 1000 : 0.4)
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

watch(isDark, () => {
  drawOrb(lastTimestamp && startTime ? (lastTimestamp - startTime - elapsedPaused) / 1000 : 0.4)
})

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
      { threshold: 0.05 }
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
  <canvas ref="canvasRef" class="nexa-orb-canvas" aria-hidden="true"></canvas>
</template>

<style scoped>
.nexa-orb-canvas {
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}
</style>
