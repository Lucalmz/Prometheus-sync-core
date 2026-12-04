<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useCardSpotlight } from '../utils/spotlight'
import { useIsEn } from '../utils/i18n'

interface FrameItem {
  id: string
  label: string
  lane: 'high' | 'normal'
  sizeLabel: string
}

const isEn = useIsEn()
const shellRef = ref<HTMLElement | null>(null)
useCardSpotlight(shellRef)

const phase = ref<0 | 1 | 2 | 3>(0)
let timers: ReturnType<typeof setTimeout>[] = []

const singleQueueOrder = computed<FrameItem[]>(() => [
  { id: 's1', label: 'CRDT_SYNC_CHUNK #1/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's2', label: 'CRDT_SYNC_CHUNK #2/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's3', label: 'CRDT_SYNC_CHUNK #3/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's4', label: 'CRDT_SYNC_CHUNK #4/6', lane: 'normal', sizeLabel: '12 KiB' },
  {
    id: 's5',
    label:
      phase.value >= 1
        ? isEn.value
          ? 'PING (Head-of-line blocked)'
          : 'PING (队尾严重阻塞)'
        : isEn.value
          ? 'PING (Queued)'
          : 'PING (队列待发送)',
    lane: 'high',
    sizeLabel: '48 B'
  }
])

const dualLaneOrder = computed<FrameItem[]>(() => {
  if (phase.value <= 1) {
    return [
      { id: 'd-c1', label: 'CRDT_SYNC_CHUNK #1/6', lane: 'normal', sizeLabel: '12 KiB' },
      { id: 'd-c2', label: 'CRDT_SYNC_CHUNK #2/6', lane: 'normal', sizeLabel: '12 KiB' },
      { id: 'd-c3', label: 'CRDT_SYNC_CHUNK #3/6', lane: 'normal', sizeLabel: '12 KiB' },
      {
        id: 'd-p1',
        label: isEn.value ? 'PING (Entered highQueue)' : 'PING (入 highQueue)',
        lane: 'high',
        sizeLabel: '48 B'
      },
      {
        id: 'd-p2',
        label: isEn.value ? 'CLOCK_SYNC_RES (Entered highQueue)' : 'CLOCK_SYNC_RES (入 highQueue)',
        lane: 'high',
        sizeLabel: '112 B'
      }
    ]
  }
  return [
    {
      id: 'd-p1',
      label: isEn.value ? 'PING (highQueue preempted)' : 'PING (highQueue 抢占插队)',
      lane: 'high',
      sizeLabel: '48 B'
    },
    {
      id: 'd-p2',
      label: 'CLOCK_SYNC_RES (highQueue)',
      lane: 'high',
      sizeLabel: '112 B'
    },
    { id: 'd-c1', label: 'CRDT_SYNC_CHUNK #1/6', lane: 'normal', sizeLabel: '12 KiB' },
    { id: 'd-c2', label: 'CRDT_SYNC_CHUNK #2/6', lane: 'normal', sizeLabel: '12 KiB' },
    { id: 'd-c3', label: 'CRDT_SYNC_CHUNK #3/6', lane: 'normal', sizeLabel: '12 KiB' }
  ]
})

const singleBufferPercent = computed(() => {
  if (phase.value === 0) return 12
  if (phase.value === 1) return 86
  if (phase.value === 2) return 96
  return 92
})

const dualBufferPercent = computed(() => {
  if (phase.value === 0) return 12
  if (phase.value === 1) return 68
  if (phase.value === 2) return 46
  return 28
})

const singleLatencyText = computed(() => {
  if (phase.value === 0) return '16 ms'
  if (phase.value === 1) return '2,840 ms'
  return isEn.value ? '> 5,000 ms · False disconnect risk' : '> 5,000 ms · 假断连风险'
})

const dualLatencyText = computed(() => {
  if (phase.value === 0) return '16 ms'
  if (phase.value === 1) return '22 ms'
  return isEn.value ? '14 ms · Zero drops' : '14 ms · 零断连'
})

function clearTimers(): void {
  for (const t of timers) clearTimeout(t)
  timers = []
}

function triggerBurst(): void {
  clearTimers()
  phase.value = 1
  timers.push(
    setTimeout(() => {
      phase.value = 2
    }, 360),
    setTimeout(() => {
      phase.value = 3
    }, 1050)
  )
}

function resetSim(): void {
  clearTimers()
  phase.value = 0
}

onBeforeUnmount(() => {
  clearTimers()
})
</script>

<template>
  <div ref="shellRef" class="pm-dl-shell pm-card pm-spotlight-card">
    <div class="pm-spotlight-layer" aria-hidden="true"></div>

    <div class="pm-spotlight-content pm-dl-inner">
      <div class="pm-dl-header">
        <div>
          <h3 class="pm-dl-title">
            {{ isEn ? 'Dual-Lane Backpressure & 12 KiB UTF-8 Chunking Comparison' : '双车道背压流控 & 12 KiB UTF-8 安全分片对比' }}
          </h3>
          <p class="pm-dl-sub">
            <template v-if="isEn">
              Powered by <code>DataChannelSender</code> (32 KiB / 16 KiB watermarks, 5000ms timeout fuse) and <code>crdtChunker</code> (16 KiB frame cap)
            </template>
            <template v-else>
              基于 <code>DataChannelSender</code> (32 KiB / 16 KiB 水位线, 5000ms 超时熔断) 与 <code>crdtChunker</code> (16 KiB 帧上限)
            </template>
          </p>
        </div>
        <div class="pm-dl-actions">
          <button type="button" class="pm-btn pm-btn-primary" @click="triggerBurst">
            {{
              phase > 0
                ? isEn
                  ? 'Replay 72 KiB Snapshot Burst'
                  : '再次发射 72 KiB 突发快照'
                : isEn
                  ? 'Simulate 72 KiB Snapshot Burst'
                  : '模拟突发 72 KiB 快照传输'
            }}
          </button>
          <button v-if="phase > 0" type="button" class="pm-btn pm-btn-ghost" @click="resetSim">
            {{ isEn ? 'Reset' : '重置状态' }}
          </button>
        </div>
      </div>

      <div class="pm-grid-2">
        <section class="pm-lane-panel" :aria-label="isEn ? 'Legacy Single FIFO Queue' : '传统单队列模式'">
          <div class="pm-lane-head">
            <span class="pm-lane-name">{{ isEn ? 'Legacy Single FIFO Queue' : '传统单 FIFO 队列' }}</span>
            <span class="pm-lane-state" :data-kind="phase > 0 ? 'warn' : 'idle'">
              {{
                phase > 0
                  ? isEn
                    ? '▲ Heartbeat blocked · false disconnect risk'
                    : '▲ 心跳被阻塞，易误触发假断连'
                  : isEn
                    ? 'Idle'
                    : '待触发'
              }}
            </span>
          </div>

          <div class="pm-gauge-box">
            <div class="pm-gauge-meta">
              <span>{{ isEn ? 'SCTP Buffer Fill' : 'SCTP 缓冲水位' }}</span>
              <span class="pm-gauge-metric" :class="{ 'is-warn': phase > 0 }">
                {{ isEn ? 'Heartbeat RTT:' : '心跳延迟:' }} {{ singleLatencyText }}
              </span>
            </div>
            <div class="pm-gauge-track">
              <div class="pm-gauge-fill pm-gauge-fill-warn" :style="{ width: `${singleBufferPercent}%` }"></div>
              <span class="pm-watermark-line" style="left: 50%" title="Low 16 KiB"></span>
              <span class="pm-watermark-line pm-watermark-high" style="left: 78%" title="High 32 KiB"></span>
            </div>
          </div>

          <ul class="pm-queue-list">
            <li
              v-for="(item, idx) in singleQueueOrder"
              :key="item.id"
              class="pm-queue-item"
              :data-lane="item.lane"
              :data-delayed="phase > 0 && item.lane === 'high' ? 'true' : 'false'"
            >
              <span class="pm-q-idx">#{{ idx + 1 }}</span>
              <span class="pm-q-label">{{ item.label }}</span>
              <span class="pm-q-size">{{ item.sizeLabel }}</span>
            </li>
          </ul>
        </section>

        <section class="pm-lane-panel pm-lane-good" :aria-label="isEn ? 'Prometheus Dual-Lane Priority Queue' : 'Prometheus 双车道优先级队列'">
          <div class="pm-lane-head">
            <span class="pm-lane-name">{{ isEn ? 'Prometheus Dual-Lane Queue' : 'Prometheus 双车道队列' }}</span>
            <span class="pm-lane-state" :data-kind="phase >= 2 ? 'ok' : phase === 1 ? 'info' : 'idle'">
              {{
                phase >= 2
                  ? isEn
                    ? '● Control plane preempted + drain protected'
                    : '● 控制面优先出队 + 排水期间暂缓重建'
                  : phase === 1
                    ? isEn
                      ? '◆ highQueue preempting'
                      : '◆ highQueue 正在插队抢占'
                    : isEn
                      ? 'Idle'
                      : '待触发'
              }}
            </span>
          </div>

          <div class="pm-gauge-box">
            <div class="pm-gauge-meta">
              <span>{{ isEn ? 'Dual-Lane Watermark (High 32 KiB / Low 16 KiB)' : '双车道背压水位 (High 32 KiB / Low 16 KiB)' }}</span>
              <span class="pm-gauge-metric is-ok">
                {{ isEn ? 'Heartbeat RTT:' : '心跳延迟:' }} {{ dualLatencyText }}
              </span>
            </div>
            <div class="pm-gauge-track">
              <div class="pm-gauge-fill pm-gauge-fill-ok" :style="{ width: `${dualBufferPercent}%` }"></div>
              <span class="pm-watermark-line" style="left: 50%" title="Low 16 KiB"></span>
              <span class="pm-watermark-line pm-watermark-high" style="left: 78%" title="High 32 KiB"></span>
            </div>
          </div>

          <TransitionGroup name="pm-lane-move" tag="ul" class="pm-queue-list">
            <li
              v-for="(item, idx) in dualLaneOrder"
              :key="item.id"
              class="pm-queue-item"
              :data-lane="item.lane"
            >
              <span class="pm-q-idx">#{{ idx + 1 }}</span>
              <span class="pm-q-label">{{ item.label }}</span>
              <span class="pm-q-size">{{ item.sizeLabel }}</span>
            </li>
          </TransitionGroup>
        </section>
      </div>

      <div class="pm-dl-foot">
        <template v-if="isEn">
          <span><strong>Small Control Frame Relaxation</strong>: Control frames ≤ 4096 B are allowed up to 64 KiB (2× High Watermark).</span>
          <span><strong>Heartbeat Drain Protection</strong>: While bulk payloads drain forward, missed pings cap at 2 degraded ticks instead of triggering 8-miss reconnect loops.</span>
        </template>
        <template v-else>
          <span><strong>小控制帧放宽策略</strong>：≤ 4096 B 控制帧允许控制面缓冲上限放宽至 64 KiB (2× High Watermark)。</span>
          <span><strong>Heartbeat Drain 保护</strong>：大块发送持续排空期间，连续未回包封顶 2 次降级而不误触发 8 次断连重建。</span>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-dl-inner {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.pm-dl-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.pm-dl-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-dl-sub {
  margin: 6px 0 0;
  font-size: 0.88rem;
  color: var(--pm-text-muted);
}

.pm-dl-sub code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.85em;
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--pm-cyan-bright);
}

.pm-dl-actions {
  display: inline-flex;
  gap: 10px;
  flex-wrap: wrap;
}

.pm-lane-panel {
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 14px;
  padding: 16px;
  background: rgba(6, 7, 11, 0.88);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pm-lane-good {
  border-color: rgba(251, 191, 36, 0.42);
  box-shadow: inset 0 1px 0 rgba(251, 191, 36, 0.14), 0 0 32px rgba(245, 158, 11, 0.06);
}

.pm-lane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.pm-lane-name {
  font-weight: 700;
  font-size: 0.96rem;
  color: var(--pm-text-strong);
}

.pm-lane-state {
  font-size: 0.76rem;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  color: var(--pm-text-muted);
}

.pm-lane-state[data-kind='warn'] {
  color: var(--pm-danger);
  background: var(--pm-danger-bg);
  border-color: rgba(251, 113, 133, 0.5);
}

.pm-lane-state[data-kind='info'] {
  color: var(--pm-gold);
  background: var(--pm-gold-soft);
  border-color: rgba(251, 191, 36, 0.5);
}

.pm-lane-state[data-kind='ok'] {
  color: var(--pm-ok);
  background: var(--pm-ok-bg);
  border-color: rgba(52, 211, 153, 0.5);
}

.pm-gauge-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.07);
}

.pm-gauge-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.74rem;
  color: var(--pm-text-muted);
  flex-wrap: wrap;
}

.pm-gauge-metric {
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
  color: var(--pm-text-body);
}

.pm-gauge-metric.is-warn {
  color: var(--pm-danger);
}

.pm-gauge-metric.is-ok {
  color: var(--pm-ok);
}

.pm-gauge-track {
  position: relative;
  height: 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  overflow: hidden;
}

.pm-gauge-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.52s cubic-bezier(0.22, 1, 0.36, 1);
}

@media (prefers-reduced-motion: reduce) {
  .pm-gauge-fill {
    transition: none;
  }
}

.pm-gauge-fill-warn {
  background: linear-gradient(90deg, #f59e0b, #fb7185);
}

.pm-gauge-fill-ok {
  background: linear-gradient(90deg, #38bdf8, #34d399);
}

.pm-watermark-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: rgba(255, 255, 255, 0.45);
}

.pm-watermark-high {
  background: rgba(251, 191, 36, 0.8);
}

.pm-queue-list {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pm-queue-item {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(14, 17, 26, 0.88);
  font-size: 0.82rem;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.pm-queue-item[data-lane='high'] {
  border-color: rgba(251, 191, 36, 0.5);
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(56, 189, 248, 0.08));
  box-shadow: 0 4px 16px rgba(245, 158, 11, 0.12);
}

.pm-queue-item[data-delayed='true'] {
  border-color: rgba(251, 113, 133, 0.55);
  background: var(--pm-danger-bg);
  box-shadow: 0 4px 16px rgba(251, 113, 133, 0.14);
}

@media (prefers-reduced-motion: no-preference) {
  .pm-lane-move-move {
    transition: transform 0.42s cubic-bezier(0.22, 1, 0.36, 1);
  }
}

.pm-q-idx {
  font-family: var(--vp-font-family-mono);
  font-weight: 700;
  color: var(--pm-text-muted);
}

.pm-q-label {
  font-family: var(--vp-font-family-mono);
  font-weight: 600;
  color: var(--pm-text-strong);
  overflow-wrap: anywhere;
}

.pm-q-size {
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  color: var(--pm-cyan-bright);
}

.pm-dl-foot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px dashed rgba(255, 255, 255, 0.1);
  font-size: 0.85rem;
  color: var(--pm-text-muted);
}

.pm-dl-foot strong {
  color: var(--pm-text-strong);
}
</style>
