import {
  deriveFallbackPublicKeyHex,
  exportEcdhPublicKey,
  generateEcdhKeyPair,
  generateNonce
} from '../utils/crypto'
import { getSyncNamespaceConfig } from './namespaceConfig'
import type { SyncDirectMessage, SyncRecordPayload } from './protocol'

export interface SyncIdentityInfo {
  userId?: string
  username?: string
  token?: string
}

export interface SyncDeviceIdentity {
  deviceId: string
  keyPair: CryptoKeyPair | null
  publicKeyHex: string
  signingKeyPair?: CryptoKeyPair | null
  signingPubKey?: string
  createdAt: number
}

export interface SyncPeerTrustRecord {
  eventId: string
  userId: string
  username: string
  deviceId: string
  publicKeyHex: string
  firstSeenAt: number
  lastSeenAt: number
  trustedAt: number
  trustLevel: 'TOFU_TRUSTED' | 'MANUAL_VERIFIED'
}

export type SyncTrustEvaluationResult =
  | {
      status: 'TRUSTED_MATCH'
      record: SyncPeerTrustRecord
    }
  | {
      status: 'TOFU_FIRST_SEEN'
      isNewDeviceForUser: boolean
      existingDeviceCount: number
      notice: string
    }
  | {
      status: 'KEY_ROTATION_ALERT'
      level: 'WARNING' | 'CRITICAL'
      previousKeyHex: string
      reason: string
      message: string
    }
  | {
      status: 'MULTI_USER_DEVICE_SWITCH'
      existingRecord: SyncPeerTrustRecord
      requestedUserId: string
      requestedUsername: string
      message: string
    }

export interface SyncNetworkInfo {
  primaryIp?: string
  allIps?: string[]
  primaryIpv6?: string | null
  allIpv6s?: string[]
}

export interface CrdtLoadStateResponse {
  exists: boolean
  eventId: string
  hostEpoch: number
  snapshotRevision: number
  snapshot: unknown | null
  updatedAt?: string | null
}

export interface CrdtSaveStateRequest {
  hostEpoch: number
  snapshotRevision: number
  snapshot: unknown
  dirtyRows: Record<string, string[]>
  fullProjection?: boolean
  /**
   * 仅携带脏行子树的增量卸载快照标记：
   * 原因：避免在页面关闭/切换期间发送整库快照突破浏览器 Fetch keepalive 64 KiB 硬上限；
   * 服务端收到后须与已有基准快照按 HLC 合并而非整库替换。
   */
  isDelta?: boolean
}

export interface CrdtSaveStateResponse {
  saved: boolean
  stale?: boolean
  /**
   * 服务端已在同版本并发或旧快照场景下合并了对端数据：
   * 原因：提示客户端异步回拉远端最新快照以吸收其他端同时写入的兄弟行/单元格，
   * 无需将并发写入粗暴拒绝为 409。
   */
  merged?: boolean
  error?: string
  eventId: string
  hostEpoch: number
  snapshotRevision: number
  projectedCounts?: Record<string, number>
}

export interface CrdtHttpTransport {
  loadState: (eventId: string) => Promise<CrdtLoadStateResponse | null>
  saveState: (
    eventId: string,
    payload: CrdtSaveStateRequest,
    options?: { keepalive?: boolean }
  ) => Promise<CrdtSaveStateResponse>
}

export interface WebRtcCustomHandlerContext {
  isHostMode: () => boolean
  currentInviteCode: () => string
  getCurrentEventId?: () => string
  sendMessage: (msg: any, targetId?: string) => Promise<void>
  callbacks: Record<string, any>
  [key: string]: any
}

export interface WebRtcCustomMessageHandler {
  id: string
  canHandle: (type: string | undefined) => boolean
  handle: (ctx: WebRtcCustomHandlerContext, msg: any, senderId?: string) => Promise<boolean>
  clearState?: () => void
}

export interface SyncIdentityAdapter {
  getIdentity: () => SyncIdentityInfo | null
  getAuthToken: () => string | null
  getHandshakeTicket: (
    roomCode: string,
    ecdhPublicKey: string
  ) => Promise<{ ticket: string; expiresIn?: number } | null>
  verifyTicket: (
    ticket: string,
    roomCode: string,
    ecdhPublicKey: string
  ) => Promise<{ valid: boolean; userId?: string; username?: string; eventId?: string; error?: string }>
  verifyToken: (token: string) => Promise<{ valid: boolean; userId?: string; username?: string }>
  authenticateCredentials?: (
    username: string,
    password: string
  ) => Promise<{ id: string; username: string; token?: string }>
}

export interface SyncSnapshotAdapter {
  fetchSnapshot?: (roomId: string) => Promise<CrdtLoadStateResponse | null>
  pushSnapshot?: (
    roomId: string,
    payload: CrdtSaveStateRequest,
    options?: { keepalive?: boolean }
  ) => Promise<CrdtSaveStateResponse>
}

export interface SyncPlatformAdapter {
  isMobileDevice: () => boolean
  isStaticCloudHost: () => boolean
  getNetworkInfo?: () => Promise<SyncNetworkInfo | null>
  registerBeforeLogoutHook: (hook: () => Promise<void> | void) => () => void
}

export interface SyncTrustAdapter {
  getOrCreateDeviceIdentity: () => Promise<SyncDeviceIdentity>
  evaluatePeerKeyTrust: (params: {
    eventId: string
    userId: string
    username: string
    deviceId: string
    publicKeyHex: string
    isInSessionFlapping?: boolean
  }) => Promise<SyncTrustEvaluationResult>
  savePeerTrustRecord: (record: SyncPeerTrustRecord) => Promise<void>
}

export interface SyncNotificationsAdapter {
  onDirectMessageReceived?: (msg: SyncDirectMessage) => void
}

export interface SyncRecordsAdapter {
  persistSyncedRecords?: (records: SyncRecordPayload[]) => Promise<void>
}

export interface SyncWebRtcAdapter {
  blockedSignalingTypes?: readonly string[]
  customMessageHandlers?: WebRtcCustomMessageHandler[]
  /**
   * 静默收发日志的消息类型白名单：
   * 原因：远端开发日志桥接帧（如 DEV_LOG_BATCH / DEV_LOG_ACK）本身就是日志传输载体；若按普通消息每轮
   * 打印 Sending / Received 控制台日志，会被客户端 console 拦截器再次采集并每 250ms 触发下一轮上传，
   * 形成“日志采集→上传→打印→再采集”的自我放大死循环。通过适配器注入保持内核领域无关。
   */
  silentLogMessageTypes?: readonly string[]
  /**
   * Host-side inbound DataChannel authorization hook. When returning false, the message is
   * dropped before triggering local callbacks or forwarding to other connected peers.
   *
   * Why: 表级/角色级业务权限规则通过宿主适配器注入，而不是硬编码在同步内核中，
   * 既保持内核严格领域无关，又能在状态落盘与 P2P 转发之前执行默认拒绝（fail-closed）鉴权。
   */
  isInboundMessageAuthorized?: (params: {
    isHostMode: boolean
    senderPeerId?: string
    senderUserId?: string
    message: Record<string, unknown>
  }) => boolean
}

export interface SyncCrdtAdapter {
  excludedDiffTables?: readonly string[]
}

export interface SyncHostAdapters {
  identity: SyncIdentityAdapter
  snapshot: SyncSnapshotAdapter
  platform: SyncPlatformAdapter
  trust: SyncTrustAdapter
  notifications: SyncNotificationsAdapter
  records: SyncRecordsAdapter
  webrtc: SyncWebRtcAdapter
  crdt: SyncCrdtAdapter
}

export interface PartialSyncHostAdapters {
  identity?: Partial<SyncIdentityAdapter>
  snapshot?: Partial<SyncSnapshotAdapter>
  platform?: Partial<SyncPlatformAdapter>
  trust?: Partial<SyncTrustAdapter>
  notifications?: Partial<SyncNotificationsAdapter>
  records?: Partial<SyncRecordsAdapter>
  webrtc?: Partial<SyncWebRtcAdapter>
  crdt?: Partial<SyncCrdtAdapter>
}

let defaultDeviceIdentity: SyncDeviceIdentity | null = null
const defaultTrustedPeers = new Map<string, SyncPeerTrustRecord>()

function readDefaultIdentityFromStorage(): SyncIdentityInfo | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(getSyncNamespaceConfig().storageKeys.authUser)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      userId: typeof parsed.id === 'string' ? parsed.id : typeof parsed.userId === 'string' ? parsed.userId : undefined,
      username: typeof parsed.username === 'string' ? parsed.username : undefined,
      token: typeof parsed.token === 'string' ? parsed.token : undefined
    }
  } catch {
    return null
  }
}

async function getOrCreateDefaultDeviceIdentity(): Promise<SyncDeviceIdentity> {
  if (defaultDeviceIdentity) return defaultDeviceIdentity
  const deviceId = `dev_${Date.now().toString(36)}_${generateNonce(6)}`
  let keyPair: CryptoKeyPair | null = null
  let publicKeyHex = ''
  try {
    keyPair = await generateEcdhKeyPair()
    publicKeyHex = await exportEcdhPublicKey(keyPair.publicKey)
  } catch {
    publicKeyHex = deriveFallbackPublicKeyHex(deviceId)
  }
  defaultDeviceIdentity = {
    deviceId,
    keyPair,
    publicKeyHex,
    createdAt: Date.now()
  }
  return defaultDeviceIdentity
}

async function evaluateDefaultPeerKeyTrust(params: {
  eventId: string
  userId: string
  username: string
  deviceId: string
  publicKeyHex: string
  isInSessionFlapping?: boolean
}): Promise<SyncTrustEvaluationResult> {
  const key = `${params.eventId}::${params.userId || 'anon'}::${params.deviceId}`
  const existing = defaultTrustedPeers.get(key)
  if (!existing) {
    return {
      status: 'TOFU_FIRST_SEEN',
      isNewDeviceForUser: false,
      existingDeviceCount: 0,
      notice: 'First-seen peer trusted via in-memory TOFU'
    }
  }
  if (existing.publicKeyHex === params.publicKeyHex) {
    return { status: 'TRUSTED_MATCH', record: existing }
  }
  return {
    status: 'KEY_ROTATION_ALERT',
    level: params.isInSessionFlapping ? 'CRITICAL' : 'WARNING',
    previousKeyHex: existing.publicKeyHex,
    reason: 'Peer public key changed',
    message: 'Peer ECDH public key rotated since previous session'
  }
}

async function saveDefaultPeerTrustRecord(record: SyncPeerTrustRecord): Promise<void> {
  const key = `${record.eventId}::${record.userId || 'anon'}::${record.deviceId}`
  defaultTrustedPeers.set(key, record)
}

export function createDefaultSyncHostAdapters(): SyncHostAdapters {
  return {
    identity: {
      getIdentity: readDefaultIdentityFromStorage,
      getAuthToken: () => readDefaultIdentityFromStorage()?.token ?? null,
      getHandshakeTicket: async () => null,
      verifyTicket: async () => ({ valid: false, error: 'Ticket verifier not configured' }),
      verifyToken: async () => ({ valid: false }),
      authenticateCredentials: async () => {
        throw new Error('Credential authentication adapter not configured')
      }
    },
    snapshot: {},
    platform: {
      isMobileDevice: () => false,
      isStaticCloudHost: () => false,
      getNetworkInfo: async () => null,
      registerBeforeLogoutHook: () => () => {}
    },
    trust: {
      getOrCreateDeviceIdentity: getOrCreateDefaultDeviceIdentity,
      evaluatePeerKeyTrust: evaluateDefaultPeerKeyTrust,
      savePeerTrustRecord: saveDefaultPeerTrustRecord
    },
    notifications: {},
    records: {},
    webrtc: {
      blockedSignalingTypes: [
        'SYNC_DATA',
        'DIRECT_MESSAGE',
        'REQUEST_SYNC',
        'ACK_SYNC',
        'CRDT_SYNC_MSG',
        'CRDT_SYNC_CHUNK'
      ],
      customMessageHandlers: [],
      silentLogMessageTypes: []
    },
    crdt: {
      excludedDiffTables: ['member_identities']
    }
  }
}

let activeHostAdapters: SyncHostAdapters = createDefaultSyncHostAdapters()
const dynamicHandlers = new Map<string, WebRtcCustomMessageHandler>()

export function getSyncHostAdapters(): SyncHostAdapters {
  return activeHostAdapters
}

export function configureSyncHostAdapters(partial: PartialSyncHostAdapters): SyncHostAdapters {
  const prev = activeHostAdapters
  activeHostAdapters = {
    identity: { ...prev.identity, ...(partial.identity ?? {}) },
    snapshot: { ...prev.snapshot, ...(partial.snapshot ?? {}) },
    platform: { ...prev.platform, ...(partial.platform ?? {}) },
    trust: { ...prev.trust, ...(partial.trust ?? {}) },
    notifications: { ...prev.notifications, ...(partial.notifications ?? {}) },
    records: { ...prev.records, ...(partial.records ?? {}) },
    webrtc: {
      ...prev.webrtc,
      ...(partial.webrtc ?? {}),
      blockedSignalingTypes: partial.webrtc?.blockedSignalingTypes ?? prev.webrtc.blockedSignalingTypes,
      customMessageHandlers: partial.webrtc?.customMessageHandlers ?? prev.webrtc.customMessageHandlers,
      silentLogMessageTypes: partial.webrtc?.silentLogMessageTypes ?? prev.webrtc.silentLogMessageTypes
    },
    crdt: {
      ...prev.crdt,
      ...(partial.crdt ?? {}),
      excludedDiffTables: partial.crdt?.excludedDiffTables ?? prev.crdt.excludedDiffTables
    }
  }
  return activeHostAdapters
}

export function resetSyncHostAdapters(): SyncHostAdapters {
  clearWebRtcMessageHandlerStates()
  dynamicHandlers.clear()
  defaultDeviceIdentity = null
  defaultTrustedPeers.clear()
  activeHostAdapters = createDefaultSyncHostAdapters()
  return activeHostAdapters
}

export function registerWebRtcMessageHandler(handler: WebRtcCustomMessageHandler): () => void {
  dynamicHandlers.set(handler.id, handler)
  return () => {
    unregisterWebRtcMessageHandler(handler.id)
  }
}

export function unregisterWebRtcMessageHandler(id: string): void {
  const existing = dynamicHandlers.get(id)
  existing?.clearState?.()
  dynamicHandlers.delete(id)
}

export function getWebRtcMessageHandlers(): WebRtcCustomMessageHandler[] {
  const configured = activeHostAdapters.webrtc.customMessageHandlers ?? []
  if (dynamicHandlers.size === 0) {
    return [...configured]
  }
  const merged = new Map<string, WebRtcCustomMessageHandler>()
  for (const h of configured) {
    merged.set(h.id, h)
  }
  for (const h of dynamicHandlers.values()) {
    merged.set(h.id, h)
  }
  return Array.from(merged.values())
}

export function clearWebRtcMessageHandlerStates(): void {
  for (const h of getWebRtcMessageHandlers()) {
    h.clearState?.()
  }
}
