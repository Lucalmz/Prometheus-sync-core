<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

interface TerminalLine {
  kind: 'cmd' | 'ok' | 'bar' | 'live' | 'log' | 'prompt'
  text: string
  prefix?: string
  pct?: number
  accentPart?: string
}

const rootEl = ref<HTMLElement | null>(null)
const lines = ref<TerminalLine[]>([])
const activeTyping = ref('')
const isDone = ref(false)

let observer: IntersectionObserver | null = null
let cancelled = false
let timeoutId: ReturnType<typeof setTimeout> | null = null

const FINAL_LINES: TerminalLine[] = [
  { kind: 'cmd', text: 'configureSyncNamespace("field-ops")' },
  { kind: 'ok', text: 'topics: field-ops/signal · keys isolated' },
  { kind: 'ok', text: 'ports:  identity · snapshot · platform · trust' },
  { kind: 'cmd', text: 'runtime.setupRoom() // host epoch 4' },
  { kind: 'bar', prefix: 'signaling ', pct: 100, text: 'mqtt + lan-ws' },
  { kind: 'bar', prefix: 'clock-rtt ', pct: 100, text: 'drift ±0.8ms' },
  { kind: 'live', text: 'host live  epoch=4  (P-256 ECDH · SAS 482-910)' },
  { kind: 'cmd', text: 'prometheus logs --follow' },
  { kind: 'log', text: '12:04:11  peer:tablet-03   ipv6_p2p  14ms   sas=verified' },
  { kind: 'log', text: '12:04:12  crdt:merge       chunk     16KiB  chunks=3' },
  { kind: 'log', text: '12:04:14  tunnel->p2p      cutback   0ms    dropped=0' },
  { kind: 'prompt', text: '' }
]

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutId = setTimeout(resolve, ms)
  })
}

async function typeCommand(text: string): Promise<void> {
  activeTyping.value = ''
  for (let i = 1; i <= text.length; i++) {
    if (cancelled) return
    activeTyping.value = text.slice(0, i)
    await wait(32)
  }
  activeTyping.value = ''
  lines.value.push({ kind: 'cmd', text })
}

async function runBar(prefix: string, label: string): Promise<void> {
  const idx = lines.value.length
  lines.value.push({ kind: 'bar', prefix, pct: 0, text: label })
  for (let p = 5; p <= 100; p += 5) {
    if (cancelled) return
    lines.value[idx] = { kind: 'bar', prefix, pct: p, text: label }
    await wait(42)
  }
}

function renderBarBlocks(pct = 0): string {
  const total = 24
  const filled = Math.round((pct / 100) * total)
  return '█'.repeat(filled) + '░'.repeat(total - filled)
}

async function playSequence(): Promise<void> {
  lines.value = []
  isDone.value = false

  await typeCommand('configureSyncNamespace("field-ops")')
  if (cancelled) return
  await wait(220)
  lines.value.push({ kind: 'ok', text: 'topics: field-ops/signal · keys isolated' })
  await wait(260)
  lines.value.push({ kind: 'ok', text: 'ports:  identity · snapshot · platform · trust' })
  await wait(360)

  await typeCommand('runtime.setupRoom() // host epoch 4')
  if (cancelled) return
  await wait(200)
  await runBar('signaling ', 'mqtt + lan-ws')
  if (cancelled) return
  await runBar('clock-rtt ', 'drift ±0.8ms')
  if (cancelled) return
  await wait(180)
  lines.value.push({ kind: 'live', text: 'host live  epoch=4  (P-256 ECDH · SAS 482-910)' })
  await wait(420)

  await typeCommand('prometheus logs --follow')
  if (cancelled) return
  await wait(280)
  lines.value.push({ kind: 'log', text: '12:04:11  peer:tablet-03   ipv6_p2p  14ms   sas=verified' })
  await wait(340)
  lines.value.push({ kind: 'log', text: '12:04:12  crdt:merge       chunk     16KiB  chunks=3' })
  await wait(420)
  lines.value.push({ kind: 'log', text: '12:04:14  tunnel->p2p      cutback   0ms    dropped=0' })
  await wait(240)
  lines.value.push({ kind: 'prompt', text: '' })
  isDone.value = true
}

onMounted(() => {
  // Show the complete terminal state immediately during SSR / reduced motion so
  // content never stays empty if animation is suppressed.
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    lines.value = FINAL_LINES
    isDone.value = true
    return
  }

  lines.value = FINAL_LINES
  isDone.value = true

  if (!('IntersectionObserver' in window) || !rootEl.value) return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        observer?.disconnect()
        observer = null
        void playSequence()
      }
    },
    { rootMargin: '-100px' }
  )
  observer.observe(rootEl.value)
})

onUnmounted(() => {
  cancelled = true
  observer?.disconnect()
  if (timeoutId) clearTimeout(timeoutId)
})
</script>

<template>
  <div ref="rootEl" class="prom-term">
    <div class="prom-term-bar">
      <div class="prom-term-dots" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </div>
      <span class="prom-term-title">~/field-room — zsh</span>
    </div>

    <pre class="prom-term-body prom-scroller"><template v-for="(line, idx) in lines" :key="idx"><div class="prom-term-line" :class="`is-${line.kind}`"><template v-if="line.kind === 'cmd'"><span class="prom-t-accent">❯ </span><span class="prom-t-fg">{{ line.text }}</span></template><template v-else-if="line.kind === 'ok'"><span class="prom-t-accent">✓ </span><span class="prom-t-muted">{{ line.text }}</span></template><template v-else-if="line.kind === 'bar'"><span class="prom-t-muted">{{ line.prefix }}</span><span class="prom-t-accent">[{{ renderBarBlocks(line.pct) }}]</span><span class="prom-t-fg"> {{ String(line.pct ?? 0).padStart(3, ' ') }}%</span><span class="prom-t-muted">  {{ line.text }}</span></template><template v-else-if="line.kind === 'live'"><span class="prom-t-accent">● {{ line.text }}</span></template><template v-else-if="line.kind === 'log'"><span class="prom-t-muted">{{ line.text }}</span></template><template v-else-if="line.kind === 'prompt'"><span class="prom-t-accent">❯ </span><span class="prom-caret" aria-hidden="true"></span></template></div></template><div v-if="activeTyping" class="prom-term-line is-cmd"><span class="prom-t-accent">❯ </span><span class="prom-t-fg">{{ activeTyping }}</span><span class="prom-caret" aria-hidden="true"></span></div></pre>
  </div>
</template>

<style scoped>
.prom-term {
  border: 1px solid var(--line);
  background: var(--bg-2);
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
}

.prom-term-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--muted);
}

.prom-term-dots {
  display: inline-flex;
  gap: 6px;
}

.prom-term-dots span {
  width: 10px;
  height: 10px;
  background: var(--line);
}

.prom-term-title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.prom-term-body {
  margin: 0;
  min-height: 360px;
  padding: 20px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.9;
}

.prom-term-line {
  white-space: pre;
}

.prom-t-accent {
  color: var(--accent);
}

.prom-t-fg {
  color: var(--fg);
}

.prom-t-muted {
  color: var(--muted);
}

@media (max-width: 640px) {
  .prom-term-body {
    padding: 14px;
    font-size: 11.5px;
    min-height: 310px;
  }
}
</style>
