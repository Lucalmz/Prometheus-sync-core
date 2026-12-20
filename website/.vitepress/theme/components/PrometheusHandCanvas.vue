<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { usePrometheusTheme } from '../utils/theme'
import { usePrometheusLocale } from '../utils/locale'

type RenderMode = 'ascii' | 'dither'
type HandPose = 'cradle' | 'reach' | 'cup'

interface AsciiSegment {
  text: string
  flame: boolean
}

type Vec3 = [number, number, number]

interface FingerPose {
  mcp: Vec3
  pip: Vec3
  dip: Vec3
  tip: Vec3
  radii: [number, number, number, number]
}

interface HandPoseTarget {
  baseYaw: number
  basePitch: number
  baseRoll: number
  handOffset: Vec3
  flameBase: Vec3
  flameScale: number
  thumb: FingerPose
  index: FingerPose
  middle: FingerPose
  ring: FingerPose
  pinky: FingerPose
}

const ASCII_RAMP = ' .,:;-=+*x#%@'
const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((i) => (i + 0.5) / 16)

// Horizontal side-profile (slight 3/4) cupped hand poses extending from the right.
// Slight z-axis fanning keeps each upturned digit individually readable on both
// ASCII and 1-bit Bayer dither grids while preserving the iconic bowl-and-crest silhouette.
const HAND_POSES: Record<HandPose, HandPoseTarget> = {
  cradle: {
    baseYaw: 0.24,
    basePitch: -0.14,
    baseRoll: 0.02,
    handOffset: [-0.08, 0.08, 0.0],
    flameBase: [-0.31, 0.02, -0.02],
    flameScale: 1.08,
    thumb: {
      mcp: [0.62, -0.40, -0.16],
      pip: [0.44, -0.22, -0.24],
      dip: [0.30, -0.01, -0.25],
      tip: [0.20, 0.20, -0.22],
      radii: [0.13, 0.105, 0.088, 0.072]
    },
    index: {
      mcp: [0.06, -0.49, -0.17],
      pip: [-0.34, -0.51, -0.18],
      dip: [-0.70, -0.37, -0.17],
      tip: [-0.96, -0.14, -0.14],
      radii: [0.098, 0.086, 0.074, 0.062]
    },
    middle: {
      mcp: [0.02, -0.51, -0.02],
      pip: [-0.42, -0.54, -0.02],
      dip: [-0.82, -0.40, -0.01],
      tip: [-1.12, -0.12, 0.0],
      radii: [0.102, 0.09, 0.077, 0.064]
    },
    ring: {
      mcp: [0.06, -0.48, 0.13],
      pip: [-0.34, -0.49, 0.14],
      dip: [-0.70, -0.34, 0.14],
      tip: [-0.97, -0.08, 0.14],
      radii: [0.094, 0.082, 0.071, 0.06]
    },
    pinky: {
      mcp: [0.14, -0.43, 0.25],
      pip: [-0.20, -0.42, 0.27],
      dip: [-0.50, -0.28, 0.28],
      tip: [-0.73, -0.04, 0.27],
      radii: [0.082, 0.072, 0.062, 0.052]
    }
  },
  reach: {
    baseYaw: 0.14,
    basePitch: -0.08,
    baseRoll: 0.0,
    handOffset: [-0.04, 0.08, 0.0],
    flameBase: [-0.46, 0.04, -0.02],
    flameScale: 1.02,
    thumb: {
      mcp: [0.62, -0.42, -0.16],
      pip: [0.42, -0.28, -0.23],
      dip: [0.24, -0.12, -0.24],
      tip: [0.08, 0.06, -0.22],
      radii: [0.128, 0.104, 0.086, 0.07]
    },
    index: {
      mcp: [0.06, -0.49, -0.17],
      pip: [-0.38, -0.52, -0.18],
      dip: [-0.78, -0.46, -0.17],
      tip: [-1.10, -0.34, -0.14],
      radii: [0.096, 0.084, 0.072, 0.06]
    },
    middle: {
      mcp: [0.02, -0.51, -0.02],
      pip: [-0.44, -0.55, -0.02],
      dip: [-0.88, -0.49, -0.01],
      tip: [-1.20, -0.35, 0.0],
      radii: [0.1, 0.088, 0.075, 0.062]
    },
    ring: {
      mcp: [0.06, -0.48, 0.13],
      pip: [-0.36, -0.51, 0.14],
      dip: [-0.76, -0.43, 0.14],
      tip: [-1.06, -0.29, 0.14],
      radii: [0.092, 0.08, 0.069, 0.058]
    },
    pinky: {
      mcp: [0.14, -0.43, 0.25],
      pip: [-0.22, -0.44, 0.27],
      dip: [-0.56, -0.36, 0.28],
      tip: [-0.82, -0.22, 0.27],
      radii: [0.08, 0.07, 0.06, 0.05]
    }
  },
  cup: {
    baseYaw: 0.34,
    basePitch: -0.22,
    baseRoll: 0.04,
    handOffset: [-0.08, 0.06, 0.0],
    flameBase: [-0.24, -0.02, -0.02],
    flameScale: 1.14,
    thumb: {
      mcp: [0.60, -0.38, -0.16],
      pip: [0.46, -0.18, -0.24],
      dip: [0.36, 0.06, -0.26],
      tip: [0.28, 0.28, -0.23],
      radii: [0.13, 0.106, 0.088, 0.072]
    },
    index: {
      mcp: [0.06, -0.48, -0.17],
      pip: [-0.32, -0.44, -0.19],
      dip: [-0.58, -0.18, -0.18],
      tip: [-0.68, 0.14, -0.14],
      radii: [0.098, 0.086, 0.074, 0.062]
    },
    middle: {
      mcp: [0.02, -0.50, -0.02],
      pip: [-0.38, -0.47, -0.02],
      dip: [-0.66, -0.19, -0.01],
      tip: [-0.78, 0.16, 0.0],
      radii: [0.102, 0.09, 0.077, 0.064]
    },
    ring: {
      mcp: [0.06, -0.47, 0.13],
      pip: [-0.30, -0.42, 0.14],
      dip: [-0.56, -0.15, 0.14],
      tip: [-0.66, 0.18, 0.14],
      radii: [0.094, 0.082, 0.071, 0.06]
    },
    pinky: {
      mcp: [0.14, -0.42, 0.25],
      pip: [-0.16, -0.35, 0.27],
      dip: [-0.38, -0.10, 0.28],
      tip: [-0.46, 0.20, 0.26],
      radii: [0.082, 0.072, 0.062, 0.052]
    }
  }
}

const renderMode = ref<RenderMode>('ascii')
const activePose = ref<HandPose>('cradle')
const motionPaused = ref(false)
const asciiRows = ref<AsciiSegment[][]>([])

const viewportEl = ref<HTMLElement | null>(null)
const ditherCanvas = ref<HTMLCanvasElement | null>(null)
const { activeTheme } = usePrometheusTheme()
const { isZh } = usePrometheusLocale()

const poseLabels: Record<HandPose, { en: string; zh: string }> = {
  cradle: { en: 'cradle', zh: '托火' },
  reach: { en: 'reach', zh: '递火' },
  cup: { en: 'cup', zh: '护火' }
}

let handRgb: [number, number, number] = [255, 181, 71]
let flameRgb: [number, number, number] = [255, 230, 168]
let charAspect = 1.98
let rafId: number | null = null
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let isVisible = true
let lastFrameTs = 0
let simTime = 0
let flareEnergy = 0
let pointerTargetX = 0
let pointerTargetY = 0
let pointerX = 0
let pointerY = 0
let lastPointerClientX = 0
let lastPointerClientY = 0
let hasPointerOrigin = false
let windX = 0
let windY = 0
let windTargetX = 0
let windTargetY = 0
let hoverTarget = 0
let hoverProx = 0

function clonePose(src: HandPoseTarget): HandPoseTarget {
  const cloneFinger = (f: FingerPose): FingerPose => ({
    mcp: [...f.mcp] as Vec3,
    pip: [...f.pip] as Vec3,
    dip: [...f.dip] as Vec3,
    tip: [...f.tip] as Vec3,
    radii: [...f.radii] as [number, number, number, number]
  })
  return {
    baseYaw: src.baseYaw,
    basePitch: src.basePitch,
    baseRoll: src.baseRoll,
    handOffset: [...src.handOffset] as Vec3,
    flameBase: [...src.flameBase] as Vec3,
    flameScale: src.flameScale,
    thumb: cloneFinger(src.thumb),
    index: cloneFinger(src.index),
    middle: cloneFinger(src.middle),
    ring: cloneFinger(src.ring),
    pinky: cloneFinger(src.pinky)
  }
}

const currentPose = clonePose(HAND_POSES.cradle)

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
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3])]
  }
  return [255, 181, 71]
}

function syncThemeColors(): void {
  if (typeof window === 'undefined') return
  const styles = window.getComputedStyle(document.documentElement)
  handRgb = parseCssColorToRgb(styles.getPropertyValue('--accent') || '#ffb547')
  flameRgb = parseCssColorToRgb(styles.getPropertyValue('--flame') || '#ffe6a8')
}

function measureAsciiAspect(): void {
  if (typeof document === 'undefined') return
  const probe = document.createElement('canvas')
  const ctx = probe.getContext('2d')
  if (!ctx) return
  ctx.font = '10px "Geist Mono", ui-monospace, monospace'
  const w = ctx.measureText('M').width || 6
  charAspect = (11.6 / w) * 1.0
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function lerpVec3(dst: Vec3, src: Vec3, t: number): void {
  dst[0] = lerp(dst[0], src[0], t)
  dst[1] = lerp(dst[1], src[1], t)
  dst[2] = lerp(dst[2], src[2], t)
}

function lerpFinger(dst: FingerPose, src: FingerPose, t: number): void {
  lerpVec3(dst.mcp, src.mcp, t)
  lerpVec3(dst.pip, src.pip, t)
  lerpVec3(dst.dip, src.dip, t)
  lerpVec3(dst.tip, src.tip, t)
  for (let i = 0; i < 4; i++) {
    dst.radii[i] = lerp(dst.radii[i], src.radii[i], t)
  }
}

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}

function sdCapsuleRound(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r1: number,
  r2: number
): number {
  const bax = bx - ax
  const bay = by - ay
  const baz = bz - az
  const pax = px - ax
  const pay = py - ay
  const paz = pz - az
  const denom = bax * bax + bay * bay + baz * baz
  const h = denom > 1e-6 ? Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / denom)) : 0
  const dx = pax - bax * h
  const dy = pay - bay * h
  const dz = paz - baz * h
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (r1 + (r2 - r1) * h)
}

function sdRoundBox(px: number, py: number, pz: number, bx: number, by: number, bz: number, r: number): number {
  const qx = Math.abs(px) - bx
  const qy = Math.abs(py) - by
  const qz = Math.abs(pz) - bz
  const ox = Math.max(qx, 0)
  const oy = Math.max(qy, 0)
  const oz = Math.max(qz, 0)
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, Math.max(qy, qz)), 0) - r
}

function sdFinger(px: number, py: number, pz: number, f: FingerPose): number {
  let d = sdCapsuleRound(
    px,
    py,
    pz,
    f.mcp[0],
    f.mcp[1],
    f.mcp[2],
    f.pip[0],
    f.pip[1],
    f.pip[2],
    f.radii[0],
    f.radii[1]
  )
  const d2 = sdCapsuleRound(
    px,
    py,
    pz,
    f.pip[0],
    f.pip[1],
    f.pip[2],
    f.dip[0],
    f.dip[1],
    f.dip[2],
    f.radii[1],
    f.radii[2]
  )
  const d3 = sdCapsuleRound(
    px,
    py,
    pz,
    f.dip[0],
    f.dip[1],
    f.dip[2],
    f.tip[0],
    f.tip[1],
    f.tip[2],
    f.radii[2],
    f.radii[3]
  )
  d = smin(d, d2, 0.045)
  d = smin(d, d3, 0.04)
  return d
}

// Per-frame precomputed frame transform + animated flame & joint offsets so the
// raymarch inner loop stays completely allocation-free.
let frameSinY = 0
let frameCosY = 1
let frameSinX = 0
let frameCosX = 1
let frameSinZ = 0
let frameCosZ = 1
let frameFlameBaseX = -0.26
let frameFlameBaseY = -0.02
let frameFlameBaseZ = -0.02
let frameFlameHeight = 0.80
let frameFlameRadius = 0.255
let frameFlameLightX = -0.26
let frameFlameLightY = 0.26
let frameFlameLightZ = -0.04
let frameFlicker = 1
let ember1: [number, number, number, number] = [0, 0, 0, 0.02]
let ember2: [number, number, number, number] = [0, 0, 0, 0.02]
let ember3: [number, number, number, number] = [0, 0, 0, 0.02]

const dynThumb: FingerPose = clonePose(HAND_POSES.cradle).thumb
const dynIndex: FingerPose = clonePose(HAND_POSES.cradle).index
const dynMiddle: FingerPose = clonePose(HAND_POSES.cradle).middle
const dynRing: FingerPose = clonePose(HAND_POSES.cradle).ring
const dynPinky: FingerPose = clonePose(HAND_POSES.cradle).pinky

function copyFingerWithOffset(
  dst: FingerPose,
  src: FingerPose,
  pipDy: number,
  tipDx: number,
  tipDy: number,
  tipDz: number
): void {
  dst.mcp[0] = src.mcp[0]
  dst.mcp[1] = src.mcp[1]
  dst.mcp[2] = src.mcp[2]
  dst.pip[0] = src.pip[0] + tipDx * 0.22
  dst.pip[1] = src.pip[1] + pipDy * 0.35
  dst.pip[2] = src.pip[2] + tipDz * 0.22
  dst.dip[0] = src.dip[0] + tipDx * 0.62
  dst.dip[1] = src.dip[1] + tipDy * 0.62
  dst.dip[2] = src.dip[2] + tipDz * 0.62
  dst.tip[0] = src.tip[0] + tipDx
  dst.tip[1] = src.tip[1] + tipDy
  dst.tip[2] = src.tip[2] + tipDz
  for (let i = 0; i < 4; i++) dst.radii[i] = src.radii[i]
}

function prepareFrameState(): void {
  const t = simTime
  const breath = Math.sin(t * 1.15) * 0.028

  // Pointer X turns yaw & gently rolls the wrist; Pointer Y pitches the hand so visitors
  // can peek slightly deeper into the glowing cupped palm.
  const yaw = currentPose.baseYaw + pointerX * 0.68 + Math.sin(t * 0.65) * 0.035
  const pitch = currentPose.basePitch + pointerY * 0.52 + breath
  const roll = currentPose.baseRoll - pointerX * 0.2

  frameSinY = Math.sin(yaw)
  frameCosY = Math.cos(yaw)
  frameSinX = Math.sin(pitch)
  frameCosX = Math.cos(pitch)
  frameSinZ = Math.sin(roll)
  frameCosZ = Math.cos(roll)

  // Subtle cradling motion: hovering lifts/curls fingertips slightly inward around the fire,
  // while leading fingers also track vertical pointer movement gently.
  const cupCurl = hoverProx * 0.08 + Math.sin(t * 1.4) * 0.015
  const tipLiftY = -pointerY * 0.08
  copyFingerWithOffset(dynThumb, currentPose.thumb, cupCurl * 0.4, -cupCurl * 0.45, cupCurl * 0.7 + tipLiftY * 0.4, 0)
  copyFingerWithOffset(dynIndex, currentPose.index, cupCurl * 0.25, cupCurl * 0.45, cupCurl * 0.9 + tipLiftY, 0)
  copyFingerWithOffset(dynMiddle, currentPose.middle, cupCurl * 0.25, cupCurl * 0.5, cupCurl * 0.95 + tipLiftY * 0.95, 0)
  copyFingerWithOffset(dynRing, currentPose.ring, cupCurl * 0.2, cupCurl * 0.42, cupCurl * 0.8 + tipLiftY * 0.8, 0)
  copyFingerWithOffset(dynPinky, currentPose.pinky, cupCurl * 0.18, cupCurl * 0.34, cupCurl * 0.65 + tipLiftY * 0.6, 0)

  frameFlameBaseX = currentPose.flameBase[0] + pointerX * 0.05
  frameFlameBaseY = currentPose.flameBase[1] + breath * 0.22
  frameFlameBaseZ = currentPose.flameBase[2]

  frameFlicker =
    1 +
    0.09 * Math.sin(t * 6.8) +
    0.06 * Math.sin(t * 11.7 + 1.3) +
    flareEnergy * 0.55
  frameFlameHeight = (0.78 + 0.055 * Math.sin(t * 5.9) + flareEnergy * 0.28) * currentPose.flameScale
  frameFlameRadius = (0.255 + 0.018 * Math.sin(t * 8.4 + 0.7) + flareEnergy * 0.055) * currentPose.flameScale

  frameFlameLightX = frameFlameBaseX + windX * 0.14
  frameFlameLightY = frameFlameBaseY + frameFlameHeight * 0.34
  frameFlameLightZ = frameFlameBaseZ - 0.05

  const eSpeed = 0.72 + flareEnergy * 0.8
  const p1 = (t * eSpeed) % 1
  const p2 = (t * eSpeed + 0.34) % 1
  const p3 = (t * eSpeed + 0.68) % 1

  ember1 = [
    frameFlameBaseX + windX * (0.3 + p1 * 0.65) + Math.sin(t * 4.5 + 0.4) * 0.13 * p1 - 0.05,
    frameFlameBaseY + frameFlameHeight * (0.62 + p1 * 0.65),
    frameFlameBaseZ + Math.cos(t * 3.8) * 0.06 * p1,
    0.044 * (1 - p1 * 0.86)
  ]
  ember2 = [
    frameFlameBaseX + windX * (0.26 + p2 * 0.7) + Math.cos(t * 5.1 + 1.7) * 0.15 * p2 + 0.07,
    frameFlameBaseY + frameFlameHeight * (0.58 + p2 * 0.75),
    frameFlameBaseZ + Math.sin(t * 4.2 + 1.1) * 0.06 * p2,
    0.036 * (1 - p2 * 0.88)
  ]
  ember3 = [
    frameFlameBaseX + windX * (0.22 + p3 * 0.55) + Math.sin(t * 6.3 + 2.9) * 0.11 * p3,
    frameFlameBaseY + frameFlameHeight * (0.68 + p3 * 0.62),
    frameFlameBaseZ + Math.cos(t * 5.0 + 2.0) * 0.05 * p3,
    0.03 * (1 - p3 * 0.9)
  ]
}

let mapMat = 0

function transformToHandSpace(wx: number, wy: number, wz: number): [number, number, number] {
  // Pivot around the palm center so wrist yaw/pitch swings naturally around the flame.
  const px = wx - currentPose.handOffset[0]
  const py = wy - currentPose.handOffset[1] + 0.25
  const pz = wz - currentPose.handOffset[2]

  const rx1 = px * frameCosZ + py * frameSinZ
  const ry1 = -px * frameSinZ + py * frameCosZ
  const rz1 = pz

  const rx2 = rx1
  const ry2 = ry1 * frameCosX - rz1 * frameSinX
  const rz2 = ry1 * frameSinX + rz1 * frameCosX

  const rx3 = rx2 * frameCosY - rz2 * frameSinY
  const ry3 = ry2 - 0.25
  const rz3 = rx2 * frameSinY + rz2 * frameCosY
  return [rx3, ry3, rz3]
}

function mapScene(wx: number, wy: number, wz: number): number {
  const [hx, hy, hz] = transformToHandSpace(wx, wy, wz)

  // Horizontal wrist/forearm entering from the right side into a sleek cupped palm bowl.
  const dWrist = sdCapsuleRound(hx, hy, hz, 1.62, -0.44, 0.04, 0.86, -0.50, 0.02, 0.25, 0.22)
  const dHeel = sdCapsuleRound(hx, hy, hz, 0.86, -0.50, 0.02, 0.48, -0.57, 0.0, 0.22, 0.2)
  // Slight upward z-cup curve bends the palm plate into a delicate side-profile hollow.
  const cupCurve = hz * hz * 0.85
  const dPalm = sdRoundBox(hx - 0.30, hy + 0.56 - cupCurve, hz - 0.03, 0.27, 0.068, 0.21, 0.055)
  const dKnuckle = sdCapsuleRound(hx, hy, hz, 0.04, -0.50, -0.18, 0.14, -0.44, 0.25, 0.108, 0.095)
  const dThenar = sdCapsuleRound(hx, hy, hz, 0.72, -0.44, -0.11, 0.56, -0.42, -0.18, 0.16, 0.135)

  let dHand = smin(dWrist, dHeel, 0.12)
  dHand = smin(dHand, dPalm, 0.13)
  dHand = smin(dHand, dKnuckle, 0.09)
  dHand = smin(dHand, dThenar, 0.1)

  // Blend the 5 articulated fingers with tight smin so layered gaps remain crisp.
  dHand = smin(dHand, sdFinger(hx, hy, hz, dynThumb), 0.07)
  dHand = smin(dHand, sdFinger(hx, hy, hz, dynIndex), 0.05)
  dHand = smin(dHand, sdFinger(hx, hy, hz, dynMiddle), 0.05)
  dHand = smin(dHand, sdFinger(hx, hy, hz, dynRing), 0.048)
  dHand = smin(dHand, sdFinger(hx, hy, hz, dynPinky), 0.046)

  // Teardrop flame hovering cleanly in the cupped palm hollow.
  const fh = frameFlameHeight
  const u = Math.min(1.25, Math.max(-0.25, (hy - frameFlameBaseY) / fh))
  const uClamped = Math.min(1, Math.max(0, u))

  const bend = uClamped * uClamped
  const swayX =
    (Math.sin(simTime * 5.8 - uClamped * 5.1) * 0.068 +
      Math.sin(simTime * 10.4 - uClamped * 8.6) * 0.028 +
      windX * 0.42) *
    bend
  const swayZ =
    (Math.cos(simTime * 4.7 - uClamped * 4.5) * 0.042 +
      windY * 0.18) *
    bend

  const fx = hx - (frameFlameBaseX + swayX)
  const fy = hy - frameFlameBaseY
  const fz = hz - (frameFlameBaseZ + swayZ)

  const profile = Math.pow(Math.max(0, 1 - uClamped), 0.72) * (0.48 + 0.92 * Math.sin(uClamped * Math.PI * 0.9))
  const localR = frameFlameRadius * Math.max(0.015, profile)
  const dyBelow = Math.max(0, -fy)
  const dyAbove = Math.max(0, fy - fh)
  const radial = Math.sqrt(fx * fx + fz * fz)
  const dFlameBody =
    Math.sqrt(dyBelow * dyBelow + dyAbove * dyAbove + Math.max(0, radial - localR) ** 2) +
    Math.min(0, radial - localR) * 0.78

  const e1dx = hx - ember1[0]
  const e1dy = hy - ember1[1]
  const e1dz = hz - ember1[2]
  const dE1 = Math.sqrt(e1dx * e1dx + e1dy * e1dy + e1dz * e1dz) - ember1[3]

  const e2dx = hx - ember2[0]
  const e2dy = hy - ember2[1]
  const e2dz = hz - ember2[2]
  const dE2 = Math.sqrt(e2dx * e2dx + e2dy * e2dy + e2dz * e2dz) - ember2[3]

  const e3dx = hx - ember3[0]
  const e3dy = hy - ember3[1]
  const e3dz = hz - ember3[2]
  const dE3 = Math.sqrt(e3dx * e3dx + e3dy * e3dy + e3dz * e3dz) - ember3[3]

  const dFlame = Math.min(dFlameBody, dE1, dE2, dE3)

  if (dFlame < dHand) {
    mapMat = 2
    return dFlame
  }
  mapMat = 1
  return dHand
}

function calcNormal(x: number, y: number, z: number): Vec3 {
  const e = 0.012
  const d1 = mapScene(x + e, y - e, z - e)
  const d2 = mapScene(x - e, y - e, z + e)
  const d3 = mapScene(x - e, y + e, z - e)
  const d4 = mapScene(x + e, y + e, z + e)
  const nx = d1 - d2 - d3 + d4
  const ny = -d1 - d2 + d3 + d4
  const nz = -d1 + d2 - d3 + d4
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
  return [nx / len, ny / len, nz / len]
}

let outLum = 0
let outMat = 0

function tracePixel(ndcX: number, ndcY: number): void {
  const camX = 0.02
  const camY = -0.04
  const camZ = -3.38
  const focal = 2.02

  let rdx = ndcX
  let rdy = ndcY
  let rdz = focal
  const rLen = Math.sqrt(rdx * rdx + rdy * rdy + rdz * rdz)
  rdx /= rLen
  rdy /= rLen
  rdz /= rLen

  let dist = 0.2
  let hit = false
  let hitMat = 0

  for (let i = 0; i < 42; i++) {
    const px = camX + rdx * dist
    const py = camY + rdy * dist
    const pz = camZ + rdz * dist
    const d = mapScene(px, py, pz)
    if (d < 0.009) {
      hit = true
      hitMat = mapMat
      break
    }
    dist += d * 0.92
    if (dist > 6.8) break
  }

  if (!hit) {
    outMat = 0
    outLum = 0
    return
  }

  const px = camX + rdx * dist
  const py = camY + rdy * dist
  const pz = camZ + rdz * dist
  const n = calcNormal(px, py, pz)
  const vx = -rdx
  const vy = -rdy
  const vz = -rdz
  const ndotv = Math.max(0, n[0] * vx + n[1] * vy + n[2] * vz)

  if (hitMat === 2) {
    const [, hy] = transformToHandSpace(px, py, pz)
    const heightFrac = Math.min(1, Math.max(0, (hy - frameFlameBaseY) / frameFlameHeight))
    const coreGlow = 0.56 + 0.44 * ndotv
    const flickerPulse = 0.9 + 0.1 * Math.sin(simTime * 13.0 - heightFrac * 6.0)
    const flareBoost = flareEnergy * 0.22
    outMat = 2
    outLum = Math.min(1, (coreGlow * (0.98 - heightFrac * 0.18) * flickerPulse + flareBoost) * frameFlicker * 0.95)
    return
  }

  // Top-down warm key light + real-time flickering firelight pouring onto the cupped palm,
  // upturned fingertips, and thumb ridge; crisp rim keeps the lower bowl silhouette clean.
  const l1x = -0.35
  const l1y = 0.62
  const l1z = -0.68
  const diffKey = Math.max(0, n[0] * l1x + n[1] * l1y + n[2] * l1z)

  const [hx, hy, hz] = transformToHandSpace(px, py, pz)
  let flx = frameFlameLightX - hx
  let fly = frameFlameLightY - hy
  let flz = frameFlameLightZ - hz
  const flDistSq = flx * flx + fly * fly + flz * flz + 0.16
  const flDist = Math.sqrt(flDistSq)
  flx /= flDist
  fly /= flDist
  flz /= flDist
  const diffFlame = Math.max(0, n[0] * flx + n[1] * fly + n[2] * flz) * (0.95 * frameFlicker) / flDistSq

  const hxDir = flx + vx
  const hyDir = fly + vy
  const hzDir = flz + vz
  const hLen = Math.sqrt(hxDir * hxDir + hyDir * hyDir + hzDir * hzDir) || 1
  const spec = Math.pow(Math.max(0, (n[0] * hxDir + n[1] * hyDir + n[2] * hzDir) / hLen), 18) * 0.45

  const rim = Math.pow(1 - ndotv, 2.2) * 0.5

  const aoSample = mapScene(px + n[0] * 0.14, py + n[1] * 0.14, pz + n[2] * 0.14)
  const ao = Math.min(1, Math.max(0.32, aoSample / 0.14))

  outMat = 1
  outLum = Math.min(1, Math.max(0.09, (0.09 + diffKey * 0.44 + diffFlame + spec + rim) * ao))
}

function renderAscii(width: number, height: number): void {
  const cols = Math.max(44, Math.min(100, Math.floor(width / 6.3)))
  const rows = Math.max(26, Math.min(48, Math.floor(height / 11.4)))
  const aspect = (cols / rows) / charAspect
  const rampLast = ASCII_RAMP.length - 1
  const nextRows: AsciiSegment[][] = []

  for (let r = 0; r < rows; r++) {
    const ndcY = (0.5 - (r + 0.5) / rows) * 2
    const segments: AsciiSegment[] = []
    let curText = ''
    let curFlame = false

    for (let c = 0; c < cols; c++) {
      const ndcX = ((c + 0.5) / cols - 0.5) * 2 * aspect
      tracePixel(ndcX, ndcY)
      let ch = ' '
      let isFlame = false
      if (outMat !== 0) {
        const idx = Math.min(rampLast, Math.max(1, Math.round(outLum * rampLast)))
        ch = ASCII_RAMP[idx]
        isFlame = outMat === 2
      }

      if (c === 0) {
        curFlame = isFlame
        curText = ch
      } else if (isFlame === curFlame) {
        curText += ch
      } else {
        segments.push({ text: curText, flame: curFlame })
        curFlame = isFlame
        curText = ch
      }
    }
    if (curText.length > 0) {
      segments.push({ text: curText, flame: curFlame })
    }
    nextRows.push(segments)
  }

  asciiRows.value = nextRows
}

function renderDither(width: number, height: number): void {
  const canvas = ditherCanvas.value
  if (!canvas) return
  const cell = 4
  const w = Math.max(80, Math.floor(width / cell))
  const h = Math.max(68, Math.floor(height / cell))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = ctx.createImageData(w, h)
  const data = img.data
  const aspect = w / h

  for (let y = 0; y < h; y++) {
    const ndcY = (0.5 - (y + 0.5) / h) * 2
    const by = (y & 3) * 4
    for (let x = 0; x < w; x++) {
      const ndcX = ((x + 0.5) / w - 0.5) * 2 * aspect
      tracePixel(ndcX, ndcY)
      if (outMat === 0) continue
      const threshold = BAYER_4X4[by + (x & 3)]
      if (outLum > threshold) {
        const idx = (y * w + x) * 4
        const rgb = outMat === 2 ? flameRgb : handRgb
        data[idx] = rgb[0]
        data[idx + 1] = rgb[1]
        data[idx + 2] = rgb[2]
        data[idx + 3] = 255
      }
    }
  }
  ctx.putImageData(img, 0, 0)
}

function drawOnce(): void {
  const el = viewportEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width < 10 || rect.height < 10) return

  prepareFrameState()
  if (renderMode.value === 'ascii') {
    renderAscii(rect.width, rect.height)
  } else {
    renderDither(rect.width, rect.height)
  }
}

function stepPhysics(dt: number): void {
  const clampedDt = Math.min(0.08, Math.max(0.001, dt))
  simTime += clampedDt

  const target = HAND_POSES[activePose.value]
  const morphK = Math.min(1, clampedDt * 5.2)
  currentPose.baseYaw = lerp(currentPose.baseYaw, target.baseYaw, morphK)
  currentPose.basePitch = lerp(currentPose.basePitch, target.basePitch, morphK)
  currentPose.baseRoll = lerp(currentPose.baseRoll, target.baseRoll, morphK)
  lerpVec3(currentPose.handOffset, target.handOffset, morphK)
  lerpVec3(currentPose.flameBase, target.flameBase, morphK)
  currentPose.flameScale = lerp(currentPose.flameScale, target.flameScale, morphK)
  lerpFinger(currentPose.thumb, target.thumb, morphK)
  lerpFinger(currentPose.index, target.index, morphK)
  lerpFinger(currentPose.middle, target.middle, morphK)
  lerpFinger(currentPose.ring, target.ring, morphK)
  lerpFinger(currentPose.pinky, target.pinky, morphK)

  const followK = Math.min(1, clampedDt * 6.5)
  pointerX = lerp(pointerX, pointerTargetX, followK)
  pointerY = lerp(pointerY, pointerTargetY, followK)
  hoverProx = lerp(hoverProx, hoverTarget, Math.min(1, clampedDt * 4.5))

  windX = lerp(windX, windTargetX, Math.min(1, clampedDt * 8.0))
  windY = lerp(windY, windTargetY, Math.min(1, clampedDt * 8.0))
  windTargetX *= Math.pow(0.08, clampedDt)
  windTargetY *= Math.pow(0.08, clampedDt)

  flareEnergy = Math.max(0, flareEnergy - clampedDt * 1.15)
}

function tick(now: number): void {
  rafId = window.requestAnimationFrame(tick)
  if (!isVisible || motionPaused.value) {
    lastFrameTs = now
    return
  }
  const elapsed = now - lastFrameTs
  if (elapsed < 33) return
  const dt = lastFrameTs > 0 ? elapsed / 1000 : 0.033
  lastFrameTs = now
  stepPhysics(dt)
  drawOnce()
}

function setPose(pose: HandPose): void {
  activePose.value = pose
  if (motionPaused.value) {
    const target = HAND_POSES[pose]
    Object.assign(currentPose, clonePose(target))
    drawOnce()
  }
}

function setMode(mode: RenderMode): void {
  renderMode.value = mode
  if (typeof window !== 'undefined') {
    window.requestAnimationFrame(() => drawOnce())
  }
}

function togglePause(): void {
  motionPaused.value = !motionPaused.value
  if (!motionPaused.value) {
    lastFrameTs = performance.now()
  }
}

function triggerFlare(): void {
  flareEnergy = Math.min(1.25, flareEnergy + 0.9)
  if (motionPaused.value) {
    drawOnce()
  }
}

function onPointerMove(e: PointerEvent): void {
  if (typeof window === 'undefined') return
  const w = window.innerWidth || 1
  const h = window.innerHeight || 1
  pointerTargetX = Math.max(-0.5, Math.min(0.5, e.clientX / w - 0.5))
  pointerTargetY = Math.max(-0.5, Math.min(0.5, e.clientY / h - 0.5))

  if (hasPointerOrigin) {
    const dvx = (e.clientX - lastPointerClientX) * 0.012
    const dvy = (e.clientY - lastPointerClientY) * 0.008
    windTargetX = Math.max(-0.9, Math.min(0.9, windTargetX + dvx))
    windTargetY = Math.max(-0.5, Math.min(0.5, windTargetY + dvy))
  }
  hasPointerOrigin = true
  lastPointerClientX = e.clientX
  lastPointerClientY = e.clientY
}

function onPointerLeaveWindow(): void {
  pointerTargetX = 0
  pointerTargetY = 0
  hoverTarget = 0
}

watch(activeTheme, () => {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() => {
    syncThemeColors()
    drawOnce()
  })
})

onMounted(() => {
  if (typeof window === 'undefined') return
  syncThemeColors()
  measureAsciiAspect()

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    motionPaused.value = true
  }

  drawOnce()

  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('mouseleave', onPointerLeaveWindow)

  if ('ResizeObserver' in window && viewportEl.value) {
    resizeObserver = new ResizeObserver(() => {
      window.requestAnimationFrame(() => {
        syncThemeColors()
        drawOnce()
      })
    })
    resizeObserver.observe(viewportEl.value)
  }

  if ('IntersectionObserver' in window && viewportEl.value) {
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries.some((entry) => entry.isIntersecting)
      },
      { threshold: 0.01 }
    )
    intersectionObserver.observe(viewportEl.value)
  }

  lastFrameTs = performance.now()
  rafId = window.requestAnimationFrame(tick)
})

onUnmounted(() => {
  if (rafId !== null) window.cancelAnimationFrame(rafId)
  window.removeEventListener('pointermove', onPointerMove)
  document.removeEventListener('mouseleave', onPointerLeaveWindow)
  resizeObserver?.disconnect()
  intersectionObserver?.disconnect()
})
</script>

<template>
  <div
    class="prom-render-card"
    :aria-label="
      isZh
        ? '可交互的 3D ASCII 与 Bayer 抖动横置托火手部画布'
        : 'Interactive 3D ASCII and Bayer-dithered side-profile cupped hand cradling a flickering flame'
    "
  >
    <div class="prom-render-header">
      <span class="prom-render-uri">
        RENDER://PROMETHEUS.{{ renderMode === 'ascii' ? 'TXT' : '1BIT' }}
      </span>
      <div class="prom-mode-toggle" role="radiogroup" :aria-label="isZh ? '渲染模式' : 'Render mode'">
        <button
          type="button"
          role="radio"
          class="prom-mode-btn"
          :class="{ 'is-active': renderMode === 'ascii' }"
          :aria-checked="renderMode === 'ascii'"
          @click="setMode('ascii')"
        >
          ascii
        </button>
        <button
          type="button"
          role="radio"
          class="prom-mode-btn"
          :class="{ 'is-active': renderMode === 'dither' }"
          :aria-checked="renderMode === 'dither'"
          @click="setMode('dither')"
        >
          dither
        </button>
      </div>
    </div>

    <div
      ref="viewportEl"
      class="prom-render-viewport"
      role="img"
      :aria-label="
        isZh
          ? `横置侧向 3D 手掌（${poseLabels[activePose].zh}姿态）托起跳动火苗，点击可激亮火焰。`
          : `3D horizontal cupped hand in ${activePose} pose cradling a live flickering flame. Click to flare the flame.`
      "
      @mouseenter="hoverTarget = 1"
      @mouseleave="hoverTarget = 0"
      @click="triggerFlare"
    >
      <pre v-show="renderMode === 'ascii'" class="prom-ascii-pre" aria-hidden="true"><template v-for="(row, rIdx) in asciiRows" :key="rIdx"><template v-for="(seg, sIdx) in row" :key="sIdx"><span v-if="seg.flame" class="prom-flame-char">{{ seg.text }}</span><template v-else>{{ seg.text }}</template></template>{{ '\n' }}</template></pre>

      <canvas
        v-show="renderMode === 'dither'"
        ref="ditherCanvas"
        class="prom-dither-canvas"
        aria-hidden="true"
      ></canvas>
    </div>

    <div class="prom-render-footer">
      <div class="prom-pose-bar" role="radiogroup" :aria-label="isZh ? '手部姿态' : 'Hand pose'">
        <span class="prom-footer-label">{{ isZh ? '姿态:' : 'POSE:' }}</span>
        <button
          v-for="pose in (['cradle', 'reach', 'cup'] as HandPose[])"
          :key="pose"
          type="button"
          role="radio"
          class="prom-pose-btn"
          :class="{ 'is-active': activePose === pose }"
          :aria-checked="activePose === pose"
          @click="setPose(pose)"
        >
          {{
            activePose === pose
              ? `[${isZh ? poseLabels[pose].zh : poseLabels[pose].en}]`
              : isZh
                ? poseLabels[pose].zh
                : poseLabels[pose].en
          }}
        </button>
      </div>

      <div class="prom-footer-right">
        <span class="prom-hint">{{ isZh ? '移动鼠标' : 'MOVE YOUR MOUSE' }} &#8635;</span>
        <button
          type="button"
          class="prom-pause-btn"
          @click="togglePause"
        >
          {{ motionPaused ? (isZh ? '[播放]' : '[play]') : isZh ? '[暂停]' : '[pause]' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.prom-render-card {
  width: 100%;
  border: 1px solid var(--line);
  background: color-mix(in oklab, var(--bg-2) 65%, transparent);
  display: flex;
  flex-direction: column;
}

.prom-render-header,
.prom-render-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-render-header {
  border-bottom: 1px solid var(--line);
}

.prom-render-footer {
  border-top: 1px solid var(--line);
  flex-wrap: wrap;
}

.prom-render-uri {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.prom-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.prom-mode-btn {
  padding: 3px 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: lowercase;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
}

.prom-mode-btn:hover {
  color: var(--fg);
}

.prom-mode-btn.is-active {
  background: var(--accent);
  color: var(--bg);
}

.prom-render-viewport {
  position: relative;
  height: clamp(340px, 56vh, 540px);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  background:
    radial-gradient(60% 55% at 46% 42%, color-mix(in oklab, var(--accent) 8%, transparent), transparent 72%);
}

.prom-ascii-pre {
  margin: 0;
  padding: 0;
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 11.4px;
  letter-spacing: 0;
  color: var(--accent);
  text-shadow: 0 0 8px color-mix(in oklab, var(--accent) 55%, transparent);
  white-space: pre;
  pointer-events: none;
}

.prom-flame-char {
  color: var(--flame);
  text-shadow:
    0 0 8px color-mix(in oklab, var(--flame) 75%, transparent),
    0 0 14px color-mix(in oklab, var(--accent) 60%, transparent);
}

html[data-theme="paper"] .prom-ascii-pre {
  text-shadow: none;
}

html[data-theme="paper"] .prom-flame-char {
  color: var(--flame);
  text-shadow: none;
}

.prom-dither-canvas {
  width: 100%;
  height: 100%;
  display: block;
  image-rendering: pixelated;
  filter: drop-shadow(0 0 6px color-mix(in oklab, var(--accent) 48%, transparent));
  pointer-events: none;
}

html[data-theme="paper"] .prom-dither-canvas {
  filter: none;
}

.prom-pose-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.prom-footer-label {
  color: var(--muted);
}

.prom-pose-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: lowercase;
  cursor: pointer;
  transition: color 140ms ease;
}

.prom-pose-btn:hover {
  color: var(--fg);
}

.prom-pose-btn.is-active {
  color: var(--accent);
}

.prom-footer-right {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-inline-start: auto;
}

.prom-hint {
  white-space: nowrap;
}

.prom-pause-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: lowercase;
  cursor: pointer;
  transition: color 140ms ease;
}

.prom-pause-btn:hover {
  color: var(--accent);
}

@media (max-width: 640px) {
  .prom-hint {
    display: none;
  }

  .prom-render-viewport {
    height: 360px;
  }
}
</style>
