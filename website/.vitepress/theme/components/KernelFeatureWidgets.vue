<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{
  variant: 'signaling' | 'election' | 'queue' | 'sas' | 'tunnel' | 'clock'
}>()

const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const BARS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']
const SECRETS = [
  'sas_peer_••••482-910 verified ✓',
  'ecdh_p256_••••••a91c verified ✓',
  'ticket_jwt_•••••7f02 verified ✓'
]
const MATRIX_GLYPHS = ['0', '1', '░', '▒', '▓']

const tick = ref(0)
let timerId: ReturnType<typeof setInterval> | null = null

const signalingText = computed(() => {
  const spin = BRAILLE[tick.value % BRAILLE.length]
  const brokers = ['emqx', 'lan-ws', 'hivemq']
  const b = brokers[Math.floor(tick.value / 14) % brokers.length]
  return `${spin} mqtt + ${b} · epoch=4 ok`
})

const sparkline = computed(() => {
  let out = ''
  const phase = tick.value * 0.32
  for (let i = 0; i < 28; i++) {
    const v = 0.5 + 0.32 * Math.sin(i * 0.35 + phase) + 0.18 * Math.cos(i * 0.72 - phase * 0.8)
    const idx = Math.max(0, Math.min(BARS.length - 1, Math.floor(v * BARS.length)))
    out += BARS[idx]
  }
  return out
})

const queueSlots = computed(() => {
  const arr: boolean[] = []
  const offset = tick.value
  for (let i = 0; i < 16; i++) {
    // High-priority ping/clock markers periodically preempt normal chunk slots.
    const filled = (i + offset) % 7 === 0 || (i + offset) % 11 === 0
    arr.push(filled)
  }
  return arr
})

const sasText = computed(() => SECRETS[tick.value % SECRETS.length])

const matrixRows = computed(() => {
  const rows: string[] = []
  const t = tick.value
  for (let r = 0; r < 4; r++) {
    let row = ''
    for (let c = 0; c < 30; c++) {
      const h = Math.sin(c * 0.61 + r * 2.13 + t * 0.45) * 43758.5453
      const frac = h - Math.floor(h)
      if (frac > 0.72) {
        row += MATRIX_GLYPHS[Math.floor(frac * 17) % MATRIX_GLYPHS.length]
      } else {
        row += '·'
      }
    }
    rows.push(row)
  }
  return rows
})

const clockReadout = computed(() => {
  const drifts = ['+0.4', '+0.7', '-0.2', '+0.3', '+0.6', '-0.1']
  const d = drifts[tick.value % drifts.length]
  return `Δ ${d}ms   hlc_guard ≤ 300s`
})

onMounted(() => {
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

  const intervalMap = {
    signaling: 100,
    election: 140,
    queue: 220,
    sas: 1600,
    tunnel: 130,
    clock: 720
  }
  timerId = setInterval(() => {
    tick.value++
  }, intervalMap[props.variant])
})

onUnmounted(() => {
  if (timerId) clearInterval(timerId)
})
</script>

<template>
  <div class="prom-widget" aria-hidden="true">
    <span v-if="variant === 'signaling'" class="prom-w-line">
      <span class="prom-w-accent">{{ signalingText.slice(0, 1) }}</span>{{ signalingText.slice(1) }}
    </span>

    <span v-else-if="variant === 'election'" class="prom-w-spark">{{ sparkline }}</span>

    <span v-else-if="variant === 'queue'" class="prom-w-queue">
      <span
        v-for="(filled, i) in queueSlots"
        :key="i"
        class="prom-w-slot"
        :class="{ 'is-filled': filled }"
      >{{ filled ? '■' : '□' }}</span>
    </span>

    <span v-else-if="variant === 'sas'" class="prom-w-line">
      <span>{{ sasText.replace(' verified ✓', '') }}</span>
      <span class="prom-w-accent prom-w-gap">verified ✓</span>
    </span>

    <div v-else-if="variant === 'tunnel'" class="prom-w-matrix">
      <div v-for="(row, idx) in matrixRows" :key="idx" class="prom-w-matrix-row">{{ row }}</div>
    </div>

    <span v-else-if="variant === 'clock'" class="prom-w-line">
      <span>{{ clockReadout }}</span>
      <span class="prom-w-accent prom-w-gap">ok ✓</span>
    </span>
  </div>
</template>

<style scoped>
.prom-widget {
  height: 96px;
  display: flex;
  align-items: center;
  padding: 0 16px;
  border: 1px solid var(--line);
  background: var(--bg);
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--fg);
  overflow: hidden;
}

.prom-w-line {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.prom-w-accent {
  color: var(--accent);
}

.prom-w-gap {
  margin-inline-start: 0.6em;
}

.prom-w-spark {
  color: var(--accent);
  font-size: 15px;
  letter-spacing: 0.04em;
  line-height: 1;
  white-space: nowrap;
}

.prom-w-queue {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 13px;
  line-height: 1;
}

.prom-w-slot {
  color: var(--muted);
}

.prom-w-slot.is-filled {
  color: var(--accent);
}

.prom-w-matrix {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
  line-height: 1.2;
  color: var(--accent);
  opacity: 0.9;
  white-space: pre;
}

.prom-w-matrix-row {
  letter-spacing: 0.08em;
}
</style>
