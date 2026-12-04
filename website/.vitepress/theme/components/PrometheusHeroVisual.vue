<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useCardSpotlight } from '../utils/spotlight'
import { useIsEn } from '../utils/i18n'

interface LayerItem {
  id: 'runtime' | 'crdt' | 'transport' | 'signaling'
  badge: string
  title: string
  modules: string
  summary: string
}

const isEn = useIsEn()

const layers = computed<LayerItem[]>(() =>
  isEn.value
    ? [
        {
          id: 'runtime',
          badge: 'L4 · Host Boundary',
          title: 'Ports & Adapters + Room Runtime',
          modules: 'useSyncRoomRuntime · SyncHostAdapters · SyncNamespaceConfig',
          summary:
            'Exposes a unified lifecycle to any frontend framework with zero Vue/Pinia coupling, isolating MQTT topics and storage keys via namespace configuration.'
        },
        {
          id: 'crdt',
          badge: 'L3 · State & Clock',
          title: 'TinyBase CRDT + Calibrated Monotonic Clock',
          modules: 'crdtStore · crdtPersistence · hlcGuard · CalibratedMonotonicClock',
          summary:
            'Calibrates wall clock via performance.now() deltas to neutralize device clock drift, pairing 16 KiB safe chunking with IndexedDB and debounced HTTP snapshots.'
        },
        {
          id: 'transport',
          badge: 'L2 · Transport & Security',
          title: 'WebRTC + ECDH/SAS + VirtualDataChannel',
          modules: 'peerManager · sasManager · DataChannelSender · virtualDataChannel',
          summary:
            'P-256 ECDH key exchange with SAS verification gate; dual-lane priority preemption for heartbeats; automatic AES-GCM virtual tunnel fallback when UDP is blocked.'
        },
        {
          id: 'signaling',
          badge: 'L1 · Signaling & Arbitration',
          title: 'Dual-Stack MQTT / LAN WS + Epoch Fencing',
          modules: 'SignalingChannel · hostElection · epochStore · iceCandidateOptimizer',
          summary:
            'EMQX / HiveMQ / Mosquitto failover paired with LAN WS bridging, deterministic total-order host election, and retained epoch beacons against split-brain.'
        }
      ]
    : [
        {
          id: 'runtime',
          badge: 'L4 · 宿主边界',
          title: 'Ports & Adapters + Room Runtime',
          modules: 'useSyncRoomRuntime · SyncHostAdapters · SyncNamespaceConfig',
          summary: '向任意前端框架暴露统一生命周期；零 Vue / Pinia 依赖，通过命名空间配置隔离 Topic 与本地存储键。'
        },
        {
          id: 'crdt',
          badge: 'L3 · 状态与时间',
          title: 'TinyBase CRDT + 单调校准时钟',
          modules: 'crdtStore · crdtPersistence · hlcGuard · CalibratedMonotonicClock',
          summary: '基于 performance.now() 校准物理时间防手机系统时间漂移，16 KiB 安全分片 + IndexedDB 与 HTTP 防抖快照。'
        },
        {
          id: 'transport',
          badge: 'L2 · 传输与安全',
          title: 'WebRTC + ECDH/SAS + VirtualDataChannel',
          modules: 'peerManager · sasManager · DataChannelSender · virtualDataChannel',
          summary: 'P-256 ECDH 密钥交换与 SAS 验证码门禁；双车道优先级抢占心跳；UDP 堵死时自动走 AES-GCM 虚拟隧道。'
        },
        {
          id: 'signaling',
          badge: 'L1 · 信令与仲裁',
          title: 'MQTT / LAN WS 双栈 + Epoch Fencing',
          modules: 'SignalingChannel · hostElection · epochStore · iceCandidateOptimizer',
          summary: 'EMQX / HiveMQ / Mosquitto Failover 与局域网 WS 伴随桥接；确定性全序主机仲裁与保留信标防脑裂。'
        }
      ]
)

const cardRef = ref<HTMLElement | null>(null)
const activeId = ref<LayerItem['id']>('runtime')
const streamPaused = ref(false)

useCardSpotlight(cardRef)

onMounted(() => {
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    streamPaused.value = true
  }
})

function toggleStream(): void {
  streamPaused.value = !streamPaused.value
}
</script>

<template>
  <div
    ref="cardRef"
    class="pm-hero-visual pm-card pm-spotlight-card"
    :class="{ 'is-paused': streamPaused }"
    :aria-label="isEn ? 'Prometheus Sync 4-Layer Kernel Architecture View' : 'Prometheus Sync 四层内核架构视图'"
  >
    <div class="pm-spotlight-layer" aria-hidden="true"></div>

    <div class="pm-spotlight-content pm-hv-inner">
      <div class="pm-hv-header">
        <div class="pm-hv-title-wrap">
          <span class="pm-hv-dot" aria-hidden="true"></span>
          <span class="pm-hv-title">{{ isEn ? 'Host-Star Live Sync Kernel' : 'Host-Star 实时同步内核栈' }}</span>
        </div>
        <div class="pm-hv-header-right">
          <span class="pm-hv-tag">Zero UI Coupling</span>
          <button type="button" class="pm-hv-flow-btn" @click="toggleStream">
            {{
              streamPaused
                ? isEn
                  ? 'Play Flow'
                  : '播放拓扑流'
                : isEn
                  ? 'Pause Flow'
                  : '暂停拓扑流'
            }}
          </button>
        </div>
      </div>

      <!-- Animated Telemetry Topology Diagram -->
      <div class="pm-hv-topology" :data-focus="activeId" aria-hidden="true">
        <svg class="pm-topo-svg" viewBox="0 0 460 116" fill="none">
          <defs>
            <filter id="pm-glow-gold" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <path
            d="M 76 58 Q 130 22 184 54"
            class="pm-conduit-rail"
            :class="{ 'is-highlight': activeId === 'signaling' || activeId === 'transport' }"
          />
          <path
            d="M 76 58 Q 130 94 184 62"
            class="pm-conduit-rail pm-conduit-cyan"
            :class="{ 'is-highlight': activeId === 'crdt' || activeId === 'transport' }"
          />
          <path
            d="M 276 54 Q 330 22 384 58"
            class="pm-conduit-rail"
            :class="{ 'is-highlight': activeId === 'signaling' || activeId === 'runtime' }"
          />
          <path
            d="M 276 62 Q 330 94 384 58"
            class="pm-conduit-rail pm-conduit-cyan"
            :class="{ 'is-highlight': activeId === 'crdt' || activeId === 'runtime' }"
          />

          <circle r="3.2" fill="#fbbf24" filter="url(#pm-glow-gold)" class="pm-packet pm-packet-a" />
          <circle r="3.2" fill="#38bdf8" filter="url(#pm-glow-gold)" class="pm-packet pm-packet-b" />
          <circle r="3" fill="#67e8f9" filter="url(#pm-glow-gold)" class="pm-packet pm-packet-c" />
          <circle r="2.8" fill="#34d399" filter="url(#pm-glow-gold)" class="pm-packet pm-packet-d" />

          <g transform="translate(12, 28)">
            <rect width="84" height="60" rx="12" class="pm-svg-node" />
            <circle cx="15" cy="17" r="3" fill="#38bdf8" />
            <text x="24" y="21" class="pm-svg-title">Client A</text>
            <text x="14" y="38" class="pm-svg-sub">Mobile PWA</text>
            <text x="14" y="50" class="pm-svg-mono">ECDH · SAS</text>
          </g>

          <g transform="translate(168, 16)">
            <rect
              x="-6"
              y="-6"
              width="136"
              height="96"
              rx="18"
              class="pm-svg-halo"
              :class="{ 'is-active': activeId === 'signaling' || activeId === 'runtime' }"
            />
            <rect width="124" height="84" rx="14" class="pm-svg-node pm-svg-host" />
            <circle cx="16" cy="19" r="3.5" fill="#fbbf24" />
            <text x="26" y="23" class="pm-svg-title pm-svg-title-gold">Active Host</text>
            <text x="14" y="42" class="pm-svg-sub">Epoch #5 · Star Hub</text>
            <rect x="14" y="52" width="96" height="20" rx="6" fill="rgba(251, 191, 36, 0.1)" stroke="rgba(251, 191, 36, 0.35)" />
            <text x="62" y="65" text-anchor="middle" class="pm-svg-badge">CRDT + Clock</text>
          </g>

          <g transform="translate(364, 28)">
            <rect width="84" height="60" rx="12" class="pm-svg-node" />
            <circle cx="15" cy="17" r="3" fill="#34d399" />
            <text x="24" y="21" class="pm-svg-title">Client B</text>
            <text x="14" y="38" class="pm-svg-sub">Standby Node</text>
            <text x="14" y="50" class="pm-svg-mono">16 KiB Chunks</text>
          </g>
        </svg>

        <div class="pm-topo-legend">
          <span class="pm-legend-item">
            <i class="pm-dot-gold"></i>
            {{ isEn ? 'Signaling / Heartbeat Control' : '信令 / 心跳控制面' }}
          </span>
          <span class="pm-legend-item">
            <i class="pm-dot-cyan"></i>
            {{ isEn ? '16 KiB CRDT Chunk Lane' : '16 KiB CRDT 分片通道' }}
          </span>
          <span class="pm-legend-item">
            <i class="pm-dot-emerald"></i>
            {{ isEn ? 'Epoch Fencing Lock' : 'Epoch Fencing 锁定' }}
          </span>
        </div>
      </div>

      <!-- Interactive 4-Layer Kernel Stack -->
      <div class="pm-hv-layers">
        <button
          v-for="layer in layers"
          :key="layer.id"
          type="button"
          class="pm-layer-btn"
          :aria-pressed="activeId === layer.id"
          @click="activeId = layer.id"
        >
          <div class="pm-layer-top">
            <span class="pm-layer-badge">{{ layer.badge }}</span>
            <span class="pm-layer-title">{{ layer.title }}</span>
          </div>
          <div class="pm-layer-modules">{{ layer.modules }}</div>
          <div class="pm-layer-collapse" :data-open="activeId === layer.id ? 'true' : 'false'">
            <div class="pm-layer-collapse-inner">
              <p class="pm-layer-summary">{{ layer.summary }}</p>
            </div>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-hero-visual {
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.09),
    0 24px 64px rgba(0, 0, 0, 0.72),
    0 0 42px rgba(245, 158, 11, 0.06);
}

.pm-hv-inner {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pm-hv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.pm-hv-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pm-hv-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--pm-ok);
  box-shadow: 0 0 10px rgba(52, 211, 153, 0.8);
}

.pm-hv-title {
  font-weight: 700;
  font-size: 0.94rem;
  color: var(--pm-text-strong);
}

.pm-hv-header-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pm-hv-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--pm-gold-soft);
  color: var(--pm-gold);
  border: 1px solid rgba(251, 191, 36, 0.36);
  font-weight: 700;
}

.pm-hv-flow-btn {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.34);
  background: rgba(255, 255, 255, 0.04);
  color: var(--pm-text-body);
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.pm-hv-flow-btn:hover {
  border-color: var(--pm-cyan);
  color: var(--pm-cyan-bright);
  background: rgba(56, 189, 248, 0.08);
}

.pm-hv-flow-btn:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
}

.pm-hv-topology {
  padding: 12px;
  border-radius: 12px;
  background: radial-gradient(circle at 50% 45%, rgba(251, 191, 36, 0.06), rgba(3, 4, 7, 0.95) 75%);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.pm-topo-svg {
  width: 100%;
  height: auto;
  display: block;
}

.pm-conduit-rail {
  stroke: rgba(251, 191, 36, 0.34);
  stroke-width: 1.6;
  stroke-dasharray: 4 4;
  transition: stroke 0.25s ease, stroke-width 0.25s ease;
}

.pm-conduit-cyan {
  stroke: rgba(56, 189, 248, 0.34);
}

.pm-conduit-rail.is-highlight {
  stroke-width: 2.2;
  stroke: rgba(251, 191, 36, 0.85);
}

.pm-conduit-cyan.is-highlight {
  stroke: rgba(103, 232, 249, 0.85);
}

.pm-svg-node {
  fill: #0b0d14;
  stroke: rgba(148, 163, 184, 0.32);
  stroke-width: 1.2;
}

.pm-svg-host {
  fill: #0d1019;
  stroke: rgba(251, 191, 36, 0.65);
  stroke-width: 1.6;
}

.pm-svg-halo {
  fill: none;
  stroke: rgba(251, 191, 36, 0.24);
  stroke-width: 1.2;
}

.pm-svg-halo.is-active {
  stroke: rgba(251, 191, 36, 0.45);
}

.pm-svg-title {
  font-size: 11px;
  font-weight: 700;
  fill: #f8fafc;
}

.pm-svg-title-gold {
  fill: #fcd34d;
}

.pm-svg-sub {
  font-size: 9.5px;
  fill: #94a3b8;
}

.pm-svg-mono {
  font-family: var(--vp-font-family-mono);
  font-size: 8.5px;
  fill: #67e8f9;
}

.pm-svg-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 9px;
  font-weight: 700;
  fill: #fbbf24;
}

.pm-packet {
  offset-rotate: 0deg;
  opacity: 0;
}

.pm-packet-a {
  offset-path: path('M 76 58 Q 130 22 184 54');
}

.pm-packet-b {
  offset-path: path('M 76 58 Q 130 94 184 62');
}

.pm-packet-c {
  offset-path: path('M 276 62 Q 330 94 384 58');
}

.pm-packet-d {
  offset-path: path('M 384 58 Q 330 22 276 54');
}

@media (prefers-reduced-motion: no-preference) {
  .pm-hero-visual:not(.is-paused) .pm-packet-a {
    animation: pm-packet-flow 2.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }

  .pm-hero-visual:not(.is-paused) .pm-packet-b {
    animation: pm-packet-flow 2.8s cubic-bezier(0.4, 0, 0.2, 1) 0.7s infinite;
  }

  .pm-hero-visual:not(.is-paused) .pm-packet-c {
    animation: pm-packet-flow 2.6s cubic-bezier(0.4, 0, 0.2, 1) 0.3s infinite;
  }

  .pm-hero-visual:not(.is-paused) .pm-packet-d {
    animation: pm-packet-flow 3.1s cubic-bezier(0.4, 0, 0.2, 1) 1.2s infinite;
  }

  .pm-hero-visual:not(.is-paused) .pm-svg-halo {
    animation: pm-halo-breathe 3.2s ease-in-out infinite;
  }

  .pm-hero-visual:not(.is-paused) .pm-hv-dot {
    animation: pm-dot-pulse 2.2s ease-in-out infinite;
  }
}

@keyframes pm-packet-flow {
  0% {
    offset-distance: 0%;
    opacity: 0;
  }
  15% {
    opacity: 1;
  }
  85% {
    opacity: 1;
  }
  100% {
    offset-distance: 100%;
    opacity: 0;
  }
}

@keyframes pm-halo-breathe {
  0%,
  100% {
    opacity: 0.45;
  }
  50% {
    opacity: 1;
  }
}

@keyframes pm-dot-pulse {
  0%,
  100% {
    opacity: 0.75;
    transform: scale(1);
  }
  50% {
    opacity: 1;
    transform: scale(1.22);
  }
}

.pm-topo-legend {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 14px;
  font-size: 0.72rem;
  color: var(--pm-text-muted);
}

.pm-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pm-dot-gold,
.pm-dot-cyan,
.pm-dot-emerald {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}

.pm-dot-gold {
  background: var(--pm-gold);
}
.pm-dot-cyan {
  background: var(--pm-cyan);
}
.pm-dot-emerald {
  background: var(--pm-ok);
}

.pm-hv-layers {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pm-layer-btn {
  text-align: left;
  width: 100%;
  padding: 11px 13px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(8, 10, 16, 0.78);
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease,
    box-shadow 0.2s ease,
    scale 0.14s ease-out;
}

.pm-layer-btn:hover {
  border-color: rgba(56, 189, 248, 0.48);
  background: rgba(15, 19, 30, 0.92);
}

.pm-layer-btn:active {
  scale: 0.992;
}

.pm-layer-btn:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
}

.pm-layer-btn[aria-pressed='true'] {
  border-color: rgba(251, 191, 36, 0.65);
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.12), rgba(14, 17, 26, 0.96));
  box-shadow: inset 3px 0 0 var(--pm-gold), 0 8px 24px rgba(0, 0, 0, 0.45);
}

.pm-layer-top {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.pm-layer-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(56, 189, 248, 0.12);
  color: var(--pm-cyan-bright);
  border: 1px solid rgba(56, 189, 248, 0.25);
}

.pm-layer-btn[aria-pressed='true'] .pm-layer-badge {
  background: rgba(251, 191, 36, 0.15);
  color: var(--pm-gold-bright);
  border-color: rgba(251, 191, 36, 0.4);
}

.pm-layer-title {
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-layer-modules {
  margin-top: 5px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.73rem;
  color: var(--pm-text-muted);
}

.pm-layer-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
}

.pm-layer-collapse[data-open='true'] {
  grid-template-rows: 1fr;
  opacity: 1;
}

.pm-layer-collapse-inner {
  overflow: hidden;
}

.pm-layer-summary {
  margin: 8px 0 0;
  padding-top: 8px;
  border-top: 1px dashed rgba(255, 255, 255, 0.08);
  font-size: 0.83rem;
  line-height: 1.56;
  color: var(--pm-text-body);
}

@media (forced-colors: active) {
  .pm-layer-btn[aria-pressed='true'] {
    border: 2px solid Highlight;
  }
}
</style>
