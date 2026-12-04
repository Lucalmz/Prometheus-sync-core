<script setup lang="ts">
import { ref } from 'vue'

interface LayerItem {
  id: string
  badge: string
  title: string
  modules: string
  summary: string
}

const layers: LayerItem[] = [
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

const activeId = ref<string>('runtime')
</script>

<template>
  <div class="pm-hero-visual pm-card" aria-label="Prometheus Sync 四层内核架构视图">
    <div class="pm-hv-header">
      <div class="pm-hv-title-wrap">
        <span class="pm-hv-dot" aria-hidden="true"></span>
        <span class="pm-hv-title">Host-Star 同步内核栈</span>
      </div>
      <span class="pm-hv-tag">Pure TypeScript · Zero UI Coupling</span>
    </div>

    <div class="pm-hv-topology" aria-hidden="true">
      <div class="pm-node pm-node-peer">
        <span class="pm-node-role">Client A</span>
        <span class="pm-node-sub">Mobile / PWA</span>
      </div>
      <div class="pm-link">
        <span class="pm-link-line"></span>
        <span class="pm-link-label">WebRTC / VirtualDC</span>
      </div>
      <div class="pm-node pm-node-host">
        <span class="pm-node-role">Active Host</span>
        <span class="pm-node-sub">Epoch · Star Hub</span>
      </div>
      <div class="pm-link">
        <span class="pm-link-line"></span>
        <span class="pm-link-label">16 KiB CRDT Chunks</span>
      </div>
      <div class="pm-node pm-node-peer">
        <span class="pm-node-role">Client B</span>
        <span class="pm-node-sub">Standby Desktop</span>
      </div>
    </div>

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
        <p v-if="activeId === layer.id" class="pm-layer-summary">{{ layer.summary }}</p>
      </button>
    </div>
  </div>
</template>

<style scoped>
.pm-hero-visual {
  display: flex;
  flex-direction: column;
  gap: 14px;
  border: 1px solid var(--pm-border);
  box-shadow: 0 12px 32px rgba(2, 6, 23, 0.08);
}

.dark .pm-hero-visual {
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.35);
}

.pm-hv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.pm-hv-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pm-hv-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--pm-ok);
  border: 2px solid var(--pm-text-strong);
}

.pm-hv-title {
  font-weight: 700;
  font-size: 0.94rem;
  color: var(--pm-text-strong);
}

.pm-hv-tag {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  padding: 3px 8px;
  border-radius: 6px;
  background: var(--pm-accent-soft);
  color: var(--pm-accent);
  border: 1px solid var(--pm-accent);
  font-weight: 700;
}

.pm-hv-topology {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  padding: 12px;
  border-radius: 10px;
  background: var(--pm-surface);
  border: 1px solid var(--pm-border);
}

.pm-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 8px 6px;
  border-radius: 8px;
  background: var(--pm-surface-elevated);
  border: 1px solid var(--pm-border-strong);
}

.pm-node-host {
  border-width: 2px;
  border-color: var(--vp-c-brand-1);
}

.pm-node-role {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-node-sub {
  font-size: 0.7rem;
  color: var(--pm-text-muted);
}

.pm-link {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.pm-link-line {
  width: 36px;
  height: 2px;
  background: var(--vp-c-brand-1);
}

.pm-link-label {
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
  color: var(--pm-text-muted);
  white-space: nowrap;
}

.pm-hv-layers {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pm-layer-btn {
  text-align: left;
  width: 100%;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--pm-border);
  background: var(--pm-surface);
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.pm-layer-btn:hover {
  border-color: var(--vp-c-brand-1);
}

.pm-layer-btn:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.pm-layer-btn[aria-pressed='true'] {
  border-width: 2px;
  border-color: var(--vp-c-brand-1);
  background: var(--pm-surface-elevated);
}

.pm-layer-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pm-layer-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--vp-c-brand-2);
}

.dark .pm-layer-badge {
  color: var(--vp-c-brand-1);
}

.pm-layer-title {
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-layer-modules {
  margin-top: 4px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  color: var(--pm-text-muted);
}

.pm-layer-summary {
  margin: 8px 0 0;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--pm-text-strong);
}

@media (max-width: 680px) {
  .pm-hv-topology {
    grid-template-columns: 1fr;
  }
  .pm-link {
    flex-direction: row;
    justify-content: center;
  }
  .pm-link-line {
    width: 18px;
  }
}

@media (forced-colors: active) {
  .pm-layer-btn[aria-pressed='true'] {
    border: 2px solid Highlight;
  }
}
</style>
