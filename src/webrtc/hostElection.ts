import type { ConnectionStatus, SyncRoomMetadata } from '../sync/protocol'
import { getSyncHostAdapters } from '../sync/adapters'
import type { DataChannelSender } from '../transport/dataChannelSender'
import type { ClientEntry, WebRtcCallbacks } from './types'
import type { EpochBeaconPayload, SignalingChannel } from './signaling'
import type { PeerConnectionManager } from './peerManager'
import {
  extractRoomExtraMetadata,
  getEpochWitnessRecord,
  getHighestSeenEpoch,
  saveEpochWitnessRecord,
  isPlaceholderEventId,
  isPlaceholderHostUserId,
  MAX_VALID_HOST_EPOCH,
  type EventEpochWitnessRecord
} from './epochStore'
import { createLogger } from '../utils/logger'

const log = createLogger('WebRTC:Election')

/**
 * Maximum epoch jump accepted from an unverified (room-HMAC-only) control frame in a single step.
 * Why: Prevents an attacker who learned the shared inviteCode from broadcasting a single
 * hostEpoch = MAX_VALID_HOST_EPOCH (1e9) packet to permanently lock out legitimate Host recovery.
 */
export const MAX_UNVERIFIED_EPOCH_JUMP = 1000

function isValidIncomingEpoch(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= MAX_VALID_HOST_EPOCH
  )
}

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * 确定性全序主机权威比较器 (Deterministic Total-Order Host Authority Comparator)
 * 返回值:
 *   > 0: A 的权威高于 B (A 胜出保持/当选主机，B 必须降级从机)
 *   < 0: B 的权威高于 A (B 胜出，A 必须降级从机)
 *   = 0: 同一会话
 */
export function compareHostAuthority(
  epochA: number,
  deviceIdA: string,
  sessionIdA: string,
  epochB: number,
  deviceIdB: string,
  sessionIdB: string
): number {
  // 1. 任期号优先：高任期号绝对压制低任期号
  if (epochA !== epochB) {
    return epochA - epochB
  }
  // 2. 仲裁第一平局项：确定性 UTF-16 码点序（避免 localeCompare 因系统语言区域不同造成脑裂）
  const sessionCmp = compareCodePoint(sessionIdB, sessionIdA)
  if (sessionCmp !== 0) {
    return sessionCmp
  }
  // 3. 仲裁第二平局项：设备 ID 确定性码点序
  return compareCodePoint(deviceIdB, deviceIdA)
}

export interface HostElectionControllerDeps {
  getSignaling: () => SignalingChannel | null
  getIsHostMode: () => boolean
  setIsHostMode: (val: boolean) => void
  getHostSessionId: () => string
  setHostSessionId: (id: string) => void
  setCurrentHostSessionId: (id: string) => void
  getLocalDeviceId: () => string
  getLocalEcdhPubHex: () => string
  getHostIpv6: () => string | null | undefined
  getCurrentInviteCode: () => string
  getCurrentEventMetadata: () => SyncRoomMetadata | null
  getMaxKnownHlcPt?: () => number
  onWitnessMetadataDiscovered?: (witness: EventEpochWitnessRecord) => void | Promise<void>
  onHostClockAlignWithWitnesses?: (witnessPts: number[]) => void
  attachHostAuthoritySignature?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>
  getLocalHostKeyFingerprint?: () => string
  resolveCurrentUsername: () => string
  resolveCurrentUserId: () => string
  getClientPc: () => RTCPeerConnection | null
  getClientDc: () => RTCDataChannel | null
  setClientSender: (sender: DataChannelSender | null) => void
  clients: Map<string, ClientEntry>
  stagedClients: Map<string, ClientEntry>
  scoutIdToClientIds: Map<string, Set<string>>
  clientIdToScoutId: Map<string, string>
  clientIdToScoutName: Map<string, string>
  hostQueues: Map<string, Promise<void>>
  preOfferCandidates: Map<string, any[]>
  peerMgr: PeerConnectionManager
  setStatus: (s: ConnectionStatus) => void
  updateHostStatus: () => void
  callbacks: WebRtcCallbacks<any, any>
  clientSession: {
    setupClientConnection: (forceRelay?: boolean) => Promise<void>
    handleClientSignalingMessage: (data: any) => Promise<void>
    stopDataChannelHeartbeat: () => void
    hardResetChannels: () => void
  }
  hostSignalingHandler: (data: any) => void
}

/**
 * 主备选举、分赛事 Epoch Fencing 控制面、Witness 发现与信令仲裁控制器
 */
export function createHostElectionController(deps: HostElectionControllerDeps) {
  let isStandbyHostMode = false
  let isProbing = false
  let probeTimer: any = null
  let hostHeartbeatTimer: any = null
  let standbyWatchdogTimer: any = null
  let lastActiveHostHeartbeat = 0
  let standbyHostLeftNotified = false
  let activeHostSessionId = ''
  let activeHostDeviceId = ''

  let localEpoch = 0
  let priorStoredHostDeviceId = ''
  let maxDiscoveredEpoch = 0
  let discoveredDifferentHostDevice = false
  // Deduplicate witness timestamps by peer/device identity so one peer cannot send duplicates to defeat median outlier filtering.
  const collectedWitnessPts = new Map<string, number>()

  function currentInviteCode(): string {
    return (deps.getCurrentInviteCode() || '').trim().toUpperCase()
  }

  function persistEpochToStore(ep: number, extra?: Partial<EventEpochWitnessRecord>) {
    const code = currentInviteCode()
    if (!code) return
    const meta = deps.getCurrentEventMetadata()
    const mergedExtra = {
      ...(extractRoomExtraMetadata(meta) ?? {}),
      ...(extractRoomExtraMetadata(extra) ?? {})
    }
    const activeHostFp =
      extra?.hostKeyFingerprint ||
      (deps.getIsHostMode() ? deps.getLocalHostKeyFingerprint?.() || undefined : undefined)
    saveEpochWitnessRecord({
      inviteCode: code,
      authoritativeEventId: extra?.authoritativeEventId ?? meta?.id ?? '',
      eventName: extra?.eventName ?? meta?.name ?? '',
      hostUserId: extra?.hostUserId ?? meta?.hostId ?? '',
      ...(activeHostFp ? { hostKeyFingerprint: activeHostFp } : {}),
      ...(Object.keys(mergedExtra).length > 0 ? { extra: mergedExtra } : {}),
      highestSeenEpoch: ep,
      activeHostSessionId: extra?.activeHostSessionId,
      activeHostDeviceId: extra?.activeHostDeviceId
    })
  }

  function setLocalEpoch(ep: number, extra?: Partial<EventEpochWitnessRecord>) {
    localEpoch = Math.max(0, Math.floor(ep))
    persistEpochToStore(localEpoch, extra)
  }

  function effectiveHighestSeenEpoch(): number {
    const code = currentInviteCode()
    const storedMax = code ? getHighestSeenEpoch(code) : 0
    return Math.max(localEpoch, maxDiscoveredEpoch, storedMax)
  }

  function resolveLocalAuthoritativeHostId(): string {
    const metaHost = deps.getCurrentEventMetadata()?.hostId
    if (metaHost && !isPlaceholderHostUserId(metaHost)) return metaHost.trim()
    const curUid = deps.resolveCurrentUserId()
    if (curUid && !isPlaceholderHostUserId(curUid)) return curUid.trim()
    return ''
  }

  function resolveLocalAuthoritativeEventId(): string {
    const metaId = deps.getCurrentEventMetadata()?.id
    return metaId && !isPlaceholderEventId(metaId) ? metaId.trim() : ''
  }

  /**
   * Reject control-plane preemption from a foreign account or conflicting authoritative event ID.
   * Why: Legitimate multi-device Standby failover shares the same hostUserId and eventId;
   * a rogue peer holding only the inviteCode cannot demote the real Host by advertising another owner/event.
   */
  function isForeignAuthorityForActiveHost(incomingHostUserId?: unknown, incomingEventId?: unknown): boolean {
    if (!deps.getIsHostMode() && !isProbing) return false
    const inHost = typeof incomingHostUserId === 'string' ? incomingHostUserId.trim() : ''
    const inEvt = typeof incomingEventId === 'string' ? incomingEventId.trim() : ''
    const localHost = resolveLocalAuthoritativeHostId()
    const localEvt = resolveLocalAuthoritativeEventId()
    if (localHost && inHost && !isPlaceholderHostUserId(inHost) && inHost !== localHost) {
      return true
    }
    if (localEvt && inEvt && !isPlaceholderEventId(inEvt) && inEvt !== localEvt) {
      return true
    }
    return false
  }

  function isSuspiciousEpochJump(incomingEpoch: number, highestKnown: number, data: any): boolean {
    const sigVerified = Boolean(data?._hostSignatureVerified)
    const inHost = typeof data?.hostUserId === 'string' ? data.hostUserId.trim() : typeof data?.userId === 'string' ? data.userId.trim() : ''
    const localHost = resolveLocalAuthoritativeHostId()
    const isVerifiedSameHost = sigVerified && Boolean(localHost && inHost && inHost === localHost)
    if (isVerifiedSameHost) return false
    const baseline = Math.max(1, highestKnown)
    return incomingEpoch > baseline + MAX_UNVERIFIED_EPOCH_JUMP
  }

  async function signControlPayload<T extends Record<string, unknown>>(payload: T): Promise<T> {
    if (!deps.attachHostAuthoritySignature) return payload
    try {
      return (await deps.attachHostAuthoritySignature(payload)) as T
    } catch {
      return payload
    }
  }

  function sendSignedControl(payload: Record<string, unknown>, target?: string): void {
    const signaling = deps.getSignaling()
    if (!signaling) return
    void signControlPayload(payload)
      .then((signed) => signaling.send(signed, target))
      .catch(() => {})
  }

  function publishRetainedEpochBeacon(ep: number) {
    const signaling = deps.getSignaling()
    const code = currentInviteCode()
    if (!signaling || !code) return
    const meta = deps.getCurrentEventMetadata()
    const metaExtra = extractRoomExtraMetadata(meta)
    const baseBeacon: Record<string, unknown> = {
      type: 'epoch_beacon',
      inviteCode: code,
      hostEpoch: ep,
      hostSessionId: deps.getHostSessionId(),
      hostDeviceId: deps.getLocalDeviceId(),
      hostUserId: meta?.hostId || deps.resolveCurrentUserId(),
      authoritativeEventId: meta?.id || '',
      eventName: meta?.name || '',
      publishedAt: Date.now(),
      ...(metaExtra ? { extra: metaExtra } : {})
    }
    void signControlPayload(baseBeacon)
      .then((signedBeacon) =>
        signaling.publishEpochBeacon({
          inviteCode: code,
          hostEpoch: ep,
          hostSessionId: deps.getHostSessionId(),
          hostDeviceId: deps.getLocalDeviceId(),
          hostUserId: meta?.hostId || deps.resolveCurrentUserId(),
          authoritativeEventId: meta?.id || '',
          eventName: meta?.name || '',
          ...(metaExtra ? { extra: metaExtra } : {}),
          ...(typeof signedBeacon.hostSigningPubKey === 'string'
            ? { hostSigningPubKey: signedBeacon.hostSigningPubKey }
            : {}),
          ...(typeof signedBeacon.hostKeyFingerprint === 'string'
            ? { hostKeyFingerprint: signedBeacon.hostKeyFingerprint }
            : {}),
          ...(typeof signedBeacon.hostSignature === 'string'
            ? { hostSignature: signedBeacon.hostSignature }
            : {}),
          ...(typeof signedBeacon.publishedAt === 'number'
            ? { publishedAt: signedBeacon.publishedAt }
            : {})
        })
      )
      .catch((err) => log.warn('Failed to publish retained epoch beacon:', err))
  }

  function sendSupersededNotice(targetSenderId: string | undefined, currentEp: number, activeSess?: string, activeDev?: string) {
    const signaling = deps.getSignaling()
    if (!signaling || !targetSenderId) return
    const meta = deps.getCurrentEventMetadata()
    sendSignedControl(
      {
        type: 'epoch_superseded',
        currentEpoch: currentEp,
        activeHostSessionId: activeSess ?? deps.getHostSessionId(),
        activeHostDeviceId: activeDev ?? deps.getLocalDeviceId(),
        ...(meta?.hostId ? { hostUserId: meta.hostId } : {}),
        ...(meta?.id && !isPlaceholderEventId(meta.id) ? { authoritativeEventId: meta.id } : {})
      },
      targetSenderId
    )
  }

  function buildEpochWitnessPayload() {
    const code = currentInviteCode()
    const stored = code ? getEpochWitnessRecord(code) : null
    const meta = deps.getCurrentEventMetadata()
    const effectiveMaxEpoch = Math.max(localEpoch, stored?.highestSeenEpoch ?? 0)
    const witnessExtra = extractRoomExtraMetadata({
      extra: {
        ...(extractRoomExtraMetadata(meta) ?? {}),
        ...(stored?.extra ?? {})
      }
    })
    const witnessFp = stored?.hostKeyFingerprint || (deps.getIsHostMode() ? deps.getLocalHostKeyFingerprint?.() || '' : '')
    return {
      ...(witnessExtra ?? {}),
      type: 'epoch_witness',
      inviteCode: code,
      highestEpoch: effectiveMaxEpoch,
      authoritativeEventId: stored?.authoritativeEventId || meta?.id || '',
      eventName: stored?.eventName || meta?.name || '',
      hostUserId: stored?.hostUserId || meta?.hostId || '',
      ...(witnessFp ? { hostKeyFingerprint: witnessFp } : {}),
      ...(witnessExtra ? { extra: witnessExtra } : {}),
      activeHostSessionId: stored?.activeHostSessionId || activeHostSessionId || '',
      activeHostDeviceId: stored?.activeHostDeviceId || activeHostDeviceId || '',
      maxKnownHlcPt: deps.getMaxKnownHlcPt?.() ?? 0,
      deviceId: deps.getLocalDeviceId()
    }
  }

  function startHostHeartbeat() {
    stopHostHeartbeat()
    const emitHeartbeat = () => {
      if (!deps.getIsHostMode() || !deps.getSignaling()) return
      sendSignedControl({
        type: 'host_heartbeat',
        hostSessionId: deps.getHostSessionId(),
        deviceId: deps.getLocalDeviceId(),
        ecdhPublicKey: deps.getLocalEcdhPubHex(),
        timestamp: Date.now(),
        hostEpoch: localEpoch,
        username: deps.resolveCurrentUsername(),
        userId: deps.resolveCurrentUserId()
      })
    }
    emitHeartbeat()
    hostHeartbeatTimer = setInterval(emitHeartbeat, 3000)
  }

  function stopHostHeartbeat() {
    if (hostHeartbeatTimer) {
      clearInterval(hostHeartbeatTimer)
      hostHeartbeatTimer = null
    }
  }

  function startStandbyWatchdog() {
    lastActiveHostHeartbeat = Date.now()
    standbyHostLeftNotified = false
    if (!standbyWatchdogTimer) {
      // 原因：Host 每 3000ms 发送一次心跳，旧版 5000ms 阈值只容忍不到 2 秒的单次网络/节流抖动；
      // 放宽至 7500ms（2.5 倍心跳周期）同时对 onActiveHostLeft 做单次边沿触发去抖，防止每隔 2000ms 重复广播失联事件。
      const timeoutMs = (globalThis as any).__TEST_WATCHDOG_TIMEOUT_MS__ ?? 7500
      const checkIntervalMs = (globalThis as any).__TEST_WATCHDOG_INTERVAL_MS__ ?? 2000
      standbyWatchdogTimer = setInterval(() => {
        if (isStandbyHostMode && lastActiveHostHeartbeat > 0 && Date.now() - lastActiveHostHeartbeat > timeoutMs) {
          if (!standbyHostLeftNotified) {
            standbyHostLeftNotified = true
            log.warn(`[Standby Watchdog] Active host heartbeat missing for >${timeoutMs}ms, notifying active host left`)
            deps.peerMgr.resetTransportInfo()
            deps.setStatus('degraded')
            deps.callbacks.onActiveHostLeft?.()
          }
        }
      }, checkIntervalMs)
    }
  }

  function stopStandbyWatchdog() {
    if (standbyWatchdogTimer) {
      clearInterval(standbyWatchdogTimer)
      standbyWatchdogTimer = null
    }
    lastActiveHostHeartbeat = 0
    standbyHostLeftNotified = false
  }

  function clearProbeTimer() {
    if (probeTimer) {
      clearTimeout(probeTimer)
      probeTimer = null
    }
  }

  async function enterStandbyMode(existingHostSessionId: string, existingDeviceId?: string) {
    if (getSyncHostAdapters().platform.isMobileDevice()) {
      log.info('Mobile device ignored enterStandbyMode; strictly acting as scout client.')
      return
    }
    log.info(`Entering standby mode. Existing active host: ${existingHostSessionId}`)
    stopHostHeartbeat()
    startStandbyWatchdog()
    clearProbeTimer()
    isProbing = false
    deps.setIsHostMode(false)
    isStandbyHostMode = true
    activeHostSessionId = existingHostSessionId
    deps.setCurrentHostSessionId(existingHostSessionId)
    activeHostDeviceId = existingDeviceId || ''
    if (localEpoch > 0) {
      persistEpochToStore(localEpoch, {
        activeHostSessionId: existingHostSessionId,
        activeHostDeviceId: existingDeviceId
      })
    }
    deps.callbacks.onHostStandby?.({ hostSessionId: existingHostSessionId, hostDeviceId: existingDeviceId })

    const localEcdhPubHex = deps.getLocalEcdhPubHex()
    if (localEcdhPubHex) {
      deps.getSignaling()?.send({ type: 'client_hello', ecdhPublicKey: localEcdhPubHex, deviceId: deps.getLocalDeviceId() })
    }
    const clientPc = deps.getClientPc()
    const clientDc = deps.getClientDc()
    const isConnectedAndOpen = clientPc && clientPc.connectionState === 'connected' && clientDc && clientDc.readyState === 'open'
    if (!isConnectedAndOpen) {
      await deps.clientSession.setupClientConnection()
    }
  }

  async function demoteToStandby(newHostSessionId: string, newDeviceId?: string) {
    if (getSyncHostAdapters().platform.isMobileDevice()) {
      log.info('Mobile device ignored demoteToStandby.')
      return
    }
    log.info(`Demoted to Standby by new host: ${newHostSessionId}`)
    stopHostHeartbeat()
    startStandbyWatchdog()
    clearProbeTimer()
    isProbing = false
    deps.setIsHostMode(false)
    isStandbyHostMode = true
    activeHostSessionId = newHostSessionId
    deps.setCurrentHostSessionId(newHostSessionId)
    activeHostDeviceId = newDeviceId || ''
    if (localEpoch > 0) {
      persistEpochToStore(localEpoch, {
        activeHostSessionId: newHostSessionId,
        activeHostDeviceId: newDeviceId
      })
    }

    deps.clients.forEach((c) => {
      if (c.dc) c.dc.onclose = null
      c.pc.onconnectionstatechange = null
      c.pc.oniceconnectionstatechange = null
      c.dc?.close()
      c.pc.close()
    })
    deps.clients.clear()
    deps.stagedClients.forEach((c) => {
      if (c.dc) c.dc.onclose = null
      c.pc.onconnectionstatechange = null
      c.pc.oniceconnectionstatechange = null
      c.dc?.close()
      c.pc.close()
    })
    deps.stagedClients.clear()
    deps.scoutIdToClientIds.clear()
    deps.clientIdToScoutId.clear()
    deps.clientIdToScoutName.clear()
    deps.hostQueues.clear()
    deps.preOfferCandidates.clear()

    deps.callbacks.onHostDemoted?.({ hostSessionId: newHostSessionId, hostDeviceId: newDeviceId })

    const localEcdhPubHex = deps.getLocalEcdhPubHex()
    if (localEcdhPubHex) {
      deps.getSignaling()?.send({ type: 'client_hello', ecdhPublicKey: localEcdhPubHex, deviceId: deps.getLocalDeviceId() })
    }
    await deps.clientSession.setupClientConnection()
  }

  async function takeoverHost(): Promise<void> {
    if (getSyncHostAdapters().platform.isMobileDevice()) {
      log.warn('Mobile devices are strictly prohibited from acting as host or taking over host.')
      return
    }
    log.info('Standby device initiating takeover to become Active Host!')
    stopStandbyWatchdog()
    deps.clientSession.stopDataChannelHeartbeat()
    deps.peerMgr.resetTransportInfo()
    deps.setStatus('waiting')
    const newHostSessionId = `host-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    deps.setHostSessionId(newHostSessionId)
    const nextEpoch = effectiveHighestSeenEpoch() + 1
    setLocalEpoch(nextEpoch, {
      activeHostSessionId: newHostSessionId,
      activeHostDeviceId: deps.getLocalDeviceId()
    })

    const signaling = deps.getSignaling()
    const takeoverPayload = await signControlPayload({
      type: 'host_takeover',
      oldHostSessionId: activeHostSessionId,
      newHostSessionId,
      deviceId: deps.getLocalDeviceId(),
      hostEpoch: nextEpoch,
      username: deps.resolveCurrentUsername(),
      userId: deps.resolveCurrentUserId()
    })
    await signaling?.send(takeoverPayload)

    deps.clientSession.hardResetChannels()
    deps.setClientSender(null)

    deps.scoutIdToClientIds.clear()
    deps.clientIdToScoutId.clear()
    deps.clientIdToScoutName.clear()
    deps.hostQueues.clear()
    deps.preOfferCandidates.clear()

    isStandbyHostMode = false
    deps.setIsHostMode(true)

    const helloPayload = await signControlPayload({
      type: 'host_hello',
      hostSessionId: newHostSessionId,
      hostIpv6: deps.getHostIpv6() || undefined,
      ecdhPublicKey: deps.getLocalEcdhPubHex(),
      deviceId: deps.getLocalDeviceId(),
      hostEpoch: nextEpoch,
      username: deps.resolveCurrentUsername(),
      userId: deps.resolveCurrentUserId()
    })
    await signaling?.send(helloPayload)
    publishRetainedEpochBeacon(nextEpoch)
    startHostHeartbeat()
    deps.callbacks.onHostPromoted?.()
    deps.updateHostStatus()
  }

  async function handleEpochBeacon(beacon: EpochBeaconPayload): Promise<void> {
    if (!beacon || typeof beacon.hostEpoch !== 'number') return
    if (isForeignAuthorityForActiveHost(beacon.hostUserId, beacon.authoritativeEventId)) {
      log.warn(
        `[Security] Ignored foreign epoch_beacon (hostUserId=${beacon.hostUserId}, eventId=${beacon.authoritativeEventId})`
      )
      return
    }
    const highestKnown = effectiveHighestSeenEpoch()
    if (isSuspiciousEpochJump(beacon.hostEpoch, highestKnown, beacon)) {
      log.warn(
        `[Security] Rejected suspicious epoch_beacon jump (${beacon.hostEpoch} vs known ${highestKnown})`
      )
      return
    }
    const code = currentInviteCode()
    const beaconExtra = extractRoomExtraMetadata(beacon)
    const merged = saveEpochWitnessRecord({
      inviteCode: beacon.inviteCode || code,
      authoritativeEventId: beacon.authoritativeEventId,
      eventName: beacon.eventName,
      hostUserId: beacon.hostUserId,
      ...(beacon.hostKeyFingerprint ? { hostKeyFingerprint: beacon.hostKeyFingerprint } : {}),
      ...(beaconExtra ? { extra: beaconExtra } : {}),
      highestSeenEpoch: beacon.hostEpoch,
      activeHostSessionId: beacon.hostSessionId,
      activeHostDeviceId: beacon.hostDeviceId
    })
    if (beacon.authoritativeEventId) {
      await deps.onWitnessMetadataDiscovered?.(merged)
    }

    maxDiscoveredEpoch = Math.max(maxDiscoveredEpoch, beacon.hostEpoch)
    if (beacon.hostDeviceId && beacon.hostDeviceId !== deps.getLocalDeviceId()) {
      discoveredDifferentHostDevice = true
    }

    if (
      deps.getIsHostMode() &&
      !isProbing &&
      beacon.hostEpoch > localEpoch &&
      beacon.hostSessionId &&
      beacon.hostSessionId !== deps.getHostSessionId()
    ) {
      log.warn(
        `Fenced by retained epoch_beacon (${beacon.hostEpoch} > local ${localEpoch}); demoting to Standby behind ${beacon.hostSessionId}`
      )
      setLocalEpoch(beacon.hostEpoch, {
        activeHostSessionId: beacon.hostSessionId,
        activeHostDeviceId: beacon.hostDeviceId
      })
      await demoteToStandby(beacon.hostSessionId, beacon.hostDeviceId)
    }
  }

  function createHostSignalingMessageHandler(sessionStartTime: number) {
    return async (data: any) => {
      if (!data) return
      const signaling = deps.getSignaling()
      const hostSessionId = deps.getHostSessionId()
      const localDeviceId = deps.getLocalDeviceId()
      const localEcdhPubHex = deps.getLocalEcdhPubHex()

      // 0. Handle HOST_DISCOVERY (both active host reaffirmation/fencing & standby witness reply)
      if (data.type === 'host_discovery') {
        if (data.sender === signaling?.clientId || data.hostSessionId === hostSessionId) {
          return
        }
        if (deps.getIsHostMode() && !isStandbyHostMode && !isProbing) {
          const reqKnownEpoch = Number(data.knownEpoch ?? 0) || 0
          if (reqKnownEpoch > 0 && reqKnownEpoch < localEpoch) {
            sendSupersededNotice(data.sender, localEpoch, hostSessionId, localDeviceId)
          }
          await signaling?.send(buildEpochWitnessPayload(), data.sender)
          // Why: Sign immediate discovery replies so `?b=lan&hp=...` clients (no MQTT retained beacon)
          // verify hostKeyMatchesPin on the first unicast frame instead of stalling until discovery timeout.
          const signedDiscoveryBeat = await signControlPayload({
            type: 'host_heartbeat',
            hostSessionId,
            deviceId: localDeviceId,
            ecdhPublicKey: localEcdhPubHex,
            timestamp: Date.now(),
            hostEpoch: localEpoch,
            username: deps.resolveCurrentUsername(),
            userId: deps.resolveCurrentUserId()
          })
          await signaling?.send(signedDiscoveryBeat, data.sender)
        } else if (isStandbyHostMode) {
          await signaling?.send(buildEpochWitnessPayload(), data.sender)
        }
        return
      }

      // 0b. Handle EPOCH_WITNESS
      if (data.type === 'epoch_witness') {
        if (data.sender === signaling?.clientId) return
        if (isForeignAuthorityForActiveHost(data.hostUserId, data.authoritativeEventId)) {
          log.warn(
            `[Security] Ignored foreign epoch_witness (hostUserId=${data.hostUserId}, eventId=${data.authoritativeEventId})`
          )
          return
        }
        const rawIncomingEpoch = data.highestEpoch ?? data.hostEpoch
        const incomingEpoch = isValidIncomingEpoch(Number(rawIncomingEpoch)) ? Number(rawIncomingEpoch) : 0
        if (incomingEpoch > 0 && isSuspiciousEpochJump(incomingEpoch, effectiveHighestSeenEpoch(), data)) {
          log.warn(
            `[Security] Rejected suspicious epoch_witness jump (${incomingEpoch} vs known ${effectiveHighestSeenEpoch()})`
          )
          return
        }
        const code = currentInviteCode()
        if (code && incomingEpoch > 0) {
          const witnessExtra = extractRoomExtraMetadata(data)
          const merged = saveEpochWitnessRecord({
            inviteCode: code,
            authoritativeEventId: data.authoritativeEventId,
            eventName: data.eventName,
            hostUserId: data.hostUserId,
            ...(typeof data.hostKeyFingerprint === 'string' && data.hostKeyFingerprint
              ? { hostKeyFingerprint: data.hostKeyFingerprint }
              : {}),
            ...(witnessExtra ? { extra: witnessExtra } : {}),
            highestSeenEpoch: incomingEpoch,
            activeHostSessionId: data.activeHostSessionId,
            activeHostDeviceId: data.activeHostDeviceId
          })
          if (data.authoritativeEventId || data.hostUserId) {
            await deps.onWitnessMetadataDiscovered?.(merged)
          }
        }
        if (incomingEpoch > maxDiscoveredEpoch) {
          maxDiscoveredEpoch = incomingEpoch
        }
        if (data.activeHostDeviceId && data.activeHostDeviceId !== localDeviceId) {
          discoveredDifferentHostDevice = true
        }
        const maxPt = Number(data.maxKnownHlcPt ?? 0)
        if (Number.isFinite(maxPt) && maxPt > 0) {
          const witnessId = String(data.deviceId || data.sender || 'anonymous')
          collectedWitnessPts.set(witnessId, maxPt)
        }

        if (
          deps.getIsHostMode() &&
          !isProbing &&
          !isStandbyHostMode &&
          incomingEpoch > localEpoch &&
          data.activeHostSessionId &&
          data.activeHostSessionId !== hostSessionId
        ) {
          log.warn(`Witness reported newer host epoch (${incomingEpoch} > local ${localEpoch}); demoting to Standby`)
          setLocalEpoch(incomingEpoch, {
            activeHostSessionId: data.activeHostSessionId,
            activeHostDeviceId: data.activeHostDeviceId
          })
          await demoteToStandby(data.activeHostSessionId, data.activeHostDeviceId)
        }
        return
      }

      // 0c. Handle EPOCH_SUPERSEDED (Fencing Suppression)
      if (data.type === 'epoch_superseded') {
        if (data.sender === signaling?.clientId) return
        if (isForeignAuthorityForActiveHost(data.hostUserId ?? data.userId, data.authoritativeEventId)) {
          log.warn(
            `[Security] Ignored foreign epoch_superseded (hostUserId=${data.hostUserId ?? data.userId}, eventId=${data.authoritativeEventId})`
          )
          return
        }
        const supersededEpoch = Number(data.currentEpoch ?? data.hostEpoch ?? 0) || 0
        const activeSess = String(data.activeHostSessionId || data.sender || '')
        const activeDev = data.activeHostDeviceId ? String(data.activeHostDeviceId) : undefined
        if (supersededEpoch <= 0) return
        if (!isValidIncomingEpoch(supersededEpoch) || isSuspiciousEpochJump(supersededEpoch, effectiveHighestSeenEpoch(), data)) {
          log.warn(
            `[Security] Rejected suspicious epoch_superseded jump (${supersededEpoch} vs known ${effectiveHighestSeenEpoch()})`
          )
          return
        }

        const shouldYield =
          supersededEpoch > localEpoch || (isProbing && supersededEpoch >= localEpoch)
        if (shouldYield && activeSess && activeSess !== hostSessionId) {
          log.warn(
            `Received EPOCH_SUPERSEDED (${supersededEpoch} >= local ${localEpoch}) from ${data.sender}; yielding to ${activeSess}`
          )
          setLocalEpoch(supersededEpoch, {
            activeHostSessionId: activeSess,
            activeHostDeviceId: activeDev
          })
          if (isProbing) {
            clearProbeTimer()
            isProbing = false
            await enterStandbyMode(activeSess, activeDev)
          } else if (deps.getIsHostMode() && !isStandbyHostMode) {
            await demoteToStandby(activeSess, activeDev)
          }
        }
        return
      }

      // 1. When another device is actively probing, if this device is the Active Host, reply immediately!
      if (data.type === 'host_probe') {
        if (data.sender === signaling?.clientId || data.hostSessionId === hostSessionId) {
          return
        }
        if (deps.getIsHostMode() && !isStandbyHostMode && data.hostSessionId !== hostSessionId) {
          // Why: Probe replies double as live Host proof during pinned room discovery; keep them ECDSA-signed.
          const signedProbeBeat = await signControlPayload({
            type: 'host_heartbeat',
            hostSessionId,
            deviceId: localDeviceId,
            ecdhPublicKey: localEcdhPubHex,
            timestamp: Date.now(),
            hostEpoch: localEpoch,
            username: deps.resolveCurrentUsername(),
            userId: deps.resolveCurrentUserId()
          })
          await signaling?.send(signedProbeBeat)
        }
        return
      }

      if (isProbing) {
        if (
          (data.type === 'host_heartbeat' || data.type === 'host_hello') &&
          data.hostSessionId !== hostSessionId
        ) {
          if (data.sender === signaling?.clientId) {
            return
          }
          // Stale messages from own device's prior session (e.g. before page reload) must NOT trigger standby demotion
          if (data.deviceId && data.deviceId === localDeviceId) {
            const msgTs = Number(data.timestamp || 0)
            if (msgTs && msgTs < sessionStartTime - 100) {
              log.info(`Ignoring stale host message from same device prior session during probe: ${data.hostSessionId}`)
              return
            }
          }
          // Fencing check even during probe: reject invalid/out-of-range epochs, and fence missing/lower epochs when room is above epoch 1.
          const hasProbeIncomingEpoch = data.hostEpoch !== undefined && data.hostEpoch !== null
          const incomingEpoch = hasProbeIncomingEpoch ? Number(data.hostEpoch) : 0
          const highestKnown = effectiveHighestSeenEpoch()
          if (hasProbeIncomingEpoch && !isValidIncomingEpoch(incomingEpoch)) {
            log.warn(`[Fencing] Dropped invalid hostEpoch='${String(data.hostEpoch)}' during probe from ${data.sender}`)
            return
          }
          if ((!hasProbeIncomingEpoch && highestKnown > 1) || (hasProbeIncomingEpoch && incomingEpoch < highestKnown)) {
            log.warn(
              `Fenced stale host during probe (incoming epoch=${hasProbeIncomingEpoch ? incomingEpoch : 'missing'} < known=${highestKnown}, sender=${data.hostSessionId})`
            )
            sendSupersededNotice(data.sender, highestKnown)
            return
          }

          if (incomingEpoch > 0) {
            setLocalEpoch(Math.max(localEpoch, incomingEpoch), {
              activeHostSessionId: data.hostSessionId,
              activeHostDeviceId: data.deviceId
            })
          }
          log.info(`Discovered existing host during probe: ${data.hostSessionId} (sender: ${data.sender})`)
          clearProbeTimer()
          isProbing = false
          await enterStandbyMode(data.hostSessionId, data.deviceId)
          return
        }
      }

      if (data.type === 'host_heartbeat' || data.type === 'host_hello') {
        const hasIncomingEpoch = data.hostEpoch !== undefined && data.hostEpoch !== null
        const parsedEpoch = hasIncomingEpoch ? Number(data.hostEpoch) : 1
        if (hasIncomingEpoch && !isValidIncomingEpoch(parsedEpoch)) {
          log.warn(`[Fencing] Dropped ${data.type} with invalid hostEpoch='${String(data.hostEpoch)}' from ${data.sender}`)
          return
        }
        // Default omitted legacy hostEpoch to 1 (never localEpoch) so epoch >= 2 hosts fence legacy packets while preserving epoch-1 tie-break tests.
        const incomingEpoch = hasIncomingEpoch ? parsedEpoch : 1
        if (isForeignAuthorityForActiveHost(data.hostUserId ?? data.userId, data.authoritativeEventId)) {
          log.warn(
            `[Security] Ignored foreign ${data.type} (userId=${data.hostUserId ?? data.userId}, eventId=${data.authoritativeEventId})`
          )
          return
        }
        if (hasIncomingEpoch && isSuspiciousEpochJump(incomingEpoch, effectiveHighestSeenEpoch(), data)) {
          log.warn(
            `[Security] Rejected suspicious ${data.type} epoch jump (${incomingEpoch} vs known ${effectiveHighestSeenEpoch()})`
          )
          return
        }
        const incomingDeviceId = String(data.deviceId ?? '')
        const incomingSessionId = String(data.hostSessionId ?? '')

        if (incomingSessionId && incomingSessionId !== hostSessionId) {
          if (data.sender === signaling?.clientId) {
            return
          }
          if (isStandbyHostMode) {
            const highestKnown = effectiveHighestSeenEpoch()
            if (hasIncomingEpoch && incomingEpoch > 0 && incomingEpoch < highestKnown) {
              log.warn(
                `Standby fenced obsolete host ${incomingSessionId} (epoch ${incomingEpoch} < known ${highestKnown})`
              )
              sendSupersededNotice(data.sender, highestKnown, activeHostSessionId, activeHostDeviceId)
              return
            }
            activeHostSessionId = incomingSessionId
            activeHostDeviceId = incomingDeviceId
            if (hasIncomingEpoch && incomingEpoch > 0) {
              setLocalEpoch(Math.max(localEpoch, incomingEpoch), {
                activeHostSessionId: incomingSessionId,
                activeHostDeviceId: incomingDeviceId
              })
            }
            lastActiveHostHeartbeat = Date.now()
            standbyHostLeftNotified = false
            if (data.type === 'host_hello') {
              await deps.clientSession.handleClientSignalingMessage(data)
            }
            return
          }
          if (deps.getIsHostMode()) {
            const cmp = compareHostAuthority(
              localEpoch,
              localDeviceId,
              hostSessionId,
              incomingEpoch,
              incomingDeviceId,
              incomingSessionId
            )
            if (cmp < 0) {
              log.info(
                `Local host session yields to higher-authority host: ${incomingSessionId} (epoch ${incomingEpoch} vs local ${localEpoch})`
              )
              if (hasIncomingEpoch) {
                setLocalEpoch(incomingEpoch, {
                  activeHostSessionId: incomingSessionId,
                  activeHostDeviceId: incomingDeviceId
                })
              }
              await demoteToStandby(incomingSessionId, incomingDeviceId)
              return
            } else if (cmp > 0) {
              // Same-epoch split-brain tie-breaker winner bumps epoch by +1 to permanently fence loser
              if (hasIncomingEpoch && incomingEpoch === localEpoch && localEpoch > 0) {
                const bumped = localEpoch + 1
                log.info(
                  `Same-epoch tie-break won against ${incomingSessionId} at epoch ${localEpoch}; bumping to epoch ${bumped}`
                )
                setLocalEpoch(bumped, {
                  activeHostSessionId: hostSessionId,
                  activeHostDeviceId: localDeviceId
                })
                publishRetainedEpochBeacon(bumped)
              } else {
                log.warn(
                  `Suppressed lower-authority heartbeat/hello (epoch: ${incomingEpoch} vs local ${localEpoch}, sender: ${incomingSessionId})`
                )
              }
              sendSupersededNotice(data.sender, localEpoch, hostSessionId, localDeviceId)
              // Why: Tie-break assertions announce authoritative Host state and must carry ECDSA signatures
              // so pinned peers/Standby Hosts can distinguish the real winner from spoofed heartbeats.
              const signedAuthorityBeat = await signControlPayload({
                type: 'host_heartbeat',
                hostSessionId,
                deviceId: localDeviceId,
                ecdhPublicKey: localEcdhPubHex,
                timestamp: Date.now(),
                hostEpoch: localEpoch,
                username: deps.resolveCurrentUsername(),
                userId: deps.resolveCurrentUserId()
              })
              await signaling?.send(signedAuthorityBeat)
              return
            }
          }
        }
        return
      }

      if (data.type === 'host_takeover') {
        if (data.sender === signaling?.clientId || data.newHostSessionId === hostSessionId) {
          return
        }
        const hasIncomingEpoch = data.hostEpoch !== undefined && data.hostEpoch !== null
        const incomingEpoch = hasIncomingEpoch ? Number(data.hostEpoch) : 0
        if (hasIncomingEpoch && !isValidIncomingEpoch(incomingEpoch)) {
          log.warn(`[Fencing] Dropped host_takeover with invalid hostEpoch='${String(data.hostEpoch)}' from ${data.sender}`)
          return
        }
        if (isForeignAuthorityForActiveHost(data.hostUserId ?? data.userId, data.authoritativeEventId)) {
          log.warn(
            `[Security] Ignored foreign host_takeover (userId=${data.hostUserId ?? data.userId}, eventId=${data.authoritativeEventId})`
          )
          return
        }
        if (hasIncomingEpoch && isSuspiciousEpochJump(incomingEpoch, effectiveHighestSeenEpoch(), data)) {
          log.warn(
            `[Security] Rejected suspicious host_takeover epoch jump (${incomingEpoch} vs known ${effectiveHighestSeenEpoch()})`
          )
          return
        }
        const incomingDeviceId = String(data.deviceId ?? '')
        const incomingSessionId = String(data.newHostSessionId ?? '')

        if (deps.getIsHostMode() && data.sender !== signaling?.clientId) {
          const cmp = compareHostAuthority(
            localEpoch,
            localDeviceId,
            hostSessionId,
            incomingEpoch,
            incomingDeviceId,
            incomingSessionId
          )

          // Legacy compat: allow omitted hostEpoch takeover ONLY at epoch <= 1; epoch >= 2 strictly fences unepoched takeovers.
          const incomingWins = (!hasIncomingEpoch && localEpoch <= 1) || (hasIncomingEpoch && cmp < 0)

          if (incomingWins) {
            log.info(
              `Yielding to higher-authority takeover: ${incomingSessionId} (epoch ${incomingEpoch} vs local ${localEpoch})`
            )
            setLocalEpoch(Math.max(localEpoch, incomingEpoch), {
              activeHostSessionId: incomingSessionId,
              activeHostDeviceId: incomingDeviceId
            })
            await demoteToStandby(incomingSessionId, incomingDeviceId)
            return
          } else {
            log.warn(
              `Suppressed lower-authority takeover (epoch: ${incomingEpoch} vs local ${localEpoch}, deviceId: ${incomingDeviceId} vs ${localDeviceId})`
            )
            sendSupersededNotice(data.sender, localEpoch, hostSessionId, localDeviceId)
            signaling?.send({
              type: 'host_hello',
              hostSessionId,
              ecdhPublicKey: localEcdhPubHex,
              deviceId: localDeviceId,
              hostEpoch: localEpoch,
              username: deps.resolveCurrentUsername(),
              userId: deps.resolveCurrentUserId()
            })
            return
          }
        } else {
          activeHostSessionId = incomingSessionId
          activeHostDeviceId = incomingDeviceId
          if (hasIncomingEpoch) {
            setLocalEpoch(Math.max(localEpoch, incomingEpoch), {
              activeHostSessionId: incomingSessionId,
              activeHostDeviceId: incomingDeviceId
            })
          }
          lastActiveHostHeartbeat = Date.now()
          standbyHostLeftNotified = false
        }
        return
      }

      if (data.type === 'HOST_LEAVING') {
        if (data.sender === signaling?.clientId || data.hostSessionId === hostSessionId) {
          return
        }
        if (isStandbyHostMode && data.hostSessionId === activeHostSessionId) {
          deps.callbacks.onActiveHostLeft?.()
        }
        return
      }

      if (deps.getIsHostMode()) {
        deps.hostSignalingHandler(data)
      } else {
        await deps.clientSession.handleClientSignalingMessage(data)
      }
    }
  }

  function startHostProbeWindow() {
    const signaling = deps.getSignaling()
    if (!signaling) return
    const probeMs = (globalThis as any).__TEST_PROBE_MS__ ?? 1500
    isProbing = true

    const lastBeacon = signaling.getLastReceivedBeacon?.()
    if (
      lastBeacon &&
      typeof lastBeacon.hostEpoch === 'number' &&
      !isForeignAuthorityForActiveHost(lastBeacon.hostUserId, lastBeacon.authoritativeEventId) &&
      !isSuspiciousEpochJump(lastBeacon.hostEpoch, effectiveHighestSeenEpoch(), lastBeacon)
    ) {
      maxDiscoveredEpoch = Math.max(maxDiscoveredEpoch, lastBeacon.hostEpoch)
      if (lastBeacon.hostDeviceId && lastBeacon.hostDeviceId !== deps.getLocalDeviceId()) {
        discoveredDifferentHostDevice = true
      }
    }

    signaling.send({
      type: 'host_probe',
      hostSessionId: deps.getHostSessionId(),
      deviceId: deps.getLocalDeviceId(),
      hostEpoch: localEpoch
    })
    signaling.send({
      type: 'host_discovery',
      hostSessionId: deps.getHostSessionId(),
      deviceId: deps.getLocalDeviceId(),
      userId: deps.resolveCurrentUserId(),
      username: deps.resolveCurrentUsername(),
      knownEpoch: effectiveHighestSeenEpoch()
    })

    probeTimer = setTimeout(() => {
      if (isProbing) {
        isProbing = false
        probeTimer = null
        isStandbyHostMode = false
        deps.setIsHostMode(true)

        const code = currentInviteCode()
        const stored = code ? getEpochWitnessRecord(code) : null
        const priorMax = Math.max(localEpoch, maxDiscoveredEpoch, stored?.highestSeenEpoch ?? 0)
        const localDev = deps.getLocalDeviceId()
        const wasDifferentDevice =
          discoveredDifferentHostDevice ||
          Boolean(priorStoredHostDeviceId && localDev && priorStoredHostDeviceId !== localDev) ||
          Boolean(stored?.activeHostDeviceId && localDev && stored.activeHostDeviceId !== localDev)

        let promotedEpoch = 1
        if (priorMax === 0) {
          promotedEpoch = 1
        } else if (wasDifferentDevice || maxDiscoveredEpoch > localEpoch) {
          promotedEpoch = priorMax + 1
        } else {
          promotedEpoch = priorMax
        }

        if (collectedWitnessPts.size > 0) {
          deps.onHostClockAlignWithWitnesses?.(Array.from(collectedWitnessPts.values()))
        }

        setLocalEpoch(promotedEpoch, {
          activeHostSessionId: deps.getHostSessionId(),
          activeHostDeviceId: localDev
        })

        deps.updateHostStatus()
        sendSignedControl({
          type: 'host_hello',
          hostSessionId: deps.getHostSessionId(),
          hostIpv6: deps.getHostIpv6() || undefined,
          ecdhPublicKey: deps.getLocalEcdhPubHex(),
          deviceId: localDev,
          hostEpoch: promotedEpoch,
          username: deps.resolveCurrentUsername(),
          userId: deps.resolveCurrentUserId()
        })
        publishRetainedEpochBeacon(promotedEpoch)
        startHostHeartbeat()
        deps.callbacks.onHostPromoted?.()
      }
    }, probeMs)
  }

  function prepareForHostStart() {
    clearProbeTimer()
    stopHostHeartbeat()
    stopStandbyWatchdog()
    isStandbyHostMode = false
    isProbing = true
    maxDiscoveredEpoch = 0
    discoveredDifferentHostDevice = false
    collectedWitnessPts.clear()
    const code = currentInviteCode()
    const stored = code ? getEpochWitnessRecord(code) : null
    priorStoredHostDeviceId = stored?.activeHostDeviceId || ''
    localEpoch = stored?.highestSeenEpoch ?? 0
  }

  function stopAllElectionTimers() {
    clearProbeTimer()
    isProbing = false
    stopHostHeartbeat()
    stopStandbyWatchdog()
    isStandbyHostMode = false
  }

  return {
    get isStandbyHostMode() {
      return isStandbyHostMode
    },
    getLocalEpoch: () => localEpoch,
    handleEpochBeacon,
    takeoverHost,
    createHostSignalingMessageHandler,
    startHostProbeWindow,
    prepareForHostStart,
    stopAllElectionTimers
  }
}
