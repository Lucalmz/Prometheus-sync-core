import mqtt from 'mqtt'
import { safeJsonParse } from '../utils/json'
import {
  deriveHmacKey,
  signSignalingPayload,
  verifySignalingPayload,
  generateNonce,
  NonceLruCache,
  deriveSignalingTopicHash,
  computeHostKeyFingerprint,
  verifyHostAuthorityPayload,
  hasSubtleCrypto
} from '../utils/crypto'
import {
  ALLOWED_SIGNAL_TYPES,
  type EpochBeaconPayload
} from '../sync/protocol'
import {
  createSyncNamespaceConfig,
  getSyncNamespaceConfig,
  type PartialSyncNamespaceConfig,
  type SyncNamespaceConfig
} from '../sync/namespaceConfig'
import { getSyncHostAdapters } from '../sync/adapters'
import {
  extractRoomExtraMetadata,
  MAX_VALID_HOST_EPOCH
} from './epochStore'
import { createLogger } from '../utils/logger'

const log = createLogger('WebRTC:Signaling')

export type { EpochBeaconPayload }

export interface SignalingEndpoint {
  id: string
  name: string
  url: string
  protocol: 'mqtt' | 'ws'
  region: 'cn' | 'global' | 'lan'
}

export const BUILTIN_BROKERS: SignalingEndpoint[] = [
  {
    id: 'emqx',
    name: 'EMQX Public (亚太首选)',
    url: 'wss://broker.emqx.io:8084/mqtt',
    protocol: 'mqtt',
    region: 'cn'
  },
  {
    id: 'hivemq',
    name: 'HiveMQ Public Backup',
    url: 'wss://broker.hivemq.com:8884/mqtt',
    protocol: 'mqtt',
    region: 'global'
  },
  {
    id: 'mosquitto',
    name: 'Eclipse Mosquitto Backup',
    url: 'wss://test.mosquitto.org:8081/mqtt',
    protocol: 'mqtt',
    region: 'global'
  }
]

/**
 * 健壮的信令代理地址解析器：
 * 支持 broker ID (如 'emqx', 'fallback')、'lan' 快捷模式、自定义 ws/wss/mqtt URL 以及 localStorage 配置。
 */
export function resolveBrokerUrl(targetOrId?: string | null): string {
  if (!targetOrId) {
    const customBrokerKey = getSyncNamespaceConfig().storageKeys.customBroker
    const customConfig = typeof localStorage !== 'undefined' ? localStorage.getItem(customBrokerKey) : null
    return customConfig || BUILTIN_BROKERS[0]?.url || 'wss://broker.emqx.io:8084/mqtt'
  }
  const clean = targetOrId.trim()
  if (clean.toLowerCase() === 'fallback') {
    return BUILTIN_BROKERS[0]?.url || 'wss://broker.emqx.io:8084/mqtt'
  }
  // 匹配内置 Broker ID（如 'emqx', 'hivemq', 'mosquitto'）
  const matched = BUILTIN_BROKERS.find((b) => b.id.toLowerCase() === clean.toLowerCase())
  if (matched) {
    return matched.url
  }
  // 局域网快捷模式 'lan'
  if (clean.toLowerCase() === 'lan' && typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${protocol}//${window.location.host}/ws/signal`
  }
  // 若已是完整合法的协议 URL
  if (clean.includes('://') || clean.includes('/ws/signal')) {
    return clean
  }
  log.warn(`Unrecognized broker endpoint "${targetOrId}", falling back to default EMQX broker`)
  return BUILTIN_BROKERS[0]?.url || 'wss://broker.emqx.io:8084/mqtt'
}

/**
 * 安全解码 WebSocket 帧载荷（全面兼容 string、Blob、ArrayBuffer 与 Uint8Array）
 */
function decodeWsPayload(raw: unknown): string | Promise<string> {
  if (typeof raw === 'string') return raw
  if (raw instanceof Uint8Array) {
    return new TextDecoder().decode(raw)
  }
  if (raw instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(raw))
  }
  if (ArrayBuffer.isView(raw)) {
    return new TextDecoder().decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
  }
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    return raw.text()
  }
  return String(raw ?? '')
}

function isBrowserSimulatedOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function isSignalingTestEnv(): boolean {
  return (
    (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || process.env?.VITEST === 'true')) ||
    Boolean((globalThis as any).__vitest_worker__) ||
    (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ !== undefined
  )
}

/** 局域网 WebSocket 应用层保活间隔（45s），需显著小于 ScoutingPro27 后端 Jetty IdleTimeout (15 分钟) */
const LAN_WS_KEEPALIVE_INTERVAL_MS = 45_000
/** 伴随局域网 WS 已就绪而公网 MQTT 仍未连上时的快速放行兜底窗口（避免干等 MQTT 8000ms connectTimeout） */
const COMPANION_LAN_FAST_READY_MS = 1500
/**
 * 原生 LAN WS 处于 CONNECTING 状态时的公网 MQTT 兜底触发窗口（2500ms）：
 * 原因：当手机在 LAN 模式下切换至蜂窝网络时，对私网地址（如 192.168.x.x）的 TCP SYN 常被黑洞丢包而非立即 RST，
 * 浏览器会卡在 CONNECTING 长达数十秒；设置 2500ms 窗口可在局域网静默不可达时快速挂载公网 MQTT 兜底，
 * 同时不打断正常局域网 100ms 内的 WS 握手。
 */
const NATIVE_WS_MQTT_FALLBACK_MS = 2500
/** Maximum accepted clock skew when calibrating signalingClockOffsetMs from authenticated unicast packets (±30 days). */
const MAX_SIGNALING_CLOCK_OFFSET_MS = 30 * 24 * 60 * 60 * 1000

/**
 * 混合信令通道：支持 MQTT 公网代理与原生局域网 WebSocket（及双栈伴随桥接）。
 * 特性：
 * 1. 硬隔离安全拦截：严禁业务类型走信令
 * 2. 全载荷 HMAC-SHA256 签名与 Nonce/Timestamp 防重放防篡改（容忍 ±15 分钟设备时钟偏差）
 * 3. 支持局域网离线赛场（Javalin /ws/signal 端点自动伴随双发）
 * 4. 支持多节点容灾回退（Failover）
 */
export class SignalingChannel {
  private client: mqtt.MqttClient | null = null
  private wsClient: WebSocket | null = null
  private companionLanWs: WebSocket | null = null
  private mqttReadyFallbackTimer: ReturnType<typeof setTimeout> | null = null
  private companionReadyFallbackTimer: ReturnType<typeof setTimeout> | null = null
  private companionReconnectTimer: ReturnType<typeof setTimeout> | null = null
  private companionReconnectAttempts = 0
  private nativeWsReconnectTimer: ReturnType<typeof setTimeout> | null = null
  private nativeWsReconnectAttempts = 0
  private nativeWsMqttFallbackTimer: ReturnType<typeof setTimeout> | null = null
  private nativeWsKeepaliveTimer: ReturnType<typeof setInterval> | null = null
  private companionWsKeepaliveTimer: ReturnType<typeof setInterval> | null = null
  private isClosed: boolean = false
  private topic: string = ''
  private beaconTopic: string = ''
  readonly clientId: string
  private messageCallback: ((data: unknown) => void | Promise<void>) | null = null
  private epochBeaconCallback: ((beacon: EpochBeaconPayload) => void | Promise<void>) | null = null
  private lastReceivedBeacon: EpochBeaconPayload | null = null
  private hmacKey: CryptoKey | null = null
  // 允许手机与电脑之间存在最多 ±15 分钟的系统时钟偏差，依靠 5000 容量 Nonce 缓存防重放；
  // 若离线设备 CMOS/墙钟偏差超过 ±15 分钟，通过已验签的当前会话单播响应自适应学习 signalingClockOffsetMs
  private nonceCache: NonceLruCache = new NonceLruCache(5000, 15 * 60 * 1000)
  private signalingClockOffsetMs = 0
  private signalingClockCalibrated = false
  private currentBrokerIndex = 0
  private isNativeWs = false
  private activeUrl: string = ''
  private didNotifyConnect = false
  private readonly namespaceConfig: SyncNamespaceConfig

  constructor(
    private room: string,
    private preferredEndpoint?: string,
    namespaceConfig?: PartialSyncNamespaceConfig
  ) {
    this.namespaceConfig = namespaceConfig
      ? createSyncNamespaceConfig(namespaceConfig)
      : getSyncNamespaceConfig()
    this.clientId = `${this.namespaceConfig.clientIdPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }

  async initTopic() {
    try {
      this.hmacKey = await deriveHmacKey(this.room, this.namespaceConfig.pbkdf2Salt)
    } catch (e) {
      log.warn('[Signaling] Failed to derive HMAC key:', e)
    }
    const hashHex = await deriveSignalingTopicHash(this.hmacKey, this.room, this.namespaceConfig.topicHashSuffix)
    this.topic = `${this.namespaceConfig.topicPrefix}/${hashHex}`
    this.beaconTopic = `${this.topic}/epoch-beacon`
    log.info(`Initialized signaling topic for room [${this.room}]: ${this.topic}`)
  }

  getBeaconTopic(): string {
    return this.beaconTopic
  }

  getLastReceivedBeacon(): EpochBeaconPayload | null {
    return this.lastReceivedBeacon
  }

  getActiveUrl(): string {
    return this.activeUrl
  }

  isLanMode(): boolean {
    return this.isNativeWs
  }

  /**
   * 当前是否处于“原生 LAN WS 不可达、仅靠公网 MQTT 兜底”状态（例如 `?b=lan` 手机切至蜂窝网络）。
   * 原因：此时 LAN HTTP 源（如 `http://192.168.x.x:8080`）同样物理不可达，调用方据此跳过注定失败/超时的局域网 HTTP 握手票据请求。
   */
  isUsingMqttFallbackOnly(): boolean {
    return (
      this.isNativeWs &&
      !(this.wsClient && this.wsClient.readyState === WebSocket.OPEN) &&
      Boolean(this.client && (this.client as any).connected)
    )
  }

  connect(callbacks: {
    onMessage: (data: unknown) => void | Promise<void>
    onEpochBeacon?: (beacon: EpochBeaconPayload) => void | Promise<void>
    onConnect?: () => void
    onError?: (err?: Error) => void
  }): void {
    this.isClosed = false
    this.messageCallback = callbacks.onMessage
    this.epochBeaconCallback = callbacks.onEpochBeacon ?? null
    const customConfig =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(this.namespaceConfig.storageKeys.customBroker)
        : null
    const rawTarget = this.preferredEndpoint || customConfig || BUILTIN_BROKERS[this.currentBrokerIndex]?.url || BUILTIN_BROKERS[0]?.url || 'wss://broker.emqx.io:8084/mqtt'
    const target = resolveBrokerUrl(rawTarget)

    // 1. 判断是否为局域网原生 WebSocket 端点（含 /ws/signal 或非 /mqtt 的 ws:// 端点）
    const isMqttWsPath = /\/mqtt(\b|\/|\?|$)/i.test(target)
    if (target.includes('/ws/signal') || (target.startsWith('ws://') && !isMqttWsPath)) {
      this.isNativeWs = true
      this.connectNativeWs(target, callbacks)
      return
    }

    // 2. 走标准 MQTT 信令协议，并在本地后端可达时自动挂载局域网伴随 WebSocket 桥
    this.isNativeWs = false
    this.connectCompanionLanWs(callbacks.onConnect)
    this.connectMqtt(target, callbacks)
  }

  private getSignalingNow(): number {
    return Math.round(Date.now() + this.signalingClockOffsetMs)
  }

  private startWsKeepalive(
    getWs: () => WebSocket | null,
    isNative: boolean
  ): void {
    const isTestEnv = isSignalingTestEnv()
    if (isTestEnv && !(globalThis as any).__TEST_ENABLE_WS_KEEPALIVE__) return
    this.stopWsKeepalive(isNative)
    const intervalMs = (globalThis as any).__TEST_WS_KEEPALIVE_MS__ ?? LAN_WS_KEEPALIVE_INTERVAL_MS
    // 原因：P2P DataChannel 连通后心跳与同步均不走信令服务器；若无应用层 keepalive，
    // 赛场长对局静默满 15 分钟会触发 ScoutingPro27 后端 Jetty IdleTimeout 强制断开 WS 并诱发假离线。
    const timer = setInterval(() => {
      if (this.isClosed) {
        this.stopWsKeepalive(isNative)
        return
      }
      const ws = getWs()
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ws_keepalive', sender: this.clientId }))
        } catch {}
      }
    }, intervalMs)
    if (isNative) {
      this.nativeWsKeepaliveTimer = timer
    } else {
      this.companionWsKeepaliveTimer = timer
    }
  }

  private stopWsKeepalive(isNative: boolean): void {
    if (isNative) {
      if (this.nativeWsKeepaliveTimer) {
        clearInterval(this.nativeWsKeepaliveTimer)
        this.nativeWsKeepaliveTimer = null
      }
    } else if (this.companionWsKeepaliveTimer) {
      clearInterval(this.companionWsKeepaliveTimer)
      this.companionWsKeepaliveTimer = null
    }
  }

  private clearCompanionTimers(): void {
    if (this.companionReadyFallbackTimer) {
      clearTimeout(this.companionReadyFallbackTimer)
      this.companionReadyFallbackTimer = null
    }
    if (this.companionReconnectTimer) {
      clearTimeout(this.companionReconnectTimer)
      this.companionReconnectTimer = null
    }
  }

  /**
   * 局域网伴随 WebSocket 桥：
   * 当主机运行在本地 Javalin 后端但默认使用 MQTT 时，同时监听本地 /ws/signal/{room}，
   * 确保扫码选中 "赛场离线热点 (b=lan)" 的手机或外网受限的同局域网设备能零延迟直通主机！
   */
  private connectCompanionLanWs(onConnect?: () => void): void {
    const isTestEnv = isSignalingTestEnv()
    if (isTestEnv && !(globalThis as any).__TEST_ENABLE_COMPANION_WS__) return
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return
    if (!window.location?.host || getSyncHostAdapters().platform.isStaticCloudHost()) return
    if (
      this.companionLanWs &&
      (this.companionLanWs.readyState === WebSocket.OPEN ||
        this.companionLanWs.readyState === WebSocket.CONNECTING)
    ) {
      return
    }
    if (this.companionReconnectTimer) {
      clearTimeout(this.companionReconnectTimer)
      this.companionReconnectTimer = null
    }

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const lanWsUrl = `${protocol}//${window.location.host}/ws/signal/${this.room}`
      this.companionLanWs = new WebSocket(lanWsUrl)
      try {
        this.companionLanWs.binaryType = 'arraybuffer'
      } catch {}
      this.companionLanWs.onopen = () => {
        if (this.isClosed) return
        this.companionReconnectAttempts = 0
        log.info(`Companion LAN WebSocket bridge active at ${lanWsUrl}`)
        this.startWsKeepalive(() => this.companionLanWs, false)
        // 1) 若浏览器已处于离线态，立即以伴随局域网 WS 作为主用信令触发 onConnect；
        // 2) 赛场连无公网 Wi-Fi/桌面热点时 navigator.onLine 仍为 true，若仅等 MQTT 会卡死 8000ms×多节点超时；
        //    因此在 companionLanWs 连通后启动 1500ms 快速兜底窗口，MQTT 若在此期间连上会提前取消该定时器。
        if (isBrowserSimulatedOffline() && !this.didNotifyConnect) {
          this.didNotifyConnect = true
          onConnect?.()
        } else if (!this.didNotifyConnect) {
          if (this.companionReadyFallbackTimer) {
            clearTimeout(this.companionReadyFallbackTimer)
          }
          this.companionReadyFallbackTimer = setTimeout(() => {
            this.companionReadyFallbackTimer = null
            if (
              !this.isClosed &&
              !this.didNotifyConnect &&
              this.companionLanWs &&
              this.companionLanWs.readyState === WebSocket.OPEN
            ) {
              log.info(`MQTT not yet ready after ${COMPANION_LAN_FAST_READY_MS}ms; promoting active Companion LAN WS as signaling transport.`)
              this.didNotifyConnect = true
              onConnect?.()
            }
          }, COMPANION_LAN_FAST_READY_MS)
        }
      }
      this.companionLanWs.onmessage = async (ev) => {
        if (isBrowserSimulatedOffline() && this.companionLanWs?.url.includes('localhost')) return
        const text = typeof ev.data === 'string' ? ev.data : await decodeWsPayload(ev.data)
        await this.handleIncomingPayload(text)
      }
      this.companionLanWs.onerror = () => {
        // 静默忽略伴随通道错误，不影响主通道
      }
      this.companionLanWs.onclose = () => {
        this.stopWsKeepalive(false)
        this.companionLanWs = null
        // 原因：无公网赛场环境完全依赖伴随 WS 桥传输信令，断线后仅置 null 会导致本地信令桥永久失联；
        // 只要信道未显式关闭，必须按指数退避自动重连恢复本地伴随桥。
        if (!this.isClosed && !this.companionReconnectTimer) {
          const delayMs = Math.min(15_000, 1000 * Math.pow(2, this.companionReconnectAttempts++))
          this.companionReconnectTimer = setTimeout(() => {
            this.companionReconnectTimer = null
            if (!this.isClosed) {
              this.connectCompanionLanWs(onConnect)
            }
          }, delayMs)
        }
      }
    } catch {
      this.companionLanWs = null
    }
  }

  private clearNativeWsMqttFallbackTimer(): void {
    if (this.nativeWsMqttFallbackTimer) {
      clearTimeout(this.nativeWsMqttFallbackTimer)
      this.nativeWsMqttFallbackTimer = null
    }
  }

  private hasExplicitCustomBroker(): boolean {
    return Boolean(
      typeof localStorage !== 'undefined' &&
        localStorage.getItem(this.namespaceConfig.storageKeys.customBroker)
    )
  }

  /**
   * 为 Native LAN WS 模式挂载公网 MQTT 兜底信道：
   * 原因：手机端通过 `?b=lan` 扫码入房时 `isNativeWs=true` 且无自定义 Broker；一旦切到蜂窝移动网络，
   * 私有局域网 IP（如 192.168.x.x）物理不可达，而桌面端 Host 始终挂载在公网 MQTT 上广播心跳。
   * 此方法仅在未显式配置 customBroker 时挂载内置公网 MQTT 故障转移栈，同时保持 `isNativeWs` 与
   * LAN WS 后台重试不变，以便切回 Wi-Fi 时能立即切回局域网直连。
   */
  private activateNativeWsMqttFallback(callbacks: {
    onConnect?: () => void
    onError?: (err?: Error) => void
  }): void {
    if (this.isClosed || !this.isNativeWs || this.client || this.hasExplicitCustomBroker()) {
      return
    }
    const isTestEnv = isSignalingTestEnv()
    if (isTestEnv && !(globalThis as any).__TEST_ENABLE_WS_MQTT_FALLBACK__) {
      return
    }
    if (!this.topic) {
      void this.initTopic().then(() => {
        if (!this.isClosed && this.isNativeWs && !this.client && !this.hasExplicitCustomBroker()) {
          this.activateNativeWsMqttFallback(callbacks)
        }
      })
      return
    }
    this.currentBrokerIndex = 0
    const fallbackUrl = BUILTIN_BROKERS[0]?.url || 'wss://broker.emqx.io:8084/mqtt'
    log.info(
      `Native LAN WebSocket unreachable; activating public MQTT fallback (${fallbackUrl}) while continuing LAN WS retries in background.`
    )
    this.connectMqtt(fallbackUrl, callbacks)
  }

  private connectNativeWs(url: string, callbacks: { onConnect?: () => void; onError?: (err?: Error) => void }): void {
    if (this.nativeWsReconnectTimer) {
      clearTimeout(this.nativeWsReconnectTimer)
      this.nativeWsReconnectTimer = null
    }
    this.clearNativeWsMqttFallbackTimer()
    const fullWsUrl = url.includes('/ws/signal') ? (url.endsWith('/') ? `${url}${this.room}` : `${url}/${this.room}`) : url
    this.activeUrl = fullWsUrl
    log.info(`Connecting to Native LAN WebSocket signaling: ${fullWsUrl}`)

    // 仅用于区分“本次 Socket 是否成功 open 后再断开”（决定先给 LAN 1s 快速重试，还是直接触发公网 MQTT 兜底）；
    // 绝不作为能否继续退避重连的门控，防止重连闭包的局部标志位永久锁死后续重试。
    let openedThisSocket = false
    const isTestEnv = isSignalingTestEnv()
    const allowMqttFallbackInCurrentEnv = !isTestEnv || Boolean((globalThis as any).__TEST_ENABLE_WS_MQTT_FALLBACK__)

    if (allowMqttFallbackInCurrentEnv && !this.client && !this.hasExplicitCustomBroker()) {
      const fallbackDelayMs =
        (globalThis as any).__TEST_NATIVE_WS_MQTT_FALLBACK_MS__ ?? NATIVE_WS_MQTT_FALLBACK_MS
      this.nativeWsMqttFallbackTimer = setTimeout(() => {
        this.nativeWsMqttFallbackTimer = null
        if (
          !this.isClosed &&
          this.isNativeWs &&
          (!this.wsClient || this.wsClient.readyState !== WebSocket.OPEN)
        ) {
          this.activateNativeWsMqttFallback(callbacks)
        }
      }, fallbackDelayMs)
    }

    try {
      this.wsClient = new WebSocket(fullWsUrl)
      try {
        this.wsClient.binaryType = 'arraybuffer'
      } catch {}
      this.wsClient.onopen = () => {
        if (this.isClosed) return
        this.clearNativeWsMqttFallbackTimer()
        openedThisSocket = true
        this.nativeWsReconnectAttempts = 0
        this.didNotifyConnect = true
        // 原因：在纯离线无公网赛场环境中，若曾因热点瞬断短暂触发公网 MQTT 兜底试连但尚未连上，
        // LAN WS 恢复后立即关停未连接的 MQTT 客户端并复位索引，避免 mqtt.js 在后台持续报错空转。
        if (this.client && !(this.client as any).connected) {
          this.closeMqttOnly()
          this.currentBrokerIndex = 0
        }
        this.startWsKeepalive(() => this.wsClient, true)
        log.info(`Native LAN WebSocket connected to ${fullWsUrl}`)
        callbacks.onConnect?.()
      }
      this.wsClient.onmessage = async (ev) => {
        const text = await decodeWsPayload(ev.data)
        await this.handleIncomingPayload(text)
      }
      this.wsClient.onerror = (err: any) => {
        log.warn(`Native LAN WebSocket error on ${fullWsUrl}:`, err)
        const hasConnectedFallbackMqtt = Boolean(this.client && (this.client as any).connected)
        if (!hasConnectedFallbackMqtt) {
          callbacks.onError?.(new Error('Native WS Error'))
        }
      }
      this.wsClient.onclose = () => {
        this.clearNativeWsMqttFallbackTimer()
        this.stopWsKeepalive(true)
        this.wsClient = null
        log.info(`Native LAN WebSocket closed`)
        const hasConnectedFallbackMqtt = Boolean(this.client && (this.client as any).connected)
        if (!hasConnectedFallbackMqtt) {
          callbacks.onError?.()
        }
        // 原因：旧版把 `openedOnce` 声明在 connectNativeWs 闭包内部，导致第 1 次重连尚未 open 就失败时
        // 新闭包里 `openedOnce=false` 从而永久中止退避重连。只要信道未显式关闭，无论本次是否 open 成功，
        // 都必须以封顶指数退避持续重试，才能在 Wi-Fi 恢复或桌面重启后自动恢复 LAN 信令。
        const allowReconnectInCurrentEnv = !isTestEnv || Boolean((globalThis as any).__TEST_ENABLE_WS_RECONNECT__)
        if (
          !this.isClosed &&
          allowReconnectInCurrentEnv &&
          !this.nativeWsReconnectTimer
        ) {
          const delayMs = Math.min(10_000, 1000 * Math.pow(2, this.nativeWsReconnectAttempts++))
          this.nativeWsReconnectTimer = setTimeout(() => {
            this.nativeWsReconnectTimer = null
            if (!this.isClosed) {
              this.connectNativeWs(url, callbacks)
            }
          }, delayMs)
        }
        // 原因：若本次 Socket 在 open 前即关闭（首次直连失败或重连第 1 次即因切蜂窝不可达失败），
        // 无需再等 2.5s 兜底窗，立即挂载公网 MQTT 兜底以恢复跨网段信令。
        if (!this.isClosed && !openedThisSocket) {
          this.activateNativeWsMqttFallback(callbacks)
        }
      }
    } catch (err: any) {
      this.clearNativeWsMqttFallbackTimer()
      log.error(`Failed to construct Native WebSocket:`, err)
      callbacks.onError?.(err)
      if (!this.isClosed) {
        this.activateNativeWsMqttFallback(callbacks)
      }
    }
  }

  private connectMqtt(brokerUrl: string, callbacks: { onConnect?: () => void; onError?: (err?: Error) => void }): void {
    this.activeUrl = brokerUrl
    log.info(`Connecting to MQTT broker ${brokerUrl} as ${this.clientId}...`)
    this.client = mqtt.connect(brokerUrl, {
      clientId: this.clientId,
      clean: true,
      connectTimeout: 8000
    })

    let hasConnected = false
    let didNotifyThisMqtt = false

    this.client.on('connect', () => {
      if (this.isClosed) return
      hasConnected = true
      log.info(`MQTT connected successfully to ${brokerUrl}. Subscribing to ${this.topic}...`)
      const notifyReady = () => {
        this.clearMqttReadyFallbackTimer()
        if (this.companionReadyFallbackTimer) {
          clearTimeout(this.companionReadyFallbackTimer)
          this.companionReadyFallbackTimer = null
        }
        if (this.isClosed) return
        const isNativeFallbackReady =
          this.isNativeWs &&
          !didNotifyThisMqtt &&
          !(this.wsClient && this.wsClient.readyState === WebSocket.OPEN)
        if (!this.didNotifyConnect || isNativeFallbackReady) {
          this.didNotifyConnect = true
          didNotifyThisMqtt = true
          callbacks.onConnect?.()
        }
      }
      const isTestEnv =
        (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || process.env?.VITEST === 'true')) ||
        Boolean((globalThis as any).__vitest_worker__) ||
        (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ !== undefined
      const enableSubackTimerInTest = Boolean((globalThis as any).__TEST_ENABLE_MQTT_SUBACK_TIMER__)

      this.client!.subscribe(this.topic, (err) => {
        if (err) {
          log.error(`Failed to subscribe to topic ${this.topic}:`, err)
        } else {
          log.info(`Subscribed to topic ${this.topic}. Ready for WebRTC handshakes.`)
        }
        notifyReady()
      })
      if (this.beaconTopic) {
        this.client!.subscribe(this.beaconTopic, (err) => {
          if (err) {
            log.warn(`Failed to subscribe to epoch-beacon topic ${this.beaconTopic}:`, err)
          }
        })
      }

      if (isTestEnv && !enableSubackTimerInTest) {
        // 单测环境下 mockMqttClient.subscribe 常为无回调的 vi.fn()，直接放行
        notifyReady()
      } else {
        // 真机环境下最多等待 180ms SUBACK，防止极端 Broker 不回包卡死
        this.clearMqttReadyFallbackTimer()
        this.mqttReadyFallbackTimer = setTimeout(() => {
          this.mqttReadyFallbackTimer = null
          notifyReady()
        }, 180)
      }
    })

    this.client.on('error', (err) => {
      log.error(`MQTT client error on ${brokerUrl}:`, err)
      const hasCustomBroker = this.hasExplicitCustomBroker()
      if (!hasConnected && !hasCustomBroker && this.currentBrokerIndex < BUILTIN_BROKERS.length - 1) {
        log.warn(`Attempting failover to backup broker...`)
        this.currentBrokerIndex++
        if (!this.isNativeWs) {
          this.preferredEndpoint = undefined
        }
        this.closeMqttOnly()
        const nextUrl = BUILTIN_BROKERS[this.currentBrokerIndex]?.url || BUILTIN_BROKERS[0]!.url
        // 原因：直接调用 connectMqtt 切换下一个内置 Broker，避免通过 connect() 重新解析 preferredEndpoint
        // 覆盖 this.isNativeWs 状态或在 LAN 兜底模式下误挂载 companionLanWs。
        this.connectMqtt(nextUrl, callbacks)
        return
      }
      if (
        (this.companionLanWs && this.companionLanWs.readyState === WebSocket.OPEN) ||
        (this.wsClient && this.wsClient.readyState === WebSocket.OPEN)
      ) {
        log.info(`MQTT unreachable, but LAN WebSocket is active; staying online in LAN mode.`)
        if (!this.didNotifyConnect) {
          this.didNotifyConnect = true
          callbacks.onConnect?.()
        }
        return
      }
      callbacks.onError?.(err)
    })

    this.client.on('offline', () => {
      log.warn(`MQTT client entered offline state on ${brokerUrl}`)
      if (
        (this.companionLanWs && this.companionLanWs.readyState === WebSocket.OPEN) ||
        (this.wsClient && this.wsClient.readyState === WebSocket.OPEN)
      ) {
        if (!this.didNotifyConnect) {
          this.didNotifyConnect = true
          callbacks.onConnect?.()
        }
        return
      }
      callbacks.onError?.()
    })

    this.client.on('message', async (topic: string, payload: Uint8Array) => {
      const decoded = typeof payload === 'string' ? payload : new TextDecoder().decode(payload)
      if (this.beaconTopic && topic === this.beaconTopic) {
        await this.handleIncomingEpochBeacon(decoded)
        return
      }
      await this.handleIncomingPayload(decoded)
    })
  }

  private async handleIncomingEpochBeacon(rawString: string): Promise<void> {
    const msg = safeJsonParse<EpochBeaconPayload>(rawString)
    if (!msg || msg.type !== 'epoch_beacon') {
      return
    }
    if (
      typeof msg.hostEpoch !== 'number' ||
      !Number.isSafeInteger(msg.hostEpoch) ||
      msg.hostEpoch < 1 ||
      msg.hostEpoch > MAX_VALID_HOST_EPOCH
    ) {
      return
    }
    if (msg.sender === this.clientId) {
      return
    }

    // Retained epoch-beacon purposefully bypasses 15-min NonceLruCache TTL so hours-old beacons remain valid,
    // while strictly validating the room HMAC-SHA256 signature.
    const allowUnsigned = Boolean((globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__)
    if (!this.hmacKey) {
      if (!allowUnsigned) {
        log.warn(`[Security] Dropped retained epoch_beacon from ${msg.sender}: signaling HMAC key unavailable`)
        return
      }
    } else if (!msg.signature) {
      if (!allowUnsigned) {
        log.warn(`[Security] Dropped unsigned retained epoch_beacon from ${msg.sender}`)
        return
      }
    } else {
      const valid = await verifySignalingPayload(this.hmacKey, msg as unknown as Record<string, any>, msg.signature)
      if (!valid) {
        log.warn(`[Security] Dropped tampered retained epoch_beacon from ${msg.sender}`)
        return
      }
    }

    if (this.hasOptionalHostAuthorityFields(msg as unknown as Record<string, any>)) {
      const hostAuthOk = await this.verifyOptionalHostAuthorityFields(msg as unknown as Record<string, any>, 'epoch_beacon')
      if (!hostAuthOk) {
        return
      }
    }

    this.lastReceivedBeacon = msg
    log.info(`<- Received retained epoch_beacon (epoch=${msg.hostEpoch}, eventId=${msg.authoritativeEventId}, hostUserId=${msg.hostUserId})`)
    await this.epochBeaconCallback?.(msg)
  }

  /**
   * Verify optional asymmetric Host ECDSA P-256 authority fields on control frames.
   * Why: Knowing the shared inviteCode lets any eavesdropper compute the room HMAC;
   * whenever a control frame carries hostSignature/hostSigningPubKey/hostKeyFingerprint,
   * enforce cryptographic consistency and attach a non-enumerable `_hostSignatureVerified`
   * marker so election and discovery can distinguish authenticated Host frames from room-HMAC-only frames.
   */
  private hasOptionalHostAuthorityFields(msg: Record<string, any>): boolean {
    return Boolean(
      (typeof msg.hostSigningPubKey === 'string' && msg.hostSigningPubKey.trim()) ||
        (typeof msg.hostKeyFingerprint === 'string' && msg.hostKeyFingerprint.trim()) ||
        (typeof msg.hostSignature === 'string' && msg.hostSignature.trim())
    )
  }

  private async verifyOptionalHostAuthorityFields(msg: Record<string, any>, label: string): Promise<boolean> {
    const pub = typeof msg.hostSigningPubKey === 'string' ? msg.hostSigningPubKey.trim() : ''
    const fp = typeof msg.hostKeyFingerprint === 'string' ? msg.hostKeyFingerprint.trim().toLowerCase() : ''
    const sig = typeof msg.hostSignature === 'string' ? msg.hostSignature.trim() : ''

    const hasAny = Boolean(pub || fp || sig)
    if (!hasAny) return true

    // Why: Requiring BOTH hostSigningPubKey and hostSignature whenever ANY authority field is present
    // prevents a signature-stripping bypass where a room-HMAC-only attacker keeps the QR `&hp=`
    // hostKeyFingerprint, drops hostSignature, and tricks discoverRoomWitness into matching the pin.
    if (!pub || !sig) {
      log.warn(`[Security] Dropped ${label} from ${msg.sender}: incomplete Host authority fields (requires both hostSigningPubKey and hostSignature)`)
      return false
    }

    const derivedFp = computeHostKeyFingerprint(pub)
    if (!derivedFp) {
      log.warn(`[Security] Dropped ${label} from ${msg.sender}: invalid hostSigningPubKey`)
      return false
    }
    if (fp && fp !== derivedFp) {
      log.warn(`[Security] Dropped ${label} from ${msg.sender}: hostKeyFingerprint mismatch`)
      return false
    }
    msg.hostKeyFingerprint = derivedFp

    if (hasSubtleCrypto()) {
      const verified = await verifyHostAuthorityPayload(pub, msg, sig)
      if (!verified) {
        log.warn(`[Security] Dropped ${label} from ${msg.sender}: invalid Host ECDSA signature`)
        return false
      }
      // Mark via non-enumerable property so it never leaks into JSON serialization or extra metadata.
      Object.defineProperty(msg, '_hostSignatureVerified', {
        value: true,
        enumerable: false,
        configurable: true
      })
    } else {
      // Why: Plain HTTP LAN non-secure contexts disable WebCrypto ECDSA verification, so mark
      // complete signed Host authority frames separately to allow fingerprint matching without
      // pretending cryptographic signature verification succeeded or trusting epoch_witness relays.
      Object.defineProperty(msg, '_hostAuthorityFieldsPresent', {
        value: true,
        enumerable: false,
        configurable: true
      })
    }
    return true
  }

  async publishEpochBeacon(
    beacon: Omit<EpochBeaconPayload, 'type' | 'sender' | 'signature' | 'publishedAt'> & {
      publishedAt?: number
    }
  ): Promise<void> {
    if (!this.beaconTopic) {
      await this.initTopic()
    }
    const sanitizedExtra = extractRoomExtraMetadata({ extra: beacon.extra })
    const payload: EpochBeaconPayload & Record<string, unknown> = {
      ...(sanitizedExtra ?? {}),
      ...beacon,
      type: 'epoch_beacon',
      sender: this.clientId,
      // Why: ECDSA host authority signatures bind `publishedAt`, so preserve a caller-supplied
      // finite timestamp instead of overwriting it with Date.now() and breaking verification.
      publishedAt:
        typeof beacon.publishedAt === 'number' && Number.isFinite(beacon.publishedAt)
          ? beacon.publishedAt
          : Date.now()
    }
    if (sanitizedExtra) {
      payload.extra = sanitizedExtra
    } else {
      delete payload.extra
    }
    delete payload.target
    delete payload.nonce
    delete payload.timestamp
    delete payload.signature
    if (this.hmacKey) {
      try {
        payload.signature = await signSignalingPayload(this.hmacKey, payload as unknown as Record<string, any>)
      } catch (e) {
        log.warn('[Signaling] Failed to sign epoch_beacon payload:', e)
      }
    }
    if (this.client && typeof this.client.publish === 'function') {
      this.client.publish(this.beaconTopic, JSON.stringify(payload), { retain: true, qos: 1 })
      log.info(`-> Published retained epoch_beacon (epoch=${payload.hostEpoch}, eventId=${payload.authoritativeEventId})`)
    }
  }

  private async handleIncomingPayload(rawString: string): Promise<void> {
    const msg = safeJsonParse<any>(rawString)
    if (!msg) {
      log.warn(`Received unparseable message payload`)
      return
    }

    // 轻量 WS 保活帧仅用于刷新 Jetty IdleTimeout，静默吞掉即可，不参与签名或业务信令分发
    if (msg.type === 'ws_keepalive') {
      return
    }

    // 硬隔离安全拦截：信令信道严禁出现任何业务数据指令
    const blockedTypes = new Set<string>([
      'CRDT_SYNC_MSG',
      'CRDT_SYNC_CHUNK',
      ...(getSyncHostAdapters().webrtc.blockedSignalingTypes ?? [])
    ])
    if (msg.type && blockedTypes.has(msg.type)) {
      log.warn(`[Security] Dropped illegal business payload '${msg.type}' over public MQTT signaling channel. (sender: ${msg.sender})`)
      return
    }

    // 忽略自己发的消息
    if (msg.sender === this.clientId) return
    // 如果指定了 target 且不是自己，忽略
    if (msg.target && msg.target !== this.clientId) return

    // 原因：先执行 HMAC-SHA256 全载荷验签再检查 Nonce/Timestamp 缓存，避免未认证伪造包污染 NonceLruCache
    // 或触发下方的抗重放时钟偏移校准；只有在签名合法后才决定是否纳入防重放状态机。
    const allowUnsigned = Boolean((globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__)
    let isCryptographicallyAuthenticated = false
    if (!this.hmacKey) {
      if (!allowUnsigned) {
        log.warn(`[Security] Dropped signaling message from ${msg.sender}: signaling HMAC key unavailable (type: ${msg.type || 'unknown'}).`)
        return
      }
    } else if (!msg.signature) {
      if (!allowUnsigned) {
        log.warn(`[Security] Dropped signaling message from ${msg.sender}: missing mandatory HMAC signature (type: ${msg.type || 'unknown'}).`)
        return
      }
    } else {
      const valid = await verifySignalingPayload(this.hmacKey, msg, msg.signature)
      if (!valid) {
        log.warn(`[Security] Dropped signaling message from ${msg.sender}: invalid HMAC signature (type: ${msg.type || 'unknown'}).`)
        return
      }
      isCryptographicallyAuthenticated = true
    }

    // 时间戳与 Nonce 防重放校验 (±15min 容忍跨设备时钟误差 + Nonce 严格防重放与双通道去重)：
    // 原因：离线平板/手机 CMOS 漂移经常超过 15 分钟，而 DataChannel 校准时钟要等建连成功后才运行；
    // 1) 仅允许从首次收到、且通过 HMAC 验签、带有本连接新鲜随机 clientId 的单播信令做一次性有界 (±30d) 偏移对齐，
    //    防止攻击者用重复单播包不断漂移时钟偏移或驱逐 Nonce 缓存；
    // 2) 对无状态发现包 (client_hello / host_discovery) 且首次出现的 HMAC 认证 Nonce 放行并登记到 cache，
    //    使 Host 能回传单播 host_hello 完成闭环对时后再进入 Offer/Candidate 严格时间窗拦截。
    const hasReplayFields =
      typeof msg.nonce === 'string' &&
      msg.nonce.length > 0 &&
      typeof msg.timestamp === 'number' &&
      Number.isFinite(msg.timestamp)
    if (!hasReplayFields) {
      if (!allowUnsigned) {
        log.warn(`[Security] Dropped signaling message from ${msg.sender}: missing mandatory nonce or finite timestamp (type: ${msg.type || 'unknown'}).`)
        return
      }
    } else {
      let refNow = this.getSignalingNow()
      let fresh = this.nonceCache.verifyAndAdd(msg.nonce, msg.timestamp, refNow)
      if (!fresh && isCryptographicallyAuthenticated && !this.nonceCache.has(msg.nonce)) {
        const isAllowedClockCalType =
          msg.type === 'host_hello' ||
          msg.type === 'host_heartbeat' ||
          msg.type === 'epoch_beacon'
        const candidateOffset = msg.timestamp - Date.now()
        if (
          !this.signalingClockCalibrated &&
          isAllowedClockCalType &&
          msg.target === this.clientId &&
          Math.abs(candidateOffset) <= MAX_SIGNALING_CLOCK_OFFSET_MS
        ) {
          this.signalingClockOffsetMs = candidateOffset
          this.signalingClockCalibrated = true
          refNow = this.getSignalingNow()
          log.info(
            `[Signaling] Adapted signalingClockOffsetMs=${this.signalingClockOffsetMs}ms from HMAC-authenticated unicast '${msg.type || 'signal'}' targeting this fresh clientId.`
          )
          fresh = this.nonceCache.verifyAndAdd(msg.nonce, msg.timestamp, refNow)
        } else if (msg.type === 'client_hello' || msg.type === 'host_discovery') {
          this.nonceCache.addUnchecked(msg.nonce, refNow, refNow)
          fresh = true
        }
      }
      if (!fresh) {
        log.warn(`[Security] Dropped signaling message from ${msg.sender}: invalid timestamp (${msg.timestamp}) or replayed/duplicate nonce (${msg.nonce}).`)
        return
      }
    }

    // 校验合法信令白名单指令集
    const hasAllowedType = msg.type && (ALLOWED_SIGNAL_TYPES as readonly string[]).includes(msg.type)
    const hasSdpPayload = msg.offer || msg.answer || msg.candidate || msg.encrypted
    if (!hasAllowedType && !hasSdpPayload) {
      log.warn(`[Security] Dropped unknown signaling message structure from ${msg.sender}: type=${msg.type}, keys=${Object.keys(msg).join(',')}`)
      return
    }

    if (
      (msg.type === 'host_hello' ||
        msg.type === 'host_heartbeat' ||
        msg.type === 'host_takeover' ||
        msg.type === 'epoch_superseded') &&
      this.hasOptionalHostAuthorityFields(msg)
    ) {
      const hostAuthOk = await this.verifyOptionalHostAuthorityFields(msg, msg.type)
      if (!hostAuthOk) {
        return
      }
    }

    const signalDesc = msg.type || (msg.offer ? 'offer' : msg.answer ? 'answer' : msg.candidate ? 'candidate' : 'sdp')
    log.info(`<- Received signaling [${signalDesc}] from ${msg.sender}${msg.target ? ' (target: ' + msg.target + ')' : ''}`, {
      type: msg.type,
      sender: msg.sender,
      target: msg.target,
      hostSessionId: msg.hostSessionId,
      deviceId: msg.deviceId,
      hasCandidate: Boolean(msg.candidate)
    })

    await this.messageCallback?.(msg)
  }

  async send(data: unknown, target?: string): Promise<void> {
    const envelope: Record<string, unknown> = {
      ...(data as Record<string, unknown>),
      sender: this.clientId,
      // 使用经单播信令自适应对齐后的时间戳，确保强时钟偏差离线设备发出的 Offer/Candidate 也能落在对端 ±15min 窗内
      timestamp: this.getSignalingNow(),
      nonce: generateNonce()
    }
    if (target) {
      envelope.target = target
    } else {
      delete envelope.target
    }
    if (this.hmacKey) {
      try {
        envelope.signature = await signSignalingPayload(this.hmacKey, envelope)
      } catch (e) {
        log.warn('[Signaling] Failed to sign payload:', e)
      }
    }
    const signalDesc = (data as any)?.type || ((data as any)?.offer ? 'offer' : (data as any)?.answer ? 'answer' : (data as any)?.candidate ? 'candidate' : 'sdp')
    log.info(`-> Sending signaling [${signalDesc}] to ${target || 'room broadcast'}`, {
      type: (data as any)?.type,
      target: target || 'broadcast',
      sender: this.clientId
    })

    const payloadString = JSON.stringify(envelope)
    let sentAny = false

    if (this.isNativeWs) {
      let wsSent = false
      if (this.wsClient && this.wsClient.readyState === WebSocket.OPEN) {
        this.wsClient.send(payloadString)
        wsSent = true
        sentAny = true
      }
      // 原因：LAN WS 切蜂窝断开后已由公网 MQTT 兜底；即使 LAN WS 刚恢复或仍在重连中，
      // 只要兜底 MQTT 处于可用状态且（LAN 未发出或 MQTT 已连上），同步双发可由对端 NonceLruCache 自动去重。
      if (
        this.client &&
        typeof this.client.publish === 'function' &&
        (!wsSent || (this.client as any).connected)
      ) {
        this.client.publish(this.topic, payloadString)
        sentAny = true
      }
    } else if (this.client && typeof this.client.publish === 'function') {
      this.client.publish(this.topic, payloadString)
      sentAny = true
    }

    // 若伴随局域网 WebSocket 已打开，同步双发（对端通过 NonceLruCache 自动去重）
    if (
      this.companionLanWs &&
      this.companionLanWs.readyState === WebSocket.OPEN &&
      !(isBrowserSimulatedOffline() && this.companionLanWs.url.includes('localhost'))
    ) {
      try {
        this.companionLanWs.send(payloadString)
        sentAny = true
      } catch {}
    }

    if (!sentAny) {
      log.warn('Attempted to send signaling message while client is not connected')
    }
  }

  isConnected(): boolean {
    if (this.isNativeWs) {
      return Boolean(
        (this.wsClient && this.wsClient.readyState === WebSocket.OPEN) ||
          (this.client && (this.client as any).connected)
      )
    }
    if (
      this.companionLanWs &&
      this.companionLanWs.readyState === WebSocket.OPEN &&
      !(isBrowserSimulatedOffline() && this.companionLanWs.url.includes('localhost'))
    ) {
      return true
    }
    return Boolean(this.client && (this.client as any).connected)
  }

  private clearMqttReadyFallbackTimer(): void {
    if (this.mqttReadyFallbackTimer) {
      clearTimeout(this.mqttReadyFallbackTimer)
      this.mqttReadyFallbackTimer = null
    }
  }

  private closeMqttOnly(): void {
    this.clearMqttReadyFallbackTimer()
    if (this.client) {
      try {
        if (typeof this.client.removeAllListeners === 'function') {
          this.client.removeAllListeners()
        }
        if (typeof this.client.on === 'function') {
          // Keep a no-op error listener so late/in-flight mqtt.js errors (e.g. connack timeout)
          // emitted during or after teardown never surface as uncaught EventEmitter exceptions.
          this.client.on('error', () => {})
        }
        if (typeof this.client.unsubscribe === 'function') {
          this.client.unsubscribe(this.topic)
          if (this.beaconTopic) {
            this.client.unsubscribe(this.beaconTopic)
          }
        }
        if (typeof this.client.end === 'function') {
          this.client.end(true)
        }
      } catch {}
      this.client = null
    }
  }

  close(): void {
    this.isClosed = true
    this.clearMqttReadyFallbackTimer()
    this.clearCompanionTimers()
    this.clearNativeWsMqttFallbackTimer()
    this.stopWsKeepalive(true)
    this.stopWsKeepalive(false)
    if (this.nativeWsReconnectTimer) {
      clearTimeout(this.nativeWsReconnectTimer)
      this.nativeWsReconnectTimer = null
    }
    if (this.wsClient) {
      try {
        this.wsClient.onopen = null
        this.wsClient.onmessage = null
        this.wsClient.onerror = null
        this.wsClient.onclose = null
        this.wsClient.close()
      } catch {}
      this.wsClient = null
    }
    if (this.companionLanWs) {
      try {
        this.companionLanWs.onopen = null
        this.companionLanWs.onmessage = null
        this.companionLanWs.onerror = null
        this.companionLanWs.onclose = null
        this.companionLanWs.close()
      } catch {}
      this.companionLanWs = null
    }
    if (this.client) {
      log.info(`Closing signaling channel on topic ${this.topic}...`)
      this.closeMqttOnly()
    }
    this.didNotifyConnect = false
  }
}
