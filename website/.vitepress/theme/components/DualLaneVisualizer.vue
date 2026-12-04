<script setup lang="ts">
import { computed, ref } from 'vue'

interface FrameItem {
  id: string
  label: string
  lane: 'high' | 'normal'
  sizeLabel: string
}

const burstActive = ref(false)
const tick = ref(0)

const singleQueueOrder = computed<FrameItem[]>(() => [
  { id: 's1', label: 'CRDT_SYNC_CHUNK #1/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's2', label: 'CRDT_SYNC_CHUNK #2/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's3', label: 'CRDT_SYNC_CHUNK #3/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's4', label: 'CRDT_SYNC_CHUNK #4/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 's5', label: 'PING (排队阻塞中)', lane: 'high', sizeLabel: '48 B' }
])

const dualLaneOrder = computed<FrameItem[]>(() => [
  { id: 'd1', label: 'PING (highQueue 抢占插队)', lane: 'high', sizeLabel: '48 B' },
  { id: 'd2', label: 'CLOCK_SYNC_RES (highQueue)', lane: 'high', sizeLabel: '112 B' },
  { id: 'd3', label: 'CRDT_SYNC_CHUNK #1/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 'd4', label: 'CRDT_SYNC_CHUNK #2/6', lane: 'normal', sizeLabel: '12 KiB' },
  { id: 'd5', label: 'CRDT_SYNC_CHUNK #3/6', lane: 'normal', sizeLabel: '12 KiB' }
])

function triggerBurst(): void {
  burstActive.value = true
  tick.value += 1
}

function resetSim(): void {
  burstActive.value = false
  tick.value = 0
}
</script>

<template>
  <div class="pm-dl-shell pm-card">
    <div class="pm-dl-header">
      <div>
        <h3 class="pm-dl-title">双车道背压流控 &amp; 12 KiB UTF-8 安全分片对比</h3>
        <p class="pm-dl-sub">
          基于 DataChannelSender (32 KiB / 16 KiB 水位线, 5000ms 超时熔断) 与 crdtChunker (16 KiB 帧上限)
        </p>
      </div>
      <div class="pm-dl-actions">
        <button type="button" class="pm-btn pm-btn-primary" @click="triggerBurst">
          模拟突发 72 KiB 快照传输
        </button>
        <button v-if="burstActive" type="button" class="pm-btn" @click="resetSim">
          重置状态
        </button>
      </div>
    </div>

    <div class="pm-grid-2">
      <section class="pm-lane-panel" aria-label="传统单队列模式">
        <div class="pm-lane-head">
          <span class="pm-lane-name">传统单 FIFO 队列</span>
          <span class="pm-lane-state" :data-kind="burstActive ? 'warn' : 'idle'">
            {{ burstActive ? '▲ 心跳被阻塞，易误触发假断连' : '待触发' }}
          </span>
        </div>
        <ul class="pm-queue-list">
          <li
            v-for="(item, idx) in singleQueueOrder"
            :key="`${item.id}-${tick}`"
            class="pm-queue-item"
            :data-lane="item.lane"
            :data-delayed="burstActive && item.lane === 'high' ? 'true' : 'false'"
          >
            <span class="pm-q-idx">#{{ idx + 1 }}</span>
            <span class="pm-q-label">{{ item.label }}</span>
            <span class="pm-q-size">{{ item.sizeLabel }}</span>
          </li>
        </ul>
      </section>

      <section class="pm-lane-panel pm-lane-good" aria-label="Prometheus 双车道优先级队列">
        <div class="pm-lane-head">
          <span class="pm-lane-name">Prometheus 双车道队列</span>
          <span class="pm-lane-state" :data-kind="burstActive ? 'ok' : 'idle'">
            {{ burstActive ? '● 控制面优先出队 + 排水期间暂缓重建' : '待触发' }}
          </span>
        </div>
        <ul class="pm-queue-list">
          <li
            v-for="(item, idx) in dualLaneOrder"
            :key="`${item.id}-${tick}`"
            class="pm-queue-item"
            :data-lane="item.lane"
          >
            <span class="pm-q-idx">#{{ idx + 1 }}</span>
            <span class="pm-q-label">{{ item.label }}</span>
            <span class="pm-q-size">{{ item.sizeLabel }}</span>
          </li>
        </ul>
      </section>
    </div>

    <div class="pm-dl-foot">
      <span><strong>小控制帧放宽策略</strong>：≤ 4096 B 控制帧允许控制面缓冲上限放宽至 64 KiB (2× High Watermark)。</span>
      <span><strong>Heartbeat Drain 保护</strong>：大块发送持续排空期间，连续未回包封顶 2 次降级而不误触发 8 次断连重建。</span>
    </div>
  </div>
</template>

<style scoped>
.pm-dl-shell {
  display: flex;
  flex-direction: column;
  gap: 18px;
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
  font-size: 1.12rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-dl-sub {
  margin: 4px 0 0;
  font-size: 0.88rem;
  color: var(--pm-text-muted);
}

.pm-dl-actions {
  display: inline-flex;
  gap: 10px;
  flex-wrap: wrap;
}

.pm-lane-panel {
  border: 1px solid var(--pm-border);
  border-radius: 12px;
  padding: 14px;
  background: var(--pm-surface);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pm-lane-good {
  border-width: 2px;
  border-color: var(--vp-c-brand-1);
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
  font-size: 0.94rem;
  color: var(--pm-text-strong);
}

.pm-lane-state {
  font-size: 0.78rem;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--pm-border-strong);
  color: var(--pm-text-muted);
}

.pm-lane-state[data-kind='warn'] {
  color: var(--pm-warn);
  background: var(--pm-warn-bg);
  border-color: var(--pm-warn);
}

.pm-lane-state[data-kind='ok'] {
  color: var(--pm-ok);
  background: var(--pm-ok-bg);
  border-color: var(--pm-ok);
}

.pm-queue-list {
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
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--pm-border);
  background: var(--pm-surface-elevated);
  font-size: 0.82rem;
}

.pm-queue-item[data-lane='high'] {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.pm-queue-item[data-delayed='true'] {
  border-color: var(--pm-danger);
  background: var(--pm-danger-bg);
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
  color: var(--pm-text-muted);
}

.pm-dl-foot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--pm-border);
  font-size: 0.85rem;
  color: var(--pm-text-muted);
}
</style>
