<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CopyCodeButton from './CopyCodeButton.vue'
import { useCardSpotlight } from '../utils/spotlight'
import { tokenizeJson } from '../utils/syntaxHighlight'
import { useIsEn } from '../utils/i18n'

interface RouteHop {
  from: string
  channel: string
  to: string
  tone: 'gold' | 'cyan' | 'emerald' | 'warn'
}

interface SimStep {
  label: string
  transport: string
  statusBadge: string
  statusKind: 'ok' | 'warn' | 'info'
  description: string
  route: RouteHop
  wirePacket: string
}

interface SimScenario {
  id: string
  title: string
  subtitle: string
  steps: SimStep[]
}

const isEn = useIsEn()

const scenarios = computed<SimScenario[]>(() =>
  isEn.value
    ? [
        {
          id: 'nat_p2p',
          title: '1. Direct P2P & Clock Calibration',
          subtitle: 'Dual-stack signaling + ECDH/SAS gate + IPv6/STUN direct + monotonic clock calibration',
          steps: [
            {
              label: 'Step 1 · Dual-Stack Encrypted Discovery',
              transport: 'MQTT Failover + LAN WS',
              statusBadge: 'connecting · Probing active host',
              statusKind: 'info',
              route: { from: 'Client A', channel: 'HMAC-SHA256 + NonceLRU', to: 'MQTT / LAN WS', tone: 'cyan' },
              description:
                'The client signs client_hello using a PBKDF2-derived HMAC-SHA256 key and probes concurrently over public MQTT (EMQX/HiveMQ/Mosquitto) and LAN WS (/ws/signal/{room}).',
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
              label: 'Step 2 · ECDH Key Exchange + SAS Gate',
              transport: 'Signaling Envelope (HMAC + NonceLRU)',
              statusBadge: 'PENDING_VERIFICATION · Payload queued',
              statusKind: 'warn',
              route: { from: 'Peer ECDH P-256', channel: 'SAS 842-910 Gate', to: 'Host Trust Store', tone: 'warn' },
              description:
                'Peers exchange P-256 ECDH public keys and optional backend tickets. First-time peers pause at PENDING_VERIFICATION with a 6-digit SAS code, isolating all business traffic until confirmed.',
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
              label: 'Step 3 · ICE Direct Path & RTT Clock Sync',
              transport: 'nat_p2p / ipv6_p2p (SCTP DataChannel)',
              statusBadge: 'connected · Clock & CRDT sync active',
              statusKind: 'ok',
              route: { from: 'Client Mono M1', channel: 'CLOCK_SYNC + CRDT SCTP', to: 'Calibrated Host', tone: 'emerald' },
              description:
                'iceCandidateOptimizer prioritizes IPv6 and direct paths while down-ranking proxy candidates. Once open, multi-round CLOCK_SYNC_REQ/RES calibrates the monotonic clock before starting TinyBase CRDT sync.',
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
          title: '2. UDP-Blocked Virtual Tunnel',
          subtitle: 'Seamless AES-256-GCM relay fallback when venue firewalls block UDP, with lossless hot cutback',
          steps: [
            {
              label: 'Step 1 · Native ICE Hole-Punching Timeout',
              transport: 'STUN / TURN Timeout',
              statusBadge: 'degraded · Opening VirtualDataChannel',
              statusKind: 'warn',
              route: { from: 'Blocked UDP', channel: 'Timeout Fallback', to: 'VirtualDC Open', tone: 'warn' },
              description:
                'When strict venue or campus Wi-Fi blocks UDP without an available TURN relay, clientVirtualFallback transparently spins up an encrypted virtual DataChannel over signaling.',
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
              label: 'Step 2 · Encrypted Relay Carries CRDT Chunks',
              transport: 'VirtualDataChannel (Encrypted Relay)',
              statusBadge: 'connected (Virtual Tunnel) · Continuity preserved',
              statusKind: 'ok',
              route: { from: 'CRDT Delta', channel: 'AES-256-GCM Relay', to: 'Host MergeableStore', tone: 'gold' },
              description:
                'All CRDT_SYNC_MSG and application frames are encrypted with ECDH-derived AES-256-GCM into { encrypted, clientSessionId } envelopes over the signaling relay.',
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
              label: 'Step 3 · Silent Background Upgrade & Hot Cutback',
              transport: 'nat_p2p (startDrain 5000ms / 1000ms)',
              statusBadge: 'connected (Native SCTP) · Zero-drop switchover',
              statusKind: 'ok',
              route: { from: 'VirtualDC Drain', channel: 'startDrain(5000, 1000)', to: 'Native SCTP P2P', tone: 'emerald' },
              description:
                'clientSilentUpgrade quietly rebuilds a native PeerConnection once network conditions recover, draining in-flight virtual frames via startDrain(5000, 1000) before cutting back with zero dropped packets.',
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
          title: '3. Host Election & Epoch Fencing',
          subtitle: 'Deterministic total-order arbitration + retained epoch beacons prevent stale host rollback',
          steps: [
            {
              label: 'Step 1 · Probe Window & Graceful Departure',
              transport: 'Signaling + Retained Epoch Beacon',
              statusBadge: 'waiting · 1500ms host_probe window',
              statusKind: 'info',
              route: { from: 'Candidate Node', channel: '1500ms host_probe', to: 'Retained Beacon', tone: 'cyan' },
              description:
                'An exiting Host broadcasts HOST_LEAVING; desktop candidates enforce a 1500ms host_probe + host_discovery window and inspect the MQTT retained epoch_beacon to learn the highest known Epoch.',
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
              label: 'Step 2 · Total-Order Dual-Host Arbitration',
              transport: 'compareHostAuthority(a, b)',
              statusBadge: 'epoch_superseded · Demoted to Standby',
              statusKind: 'warn',
              route: { from: 'Host #5 (host-a2)', channel: 'compareHostAuthority', to: 'Demote Host #4', tone: 'warn' },
              description:
                'If two desktops claim Host simultaneously, compareHostAuthority resolves ties deterministically by (1) highest hostEpoch, (2) lowest sessionId, and (3) lowest deviceId.',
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
              label: 'Step 3 · Publish Retained Epoch Beacon',
              transport: 'MQTT retain: true, qos: 1',
              statusBadge: 'connected (Host Epoch #5) · Anti-rollback lock',
              statusKind: 'ok',
              route: { from: 'New Host #5', channel: 'Retained QoS 1 Beacon', to: 'All Room Peers', tone: 'emerald' },
              description:
                'The new Host increments hostEpoch and publishes a retained epoch_beacon (bypassing the 15m nonce window while enforcing HMAC). Any reconnecting old Host is fenced immediately.',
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
          title: '4. Future Clock Skew Quarantine',
          subtitle: 'Prevents misconfigured device clocks from future-locking TinyBase LWW registers',
          steps: [
            {
              label: 'Step 1 · Inbound HLC Timestamp Inspection',
              transport: 'hlcGuard.scanSyncMessageBody',
              statusBadge: 'skew_detected · Exceeds MAX_CLOCK_SKEW_MS (300s)',
              statusKind: 'warn',
              route: { from: 'Tablet (+24h Skew)', channel: 'HLC Guard Scan', to: 'Quarantine Gate', tone: 'warn' },
              description:
                'Before merging any remote CRDT_SYNC_MSG into MergeableStore, hlcGuard recursively scans TinyBase HLC stamps and catches a tablet clock running +24 hours ahead (exceeding the 300,000ms threshold).',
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
              label: 'Step 2 · Quarantine & Force Clock Resync',
              transport: 'FORCE_CLOCK_RESYNC (High Priority Lane)',
              statusBadge: 'protected · Poison frame dropped + Resync sent',
              statusKind: 'ok',
              route: { from: 'Host High Lane', channel: 'FORCE_CLOCK_RESYNC', to: 'Re-anchor Client', tone: 'emerald' },
              description:
                'The Host drops the poisoned HLC frame to protect global LWW fairness and pushes FORCE_CLOCK_RESYNC over the high-priority lane so the peer re-anchors its monotonic clock.',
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
    : [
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
              route: { from: 'Client A', channel: 'HMAC-SHA256 + NonceLRU', to: 'MQTT / LAN WS', tone: 'cyan' },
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
              route: { from: 'Peer ECDH P-256', channel: 'SAS 842-910 门禁', to: 'Host Trust Store', tone: 'warn' },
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
              route: { from: 'Client Mono M1', channel: 'CLOCK_SYNC + CRDT SCTP', to: 'Calibrated Host', tone: 'emerald' },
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
              route: { from: 'Blocked UDP', channel: 'Timeout Fallback', to: 'VirtualDC Open', tone: 'warn' },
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
              route: { from: 'CRDT Delta', channel: 'AES-256-GCM Relay', to: 'Host MergeableStore', tone: 'gold' },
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
              route: { from: 'VirtualDC Drain', channel: 'startDrain(5000, 1000)', to: 'Native SCTP P2P', tone: 'emerald' },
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
              route: { from: 'Candidate Node', channel: '1500ms host_probe', to: 'Retained Beacon', tone: 'cyan' },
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
              route: { from: 'Host #5 (host-a2)', channel: 'compareHostAuthority', to: 'Demote Host #4', tone: 'warn' },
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
              route: { from: 'New Host #5', channel: 'Retained QoS 1 Beacon', to: 'All Room Peers', tone: 'emerald' },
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
              route: { from: 'Tablet (+24h Skew)', channel: 'HLC Guard Scan', to: 'Quarantine Gate', tone: 'warn' },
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
              route: { from: 'Host High Lane', channel: 'FORCE_CLOCK_RESYNC', to: 'Re-anchor Client', tone: 'emerald' },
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
)

const panelRef = ref<HTMLElement | null>(null)
const tablistRef = ref<HTMLElement | null>(null)
const tabRefs = ref<HTMLButtonElement[]>([])

const activeScenarioId = ref<string>('nat_p2p')
const activeStepIdx = ref<number>(0)
const navDirection = ref<'next' | 'prev'>('next')
const autoPlaying = ref(false)
const indicatorStyle = ref({ left: '0px', width: '0px', ready: false })

let autoTimer: ReturnType<typeof setInterval> | null = null
let resizeObserver: ResizeObserver | null = null

useCardSpotlight(panelRef)

const activeScenario = computed<SimScenario>(
  () => scenarios.value.find((s) => s.id === activeScenarioId.value) ?? scenarios.value[0]
)

const activeStep = computed<SimStep>(
  () => activeScenario.value.steps[activeStepIdx.value] ?? activeScenario.value.steps[0]
)

const wireTokens = computed(() => tokenizeJson(activeStep.value.wirePacket))

function syncTabIndicator(): void {
  const idx = scenarios.value.findIndex((s) => s.id === activeScenarioId.value)
  const btn = tabRefs.value[idx]
  if (!btn) return
  indicatorStyle.value = {
    left: `${btn.offsetLeft}px`,
    width: `${btn.offsetWidth}px`,
    ready: true
  }
}

function stopAutoPlay(): void {
  autoPlaying.value = false
  if (autoTimer) {
    clearInterval(autoTimer)
    autoTimer = null
  }
}

function advanceAutoStep(): void {
  const list = scenarios.value
  const curScenarioIdx = list.findIndex((s) => s.id === activeScenarioId.value)
  if (activeStepIdx.value < activeScenario.value.steps.length - 1) {
    navDirection.value = 'next'
    activeStepIdx.value += 1
  } else {
    const nextScenarioIdx = (curScenarioIdx + 1) % list.length
    navDirection.value = 'next'
    activeScenarioId.value = list[nextScenarioIdx].id
    activeStepIdx.value = 0
  }
}

function toggleAutoPlay(): void {
  if (autoPlaying.value) {
    stopAutoPlay()
    return
  }
  autoPlaying.value = true
  autoTimer = setInterval(advanceAutoStep, 4200)
}

function selectScenario(id: string): void {
  stopAutoPlay()
  navDirection.value = 'next'
  activeScenarioId.value = id
  activeStepIdx.value = 0
}

function jumpToStep(idx: number): void {
  stopAutoPlay()
  navDirection.value = idx >= activeStepIdx.value ? 'next' : 'prev'
  activeStepIdx.value = idx
}

function onTabKeyDown(event: KeyboardEvent, index: number): void {
  const list = scenarios.value
  let nextIdx = index
  if (event.key === 'ArrowRight') nextIdx = (index + 1) % list.length
  else if (event.key === 'ArrowLeft') nextIdx = (index - 1 + list.length) % list.length
  else if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = list.length - 1
  else return

  event.preventDefault()
  const targetScenario = list[nextIdx]
  selectScenario(targetScenario.id)
  nextTick(() => {
    const btn = tabRefs.value[nextIdx]
    btn?.focus()
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

function prevStep(): void {
  stopAutoPlay()
  if (activeStepIdx.value > 0) {
    navDirection.value = 'prev'
    activeStepIdx.value -= 1
  }
}

function nextStep(): void {
  stopAutoPlay()
  if (activeStepIdx.value < activeScenario.value.steps.length - 1) {
    navDirection.value = 'next'
    activeStepIdx.value += 1
  }
}

watch([activeScenarioId, isEn], () => {
  nextTick(syncTabIndicator)
})

onMounted(() => {
  nextTick(syncTabIndicator)
  if (tablistRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      syncTabIndicator()
    })
    resizeObserver.observe(tablistRef.value)
  }
})

onBeforeUnmount(() => {
  stopAutoPlay()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})
</script>

<template>
  <div class="pm-sim-shell">
    <div
      ref="tablistRef"
      class="pm-tablist"
      role="tablist"
      :aria-label="isEn ? 'Sync Kernel Resilience Scenarios' : '同步内核核心容错场景演示'"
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
      <span
        v-if="indicatorStyle.ready"
        class="pm-tab-indicator"
        aria-hidden="true"
        :style="{
          transform: `translateX(${indicatorStyle.left})`,
          width: indicatorStyle.width
        }"
      ></span>
    </div>

    <div
      role="tabpanel"
      :aria-labelledby="`sim-tab-${activeScenario.id}`"
      tabindex="0"
      class="pm-tabpanel-outer"
    >
      <div ref="panelRef" class="pm-panel-body pm-card pm-spotlight-card">
        <div class="pm-spotlight-layer" aria-hidden="true"></div>

        <div class="pm-spotlight-content pm-panel-inner">
          <div class="pm-panel-top">
            <div>
              <h3 class="pm-panel-title">{{ activeScenario.title }}</h3>
              <p class="pm-panel-sub">{{ activeScenario.subtitle }}</p>
            </div>
            <div class="pm-step-controls" :aria-label="isEn ? 'Step controls' : '步骤切换'">
              <button
                type="button"
                class="pm-btn pm-btn-ghost pm-auto-btn"
                @click="toggleAutoPlay"
              >
                {{
                  autoPlaying
                    ? isEn
                      ? 'Pause'
                      : '暂停演练'
                    : isEn
                      ? 'Auto-Play'
                      : '自动演练'
                }}
              </button>
              <button
                type="button"
                class="pm-btn"
                :disabled="activeStepIdx === 0"
                @click="prevStep"
              >
                {{ isEn ? 'Prev' : '上一步' }}
              </button>
              <span class="pm-step-counter" aria-live="polite">
                {{ activeStepIdx + 1 }} / {{ activeScenario.steps.length }}
              </span>
              <button
                type="button"
                class="pm-btn pm-btn-primary"
                :disabled="activeStepIdx === activeScenario.steps.length - 1"
                @click="nextStep"
              >
                {{ isEn ? 'Next' : '下一步' }}
              </button>
            </div>
          </div>

          <div class="pm-step-dots" role="group" :aria-label="isEn ? 'Jump to step' : '快速跳转步骤'">
            <button
              v-for="(step, sIdx) in activeScenario.steps"
              :key="step.label"
              type="button"
              class="pm-step-chip"
              :class="{ 'is-autoplay': autoPlaying && activeStepIdx === sIdx }"
              :aria-pressed="activeStepIdx === sIdx"
              @click="jumpToStep(sIdx)"
            >
              <span>{{ step.label }}</span>
            </button>
          </div>

          <Transition :name="navDirection === 'next' ? 'pm-step-next' : 'pm-step-prev'" mode="out-in">
            <div :key="`${activeScenario.id}-${activeStepIdx}-${isEn ? 'en' : 'zh'}`" class="pm-sim-stage">
              <div class="pm-sim-explain">
                <div class="pm-sim-badges">
                  <span class="pm-status-badge" :data-kind="activeStep.statusKind">
                    <span aria-hidden="true">{{ activeStep.statusKind === 'ok' ? '●' : activeStep.statusKind === 'warn' ? '▲' : '◆' }}</span>
                    <span>{{ activeStep.statusBadge }}</span>
                  </span>
                  <span class="pm-transport-badge">
                    {{ isEn ? 'Channel:' : '信道：' }} {{ activeStep.transport }}
                  </span>
                </div>

                <div class="pm-route-strip" :data-tone="activeStep.route.tone" aria-hidden="true">
                  <span class="pm-route-node">{{ activeStep.route.from }}</span>
                  <span class="pm-route-pipe">
                    <span class="pm-route-pulse"></span>
                    <span class="pm-route-label">{{ activeStep.route.channel }}</span>
                  </span>
                  <span class="pm-route-node pm-route-target">{{ activeStep.route.to }}</span>
                </div>

                <p class="pm-sim-desc">{{ activeStep.description }}</p>
              </div>

              <div class="pm-wire-box">
                <div class="pm-wire-head">
                  <div class="pm-wire-dots" aria-hidden="true">
                    <span></span><span></span><span></span>
                  </div>
                  <span class="pm-wire-title">Wire Frame · JSON</span>
                  <CopyCodeButton
                    :text="activeStep.wirePacket"
                    :label="isEn ? `Copy ${activeStep.label} packet` : `复制 ${activeStep.label} 协议报文`"
                  />
                </div>
                <pre class="pm-wire-pre"><code><span
                  v-for="(tok, tIdx) in wireTokens"
                  :key="tIdx"
                  :class="`pm-tok-${tok.kind}`"
                >{{ tok.text }}</span></code></pre>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-sim-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pm-tablist {
  position: relative;
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.09);
  scroll-snap-type: inline proximity;
  padding-bottom: 4px;
}

.pm-tab {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  padding: 10px 16px;
  border: none;
  border-radius: 10px 10px 0 0;
  background: transparent;
  color: var(--pm-text-muted);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.16s ease, background-color 0.16s ease;
}

.pm-tab:hover {
  color: var(--pm-text-strong);
  background: rgba(255, 255, 255, 0.03);
}

.pm-tab:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: -2px;
  border-radius: 8px;
}

.pm-tab[aria-selected='true'] {
  color: var(--pm-gold);
}

.pm-tab-indicator {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 2px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--pm-gold), var(--pm-cyan));
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.65);
  pointer-events: none;
  transition:
    transform 0.3s ease-out,
    width 0.3s ease-out;
  transition-timing-function: linear(0, 0.45 18%, 1.05 55%, 0.99 82%, 1);
}

@media (prefers-reduced-motion: reduce) {
  .pm-tab-indicator {
    transition: none;
  }
}

.pm-tabpanel-outer:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
  border-radius: 16px;
}

.pm-panel-inner {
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
  font-size: 1.16rem;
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
  flex-wrap: wrap;
}

.pm-auto-btn {
  font-size: 0.82rem;
  min-block-size: 36px;
  padding: 6px 13px;
}

.pm-step-controls .pm-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.pm-step-counter {
  font-family: var(--vp-font-family-mono);
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--pm-gold);
  min-width: 44px;
  text-align: center;
}

.pm-step-dots {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pm-step-chip {
  position: relative;
  overflow: hidden;
  padding: 7px 13px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(7, 9, 14, 0.85);
  color: var(--pm-text-muted);
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.pm-step-chip:hover {
  border-color: rgba(56, 189, 248, 0.45);
  color: var(--pm-text-strong);
}

.pm-step-chip[aria-pressed='true'] {
  border-color: rgba(251, 191, 36, 0.6);
  background: rgba(251, 191, 36, 0.12);
  color: var(--pm-gold-bright);
}

.pm-step-chip.is-autoplay::after {
  content: '';
  position: absolute;
  inset: auto 0 0 0;
  height: 2px;
  background: linear-gradient(90deg, var(--pm-gold), var(--pm-cyan));
  transform-origin: 0 50%;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-step-chip.is-autoplay::after {
    animation: pm-autoplay-progress 4.2s linear forwards;
  }
}

@keyframes pm-autoplay-progress {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}

.pm-step-chip:focus-visible {
  outline: 2px solid var(--pm-gold);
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
  gap: 14px;
  padding: 18px;
  border-radius: 13px;
  background: rgba(6, 7, 11, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.08);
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
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 0.78rem;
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
  color: var(--pm-cyan-bright);
  background: var(--pm-cyan-soft);
}

.pm-transport-badge {
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  color: var(--pm-text-body);
  background: rgba(255, 255, 255, 0.03);
}

.pm-route-strip {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.07);
}

.pm-route-node {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  font-weight: 700;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(15, 18, 28, 0.95);
  border: 1px solid rgba(148, 163, 184, 0.3);
  color: var(--pm-text-strong);
  white-space: nowrap;
}

.pm-route-target {
  border-color: rgba(251, 191, 36, 0.45);
  color: var(--pm-gold-bright);
}

.pm-route-pipe {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 60px;
  padding-bottom: 14px;
}

.pm-route-pipe::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 4px;
  height: 2px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(56, 189, 248, 0.35), rgba(251, 191, 36, 0.7));
}

.pm-route-label {
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  color: var(--pm-cyan-bright);
  text-align: center;
}

.pm-route-pulse {
  position: absolute;
  bottom: 2px;
  left: 0;
  width: 14px;
  height: 6px;
  border-radius: 999px;
  background: var(--pm-gold);
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.9);
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-route-pulse {
    animation: pm-route-glide 1.8s ease-in-out infinite;
  }
}

@keyframes pm-route-glide {
  0% {
    left: 0%;
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  80% {
    opacity: 1;
  }
  100% {
    left: calc(100% - 14px);
    opacity: 0;
  }
}

.pm-sim-desc {
  margin: 0;
  font-size: 0.94rem;
  line-height: 1.68;
  color: var(--pm-text-body);
}

.pm-wire-box {
  display: flex;
  flex-direction: column;
  border-radius: 13px;
  overflow: hidden;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: var(--pm-code-bg);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.pm-wire-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  background: rgba(255, 255, 255, 0.025);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.pm-wire-dots {
  display: inline-flex;
  gap: 5px;
}

.pm-wire-dots span {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(148, 163, 184, 0.32);
}

.pm-wire-dots span:first-child {
  background: rgba(251, 113, 133, 0.7);
}
.pm-wire-dots span:nth-child(2) {
  background: rgba(251, 191, 36, 0.7);
}
.pm-wire-dots span:last-child {
  background: rgba(52, 211, 153, 0.7);
}

.pm-wire-title {
  font-family: var(--vp-font-family-mono);
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--pm-text-muted);
  margin-right: auto;
}

.pm-wire-pre {
  margin: 0;
  padding: 15px 16px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.82rem;
  line-height: 1.58;
  color: var(--pm-code-fg);
}

@media (prefers-reduced-motion: no-preference) {
  .pm-step-next-enter-active,
  .pm-step-next-leave-active,
  .pm-step-prev-enter-active,
  .pm-step-prev-leave-active {
    transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .pm-step-next-enter-from {
    opacity: 0;
    transform: translateX(18px);
  }
  .pm-step-next-leave-to {
    opacity: 0;
    transform: translateX(-18px);
  }

  .pm-step-prev-enter-from {
    opacity: 0;
    transform: translateX(-18px);
  }
  .pm-step-prev-leave-to {
    opacity: 0;
    transform: translateX(18px);
  }
}

@media (max-width: 860px) {
  .pm-sim-stage {
    grid-template-columns: 1fr;
  }
  .pm-route-strip {
    grid-template-columns: 1fr;
    justify-items: center;
  }
}

@media (forced-colors: active) {
  .pm-tab-indicator {
    background: Highlight;
  }
}
</style>
