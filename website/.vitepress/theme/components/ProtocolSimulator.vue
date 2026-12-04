<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

interface SimStep {
  label: string
  transport: string
  statusBadge: string
  statusKind: 'ok' | 'warn' | 'info'
  description: string
  wirePacket: string
}

interface SimScenario {
  id: string
  title: string
  subtitle: string
  steps: SimStep[]
}

const scenarios: SimScenario[] = [
  {
    id: 'nat_p2p',
    title: '1. 常规直连与时钟校准',
    subtitle: '双栈信令 + ECDH/SAS 门禁 + IPv6/STUN 直连 + 单调时钟校准',
    steps: [
      {
        label: 'Step 1 · 双栈加密信令发现',
        transport: 'MQTT Failover + LAN WS',
        statusBadge: 'connecting · 探测主节点',
        statusKind: 'info',
        description:
          '客户端通过 PBKDF2 派生 HMAC-SHA256 密钥签名 client_hello，经公共 MQTT（EMQX/HiveMQ/Mosquitto）与局域网 WS (/ws/signal/{room}) 双发探测。',
        wirePacket: JSON.stringify(
          {
            type: 'client_hello',
            sender: 'sp27-1796398-k9a2',
            timestamp: 1796398120400,
            nonce: 'f4b891c3a012',
            signature: 'hmac_sha256_hex...'
          },
          null,
          2
        )
      },
      {
        label: 'Step 2 · ECDH 密钥交换 + SAS 门禁',
        transport: 'Signaling Envelope (HMAC + NonceLRU)',
        statusBadge: 'PENDING_VERIFICATION · 业务帧入队挂起',
        statusKind: 'warn',
        description:
          '双方交换 P-256 ECDH 公钥并验证可选后端 Ticket。首次连接的对端进入 PENDING_VERIFICATION，生成 SAS 指纹供人工核对，确认前拦截一切业务消息。',
        wirePacket: JSON.stringify(
          {
            type: 'key_exchange',
            ecdhPublicKey: '04a9f1...e82b',
            ticket: 'eyJhbGciOiJIUzI1NiJ9...',
            sasFingerprint: '842-910'
          },
          null,
          2
        )
      },
      {
        label: 'Step 3 · ICE 优先级直连与 RTT 时钟校准',
        transport: 'nat_p2p / ipv6_p2p (SCTP DataChannel)',
        statusBadge: 'connected · 时钟与 CRDT 同步活跃',
        statusKind: 'ok',
        description:
          'iceCandidateOptimizer 保留代理降权与国内直连/IPv6 优先级。通道打开后立刻执行多轮 CLOCK_SYNC_REQ/RES 校准单调时钟，随后启动 TinyBase CRDT 增量同步。',
        wirePacket: JSON.stringify(
          {
            type: 'CLOCK_SYNC_RES',
            reqId: 'clk-req-3',
            clientMonoM1: 12450.2,
            hostNow: 1796398124910,
            hostEpoch: 4
          },
          null,
          2
        )
      }
    ]
  },
  {
    id: 'virtual_tunnel',
    title: '2. UDP 封锁降级虚拟隧道',
    subtitle: '赛场防火墙阻断 P2P 时无感切 AES-256-GCM 虚拟信道，恢复后热切回',
    steps: [
      {
        label: 'Step 1 · 原生 ICE 打洞超时',
        transport: 'STUN / TURN Timeout',
        statusBadge: 'degraded · 启动 VirtualDataChannel',
        statusKind: 'warn',
        description:
          '严苛校园网/赛场 Wi-Fi 拦截 UDP 且无可用 TURN 时，clientVirtualFallback 在超时后自动打开基于信令通路的虚拟信道，业务无需报错退出。',
        wirePacket: JSON.stringify(
          {
            vdc: 'open',
            sessionId: 'cli-8f2a',
            cipher: 'AES-256-GCM (HKDF from ECDH)'
          },
          null,
          2
        )
      },
      {
        label: 'Step 2 · 密文隧道承载 CRDT 分片',
        transport: 'VirtualDataChannel (Encrypted Relay)',
        statusBadge: 'connected (Virtual Tunnel) · 业务连续',
        statusKind: 'ok',
        description:
          '所有 CRDT_SYNC_MSG 与业务消息经 ECDH 派生 AES-256-GCM 密钥加密为 { encrypted, clientSessionId } 经信令中继穿透传输。',
        wirePacket: JSON.stringify(
          {
            encrypted: 'ivBase64.ciphertextWithTagBase64...',
            clientSessionId: 'cli-8f2a',
            sender: 'sp27-1796398-m3p1'
          },
          null,
          2
        )
      },
      {
        label: 'Step 3 · 后台静默升级与热切回',
        transport: 'nat_p2p (startDrain 5000ms / 1000ms)',
        statusBadge: 'connected (Native SCTP) · 零丢包切换',
        statusKind: 'ok',
        description:
          'clientSilentUpgrade 在网络好转后悄悄重建原生 PeerConnection。就绪后触发 startDrain(5000, 1000) 清空虚拟隧道在途帧并无感切换回原生高速通道。',
        wirePacket: JSON.stringify(
          {
            transition: 'drainingVirtualDc -> nativeDataChannel',
            drainTimeoutMs: 5000,
            checkIntervalMs: 1000,
            droppedMessages: 0
          },
          null,
          2
        )
      }
    ]
  },
  {
    id: 'host_election',
    title: '3. 主备选举与 Epoch 防脑裂',
    subtitle: 'Host 退场或双主冲突时，按全序仲裁 + Retained 信标防旧主复活覆盖',
    steps: [
      {
        label: 'Step 1 · 探测窗口与老主退场',
        transport: 'Signaling + Retained Epoch Beacon',
        statusBadge: 'waiting · 1500ms host_probe 窗口',
        statusKind: 'info',
        description:
          'Host 主动离线会广播 HOST_LEAVING；桌面候选节点启动时强制进入 1500ms host_probe + host_discovery 探测窗口，读取 MQTT Retained epoch_beacon 知晓历史最高 Epoch。',
        wirePacket: JSON.stringify(
          {
            type: 'HOST_LEAVING',
            hostSessionId: 'host-s1',
            deviceId: 'dev-desktop-01'
          },
          null,
          2
        )
      },
      {
        label: 'Step 2 · 全序仲裁压制冲突主机',
        transport: 'compareHostAuthority(a, b)',
        statusBadge: 'epoch_superseded · 确定性降级 Standby',
        statusKind: 'warn',
        description:
          '若出现两台桌面端同时宣称 Host，compareHostAuthority 按 (1) hostEpoch 大者胜、(2) sessionId 字典序小者胜、(3) deviceId 字典序小者胜 裁决，落败方自动退为 Standby。',
        wirePacket: JSON.stringify(
          {
            winner: { hostEpoch: 5, sessionId: 'host-a2' },
            loser: { hostEpoch: 4, sessionId: 'host-z9' },
            action: 'demote loser -> standby'
          },
          null,
          2
        )
      },
      {
        label: 'Step 3 · 发布新任期保留信标',
        transport: 'MQTT retain: true, qos: 1',
        statusBadge: 'connected (Host Epoch #5) · 防回滚锁定',
        statusKind: 'ok',
        description:
          '新 Host 递增 hostEpoch 并发布 Retained epoch_beacon（绕过 15 分钟 Nonce 窗口，仅校 HMAC）。即使断网很久的旧 Host 重新上线，也会被高 Epoch 立即压制。',
        wirePacket: JSON.stringify(
          {
            type: 'epoch_beacon',
            inviteCode: 'FTC2026',
            hostEpoch: 5,
            hostSessionId: 'host-a2',
            authoritativeEventId: 'uuid-event-991'
          },
          null,
          2
        )
      }
    ]
  },
  {
    id: 'hlc_guard',
    title: '4. 异常系统时钟拦截与纠正',
    subtitle: '防止平板时间快一天把正确数据“未来锁定”，守护 TinyBase LWW 公平性',
    steps: [
      {
        label: 'Step 1 · 入站 HLC 物理时间扫描',
        transport: 'hlcGuard.scanSyncMessageBody',
        statusBadge: 'skew_detected · 超出 MAX_CLOCK_SKEW_MS (300s)',
        statusKind: 'warn',
        description:
          '在 MergeableStore 合并入站 CRDT_SYNC_MSG 前，hlcGuard 递归解码 TinyBase HLC Stamp，发现对端时间戳领先校准时钟 +24 小时（超过 300,000ms 上限）。',
        wirePacket: JSON.stringify(
          {
            senderPeerId: 'client-tablet-07',
            maxIncomingPt: 1796484520000,
            calibratedNow: 1796398120000,
            skewMs: 86400000,
            thresholdMs: 300000
          },
          null,
          2
        )
      },
      {
        label: 'Step 2 · 拒绝污染并触发强制重锚',
        transport: 'FORCE_CLOCK_RESYNC (High Priority Lane)',
        statusBadge: 'protected · 坏帧已隔离 + 下发重校准',
        statusKind: 'ok',
        description:
          'Host 拒绝合并该异常 HLC 分支避免污染全局 LWW，并通过高优先级通道发送 FORCE_CLOCK_RESYNC 强制客户端重置单调时钟锚点。',
        wirePacket: JSON.stringify(
          {
            type: 'FORCE_CLOCK_RESYNC',
            reason: 'hlc_future_skew_exceeded',
            hostNow: 1796398120512,
            hostEpoch: 5
          },
          null,
          2
        )
      }
    ]
  }
]

const activeScenarioId = ref<string>(scenarios[0].id)
const activeStepIdx = ref<number>(0)
const tabRefs = ref<HTMLButtonElement[]>([])

const activeScenario = computed<SimScenario>(
  () => scenarios.find((s) => s.id === activeScenarioId.value) ?? scenarios[0]
)

const activeStep = computed<SimStep>(
  () => activeScenario.value.steps[activeStepIdx.value] ?? activeScenario.value.steps[0]
)

function selectScenario(id: string): void {
  activeScenarioId.value = id
  activeStepIdx.value = 0
}

function onTabKeyDown(event: KeyboardEvent, index: number): void {
  let nextIdx = index
  if (event.key === 'ArrowRight') nextIdx = (index + 1) % scenarios.length
  else if (event.key === 'ArrowLeft') nextIdx = (index - 1 + scenarios.length) % scenarios.length
  else if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = scenarios.length - 1
  else return

  event.preventDefault()
  const targetScenario = scenarios[nextIdx]
  selectScenario(targetScenario.id)
  nextTick(() => {
    const btn = tabRefs.value[nextIdx]
    btn?.focus()
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

function prevStep(): void {
  if (activeStepIdx.value > 0) activeStepIdx.value -= 1
}

function nextStep(): void {
  if (activeStepIdx.value < activeScenario.value.steps.length - 1) activeStepIdx.value += 1
}
</script>

<template>
  <div class="pm-sim-shell">
    <div
      class="pm-tablist"
      role="tablist"
      aria-label="同步内核核心容错场景演示"
    >
      <button
        v-for="(scenario, idx) in scenarios"
        :key="scenario.id"
        :ref="(el) => { if (el) tabRefs[idx] = el as HTMLButtonElement }"
        type="button"
        role="tab"
        class="pm-tab"
        :id="`sim-tab-${scenario.id}`"
        :aria-selected="activeScenarioId === scenario.id"
        :tabindex="activeScenarioId === scenario.id ? 0 : -1"
        @click="selectScenario(scenario.id)"
        @keydown="onTabKeyDown($event, idx)"
      >
        {{ scenario.title }}
      </button>
    </div>

    <div
      role="tabpanel"
      :aria-labelledby="`sim-tab-${activeScenario.id}`"
      tabindex="0"
      class="pm-tabpanel-outer"
    >
      <div class="pm-panel-body pm-card">
        <div class="pm-panel-top">
          <div>
            <h3 class="pm-panel-title">{{ activeScenario.title }}</h3>
            <p class="pm-panel-sub">{{ activeScenario.subtitle }}</p>
          </div>
          <div class="pm-step-controls" aria-label="步骤切换">
            <button
              type="button"
              class="pm-btn"
              :disabled="activeStepIdx === 0"
              @click="prevStep"
            >
              上一步
            </button>
            <span class="pm-step-counter" aria-live="polite">
              步骤 {{ activeStepIdx + 1 }} / {{ activeScenario.steps.length }}
            </span>
            <button
              type="button"
              class="pm-btn pm-btn-primary"
              :disabled="activeStepIdx === activeScenario.steps.length - 1"
              @click="nextStep"
            >
              下一步
            </button>
          </div>
        </div>

        <div class="pm-step-dots" role="group" aria-label="快速跳转步骤">
          <button
            v-for="(step, sIdx) in activeScenario.steps"
            :key="step.label"
            type="button"
            class="pm-step-chip"
            :aria-pressed="activeStepIdx === sIdx"
            @click="activeStepIdx = sIdx"
          >
            {{ step.label }}
          </button>
        </div>

        <div class="pm-sim-stage">
          <div class="pm-sim-explain">
            <div class="pm-sim-badges">
              <span class="pm-status-badge" :data-kind="activeStep.statusKind">
                <span aria-hidden="true">{{ activeStep.statusKind === 'ok' ? '●' : activeStep.statusKind === 'warn' ? '▲' : '◆' }}</span>
                <span>{{ activeStep.statusBadge }}</span>
              </span>
              <span class="pm-transport-badge">信道：{{ activeStep.transport }}</span>
            </div>
            <p class="pm-sim-desc">{{ activeStep.description }}</p>
          </div>

          <div class="pm-wire-box">
            <div class="pm-wire-head">实际协议载荷示例 (Wire Frame)</div>
            <pre class="pm-wire-pre"><code>{{ activeStep.wirePacket }}</code></pre>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-sim-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pm-tablist {
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 4px;
  border-bottom: 1px solid var(--pm-border);
  scroll-snap-type: inline proximity;
  padding-bottom: 2px;
}

.pm-tab {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  padding: 10px 16px;
  border: none;
  background: transparent;
  color: var(--pm-text-muted);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pm-tab:hover {
  color: var(--pm-text-strong);
}

.pm-tab:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: -2px;
  border-radius: 6px;
}

.pm-tab[aria-selected='true'] {
  color: var(--vp-c-brand-2);
}

.dark .pm-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.pm-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 8px -2px 8px;
  border-block-end: 3px solid var(--vp-c-brand-1);
}

.pm-tabpanel-outer:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
  border-radius: 14px;
}

.pm-panel-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.pm-panel-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.pm-panel-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-panel-sub {
  margin: 4px 0 0;
  font-size: 0.9rem;
  color: var(--pm-text-muted);
}

.pm-step-controls {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.pm-step-controls .pm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pm-step-counter {
  font-family: var(--vp-font-family-mono);
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-step-dots {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pm-step-chip {
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--pm-border);
  background: var(--pm-surface);
  color: var(--pm-text-muted);
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
}

.pm-step-chip[aria-pressed='true'] {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
  color: var(--pm-text-strong);
}

.pm-step-chip:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.pm-sim-stage {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 18px;
  align-items: stretch;
}

.pm-sim-explain {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: 12px;
  background: var(--pm-surface);
  border: 1px solid var(--pm-border);
}

.pm-sim-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.pm-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
  border: 1px solid currentColor;
}

.pm-status-badge[data-kind='ok'] {
  color: var(--pm-ok);
  background: var(--pm-ok-bg);
}

.pm-status-badge[data-kind='warn'] {
  color: var(--pm-warn);
  background: var(--pm-warn-bg);
}

.pm-status-badge[data-kind='info'] {
  color: var(--vp-c-brand-2);
  background: var(--vp-c-brand-soft);
}

.dark .pm-status-badge[data-kind='info'] {
  color: var(--vp-c-brand-1);
}

.pm-transport-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--pm-border-strong);
  color: var(--pm-text-strong);
  background: var(--pm-surface-elevated);
}

.pm-sim-desc {
  margin: 0;
  font-size: 0.94rem;
  line-height: 1.68;
  color: var(--pm-text-strong);
}

.pm-wire-box {
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--pm-border-strong);
  background: var(--pm-code-bg);
}

.pm-wire-head {
  padding: 8px 14px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  font-weight: 700;
  color: #94a3b8;
  border-bottom: 1px solid rgba(148, 163, 184, 0.25);
}

.pm-wire-pre {
  margin: 0;
  padding: 14px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.82rem;
  line-height: 1.55;
  color: var(--pm-code-fg);
}

@media (max-width: 860px) {
  .pm-sim-stage {
    grid-template-columns: 1fr;
  }
}

@media (forced-colors: active) {
  .pm-tab[aria-selected='true']::after {
    border-block-end-color: Highlight;
  }
}
</style>
