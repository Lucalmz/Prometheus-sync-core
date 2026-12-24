import {
  createWebRtcService,
  isPlaceholderEventId,
  type EventEpochWitnessRecord,
  type WebRtcCallbacks,
  type WebRtcService
} from '../webrtc'
import {
  createWebRtcCrdtSynchronizerHub,
  extractMaxHlcPtFromSnapshot,
  getExistingEventCrdt,
  setCrdtTransportActive,
  type EventCrdtHandle,
  type HlcScanResult,
  type WebRtcCrdtSynchronizerHub
} from '../crdt'
import type {
  ConnectionStatus,
  ConnectionTransportInfo,
  CrdtPullContext,
  SyncRecordPayload,
  SyncRoomMetadata,
  SyncWireMessage,
  WebRtcCrdtSyncMsg
} from './protocol'

export interface SyncRoomSessionConflict {
  conflictingUsername: string
  conflictingUserId: string
  rejected?: boolean
  conflictType?: 'SAME_USER' | 'DUPLICATE_NAME'
  suggestedName?: string
}

export interface SyncRoomWitnessResult {
  resolvedHostUserId?: string
  abortUpgrade?: boolean
}

export interface SyncRoomRuntimeEvents<TMeta extends SyncRoomMetadata = SyncRoomMetadata> {
  onAuthRequired?: () => void
  onStatusChange?: (status: ConnectionStatus) => void
  onStandbyChange?: (isStandby: boolean, info?: { hostSessionId: string; hostDeviceId?: string }) => void
  onHostPromoted?: () => void
  onHostDemoted?: (info?: { hostSessionId: string; hostDeviceId?: string }) => void
  onActiveHostLeft?: (wasStandby: boolean) => void
  onHostDisconnected?: () => void
  onTransportInfoChanged?: (info: ConnectionTransportInfo | null) => void
  onPeerTransportInfoChanged?: (userId: string, info: ConnectionTransportInfo | null) => void
  onPeerConnected?: (userId: string, userName: string) => void
  onPeerDisconnected?: (userId: string) => void
  onSasVerificationRequired?: (
    peer: { peerId: string; username: string; ecdhPublicKey?: string },
    fingerprint: string
  ) => void
  onSasVerified?: (peerId?: string) => void
  onSasRejected?: (peerId?: string, reason?: string) => void
  onIceStalled?: (isStalled: boolean) => void
  onSessionConflict?: (conflict: SyncRoomSessionConflict) => void
  onTakeoverPrompt?: (requesterUsername: string, timeoutSeconds: number) => void
  onTakeoverSuccess?: () => void
  onSessionKicked?: (reason: string) => void
  onRoomMetadataReceived?: (meta: TMeta) => Promise<void> | void
  onWitnessDiscovered?: (witness: EventEpochWitnessRecord) => Promise<SyncRoomWitnessResult | void> | SyncRoomWitnessResult | void
  onConnected?: (ctx: { roomId: string; isActiveHost: boolean }) => void
  onTransientRecoveryProjection?: (roomId: string) => void
  onTransientRecovery?: (ctx: { roomId: string; oldStatus: ConnectionStatus | undefined }) => Promise<void> | void
  onClientSyncPipelineTriggered?: (ctx: { roomId: string }) => Promise<void> | void
  onHostConnected?: (ctx: { roomId: string }) => Promise<void> | void
  onServiceReady?: (rtc: WebRtcService<TMeta, any, any>) => void
  onRoomCleanedUp?: () => void
}

export interface SyncRoomRuntimeOptions<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
  TMessage extends SyncWireMessage = SyncWireMessage
> {
  getRoomId: () => string
  getRoomMetadata: () => TMeta | null
  getIdentity: () => { userId?: string; username?: string; token?: string }
  canActAsHost: () => boolean
  isRoomHost: () => boolean
  isSessionConflictActive: () => boolean
  isStandbyHost: () => boolean
  getConnectionStatus: () => ConnectionStatus
  getCurrentRtcService: () => WebRtcService<TMeta, TRecord, TMessage> | null
  setCurrentRtcService: (rtc: WebRtcService<TMeta, TRecord, TMessage> | null) => void
  setCrdtSyncTrigger: (fn: ((peerId?: string) => Promise<boolean>) | null) => void
  getExtraRtcCallbacks?: () => Partial<WebRtcCallbacks<TMeta, TRecord>>
  sanitizeIncomingCrdtMessage?: (params: {
    handle: EventCrdtHandle
    senderPeerId: string
    msg: WebRtcCrdtSyncMsg
    pullContext?: CrdtPullContext
    rtc: WebRtcService<TMeta, TRecord, TMessage> | null
    metadata: TMeta | null
  }) => Promise<WebRtcCrdtSyncMsg | null> | WebRtcCrdtSyncMsg | null
  onCrdtFutureClockSkew?: (params: {
    handle: EventCrdtHandle
    senderPeerId: string
    scan: HlcScanResult
    rtc: WebRtcService<TMeta, TRecord, TMessage> | null
  }) => void
  onCrdtPeerSyncSettled?: (params: {
    handle: EventCrdtHandle
    peerId: string
    rtc: WebRtcService<TMeta, TRecord, TMessage> | null
  }) => void
  events?: SyncRoomRuntimeEvents<TMeta>
}

export interface SyncRoomRuntime<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
  TMessage extends SyncWireMessage = SyncWireMessage
> {
  getActiveCrdtRoomId: () => string
  getCrdtHub: () => WebRtcCrdtSynchronizerHub | null
  attachCrdtHandle: (handle: EventCrdtHandle) => Promise<void>
  detachCrdtHandle: () => Promise<void>
  migrateCrdtRoomId: (
    oldId: string,
    newId: string,
    inviteCode: string | undefined,
    rehydrate: () => Promise<EventCrdtHandle | undefined>
  ) => Promise<void>
  setupRoom: () => Promise<void>
  cleanupRoom: () => void
  handleBeforeUnload: () => void
  handleStatusTransition: (status: ConnectionStatus, oldStatus?: ConnectionStatus) => Promise<void>
  handleConflictResolved: () => Promise<void>
  triggerClientSyncPipeline: () => Promise<void>
  getLastSyncPipelineTriggeredAt: () => number
  promoteWitnessMetadataIfNeeded: (witness: EventEpochWitnessRecord) => Promise<void>
  getRtcService: () => WebRtcService<TMeta, TRecord, TMessage> | null
}

/**
 * Generic WebRTC + CRDT room runtime.
 * Owns room connection lifecycle, Host/Client election switching, SAS trust gating,
 * CRDT transport activation, and transient degraded/unstable recovery gating without
 * depending on any business domain stores or router.
 */
export function useSyncRoomRuntime<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
  TMessage extends SyncWireMessage = SyncWireMessage
>(options: SyncRoomRuntimeOptions<TMeta, TRecord, TMessage>): SyncRoomRuntime<TMeta, TRecord, TMessage> {
  let activeCrdtRoomId = ''
  let crdtHub: WebRtcCrdtSynchronizerHub | null = null
  const openCrdtPeers = new Set<string>()
  let hostChannelNeedsFullSync = true
  let lastSyncPipelineTriggeredAt = 0
  let isPromotingToHost = false
  let rtcStartedAsHost = false

  function bindCrdtSyncTrigger(): void {
    options.setCrdtSyncTrigger(async (peerId = 'host') => {
      if (!crdtHub) return false
      return await crdtHub.triggerFullSyncWithPeer(peerId)
    })
  }

  function createHubForHandle(handle: EventCrdtHandle): WebRtcCrdtSynchronizerHub {
    return createWebRtcCrdtSynchronizerHub({
      eventId: handle.eventId,
      store: handle.store,
      clientId: handle.deviceId,
      getNowMs: () => handle.clock.now(),
      getAuthCode: () => options.getRoomMetadata()?.inviteCode,
      sendToPeer: (peerId, msg) => {
        const rtc = options.getCurrentRtcService()
        if (!rtc) return
        void rtc.sendMessage(msg as unknown as TMessage, rtc.isHostMode() ? peerId : undefined)
      },
      onFutureClockSkew: (senderPeerId, scan) => {
        const rtc = options.getCurrentRtcService()
        options.onCrdtFutureClockSkew?.({ handle, senderPeerId, scan, rtc })
        if (rtc?.isHostMode()) {
          void rtc.sendForceClockResync?.(senderPeerId, 'future_hlc_skew')
        }
      },
      sanitizeIncomingMessage: options.sanitizeIncomingCrdtMessage
        ? async (senderPeerId, msg, pullContext) => {
            return await options.sanitizeIncomingCrdtMessage!({
              handle,
              senderPeerId,
              msg,
              pullContext,
              rtc: options.getCurrentRtcService(),
              metadata: options.getRoomMetadata()
            })
          }
        : undefined,
      onPeerSyncSettled: (peerId) => {
        options.onCrdtPeerSyncSettled?.({
          handle,
          peerId,
          rtc: options.getCurrentRtcService()
        })
      }
    })
  }

  async function attachCrdtHandle(handle: EventCrdtHandle): Promise<void> {
    if (activeCrdtRoomId && activeCrdtRoomId !== handle.eventId) {
      openCrdtPeers.clear()
      setCrdtTransportActive(activeCrdtRoomId, false)
    }
    if (crdtHub) {
      await crdtHub.destroy()
      crdtHub = null
    }
    activeCrdtRoomId = handle.eventId
    crdtHub = createHubForHandle(handle)
    bindCrdtSyncTrigger()
  }

  async function detachCrdtHandle(): Promise<void> {
    const eid = activeCrdtRoomId || options.getRoomId()
    openCrdtPeers.clear()
    options.setCrdtSyncTrigger(null)
    if (crdtHub) {
      await crdtHub.destroy()
      crdtHub = null
    }
    if (eid) {
      setCrdtTransportActive(eid, false)
    }
    activeCrdtRoomId = ''
  }

  async function migrateCrdtRoomId(
    oldId: string,
    newId: string,
    _inviteCode: string | undefined,
    rehydrate: () => Promise<EventCrdtHandle | undefined>
  ): Promise<void> {
    if (!oldId || !newId || oldId === newId) return
    const wasOpen = Array.from(openCrdtPeers)
    if (crdtHub) {
      await crdtHub.destroy()
      crdtHub = null
    }
    const nextHandle = await rehydrate()
    if (!nextHandle) return
    activeCrdtRoomId = newId
    crdtHub = createHubForHandle(nextHandle)
    bindCrdtSyncTrigger()
    if (wasOpen.length > 0) {
      setCrdtTransportActive(newId, true)
      const targetHub = crdtHub
      for (const peerId of wasOpen) {
        // 原因：从占位符房间迁移到真实 UUID 后重新创建了 crdtHub，需要立即补触发一次双向 load/save 同步，
        // 防止迁移前已经到达的帧或本地挂起编辑没能自动与对端拉齐。
        void targetHub.attachPeer(peerId, { awaitInitialSync: false }).then(() => {
          if (crdtHub === targetHub) {
            return targetHub.triggerFullSyncWithPeer(peerId)
          }
          return false
        })
      }
    }
  }

  function canUpgradeClientToHost(targetHostId?: string): boolean {
    const rtc = options.getCurrentRtcService()
    if (!rtc || isPromotingToHost || rtcStartedAsHost) return false
    const isStandby = Boolean(
      options.isStandbyHost() ||
      (typeof rtc.isStandbyHost === 'function' && rtc.isStandbyHost())
    )
    if (isStandby) return false
    const identity = options.getIdentity()
    return Boolean(
      options.canActAsHost() &&
        targetHostId &&
        targetHostId === identity.userId &&
        !rtc.isHostMode() &&
        options.getConnectionStatus() !== 'connected'
    )
  }

  async function promoteWitnessMetadataIfNeeded(witness: EventEpochWitnessRecord): Promise<void> {
    if (!witness || !witness.authoritativeEventId || isPlaceholderEventId(witness.authoritativeEventId)) {
      return
    }
    const curMeta = options.getRoomMetadata()
    const upperCode = (witness.inviteCode || curMeta?.inviteCode || '').trim().toUpperCase()
    if (!upperCode || (curMeta?.inviteCode && curMeta.inviteCode.trim().toUpperCase() !== upperCode)) {
      return
    }

    const res = await options.events?.onWitnessDiscovered?.(witness)
    if (res?.abortUpgrade) return
    const targetHostId = res?.resolvedHostUserId ?? witness.hostUserId
    if (canUpgradeClientToHost(targetHostId)) {
      isPromotingToHost = true
      try {
        cleanupRoom()
        await setupRoom()
      } finally {
        isPromotingToHost = false
      }
    }
  }

  function buildRtcCallbacks(): WebRtcCallbacks<TMeta, TRecord> {
    const extra = options.getExtraRtcCallbacks?.() ?? {}
    return {
      onRecordsReceived: async () => [],
      onAckReceived: () => {},
      onRequestSync: () => {},
      ...extra,
      getCurrentUser: () => {
        const id = options.getIdentity()
        return { userId: id.userId, username: id.username }
      },
      getMaxKnownHlcPt: () => {
        const h = getExistingEventCrdt(activeCrdtRoomId || options.getRoomId())
        return h ? extractMaxHlcPtFromSnapshot(h.store.getMergeableContent()) : 0
      },
      onCrdtSyncMessage: (senderPeerId, msg) => {
        openCrdtPeers.add(senderPeerId)
        if (!crdtHub) return
        setCrdtTransportActive(activeCrdtRoomId || options.getRoomId(), true)
        if (!crdtHub.getAttachedPeers().includes(senderPeerId)) {
          void crdtHub.attachPeer(senderPeerId, { awaitInitialSync: false })
        }
        crdtHub.handleIncomingMessage(senderPeerId, msg)
      },
      onPeerDataChannelOpen: (peerId) => {
        openCrdtPeers.add(peerId)
        if (peerId === 'host') {
          // 原因：Client 端 DataChannel 打开时会先 setStatus('connected') 触发 triggerClientSyncPipeline()
          // 将 hostChannelNeedsFullSync 置 false，随后才在至多 250ms 时钟校准结束后延迟回调 onPeerDataChannelOpen('host')。
          // 若此时无条件覆写回 true，会导致同一通道后续发生瞬时 degraded/unstable -> connected 自愈时门控误判并重发全量 REQUEST_SYNC。
          // 仅当本轮尚未刚完成首轮同步（非 connected 态，或距离上次同步已超校准窗口）时才标记需要全量同步。
          const justSyncedOnConnect =
            options.getConnectionStatus() === 'connected' &&
            !hostChannelNeedsFullSync &&
            Date.now() - lastSyncPipelineTriggeredAt < 1200
          if (!justSyncedOnConnect) {
            hostChannelNeedsFullSync = true
          }
        }
        if (!crdtHub) return
        setCrdtTransportActive(activeCrdtRoomId || options.getRoomId(), true)
        void crdtHub.attachPeer(peerId, { awaitInitialSync: false })
      },
      onPeerDataChannelClose: (peerId) => {
        openCrdtPeers.delete(peerId)
        if (peerId === 'host') {
          hostChannelNeedsFullSync = true
        }
        if (openCrdtPeers.size === 0 && (activeCrdtRoomId || options.getRoomId())) {
          setCrdtTransportActive(activeCrdtRoomId || options.getRoomId(), false)
        }
        void crdtHub?.detachPeer(peerId)
      },
      onStatusChange: (s) => {
        options.events?.onStatusChange?.(s)
        if (!options.isRoomHost() || options.isStandbyHost()) {
          const crdtEid = activeCrdtRoomId || options.getRoomId()
          if (s === 'offline' || s === 'long_offline') {
            openCrdtPeers.clear()
            hostChannelNeedsFullSync = true
            if (crdtEid) {
              setCrdtTransportActive(crdtEid, false)
            }
          } else if (s === 'degraded') {
            if (crdtEid) {
              setCrdtTransportActive(crdtEid, false)
            }
          }
        }
      },
      onClientConnected: (userId, userName) => {
        options.events?.onPeerConnected?.(userId, userName)
      },
      onClientDisconnected: (userId) => {
        options.events?.onPeerDisconnected?.(userId)
      },
      onScoutTransportInfoChanged: (userId, info) => {
        options.events?.onPeerTransportInfoChanged?.(userId, info)
      },
      onTransportInfoChanged: (info) => {
        options.events?.onTransportInfoChanged?.(info)
      },
      onSessionConflict: (conflictingUsername, conflictingUserId, rejected, conflictType, suggestedName) => {
        options.events?.onSessionConflict?.({
          conflictingUsername,
          conflictingUserId,
          rejected,
          conflictType,
          suggestedName
        })
      },
      onTakeoverPrompt: (requesterUsername, timeoutSeconds) => {
        options.events?.onTakeoverPrompt?.(requesterUsername, timeoutSeconds)
      },
      onTakeoverSuccess: () => {
        options.events?.onTakeoverSuccess?.()
      },
      isConflictActive: () => options.isSessionConflictActive(),
      onSessionKicked: (reason) => {
        options.events?.onSessionKicked?.(reason)
      },
      onEventMetadataReceived: async (meta) => {
        await options.events?.onRoomMetadataReceived?.(meta)
      },
      onSasVerificationRequired: (peer, fingerprint) => {
        // Why: Suppress stale host-side scout prompts (`peer.peerId !== 'host'`) while in Standby
        // mode, but ALWAYS surface client-to-active-Host (`peer.peerId === 'host'`) prompts so a
        // Standby node cannot deadlock in PENDING_VERIFICATION when the active Host switches users.
        if (options.isStandbyHost() && peer.peerId !== 'host') return
        options.events?.onSasVerificationRequired?.(peer, fingerprint)
      },
      onSasVerified: (peerId) => {
        options.events?.onSasVerified?.(peerId)
      },
      onSasRejected: (peerId, reason) => {
        options.events?.onSasRejected?.(peerId, reason)
      },
      onIceStalled: (isStalled) => {
        options.events?.onIceStalled?.(isStalled)
      },
      onHostStandby: (info) => {
        options.events?.onStandbyChange?.(true, info)
      },
      onHostPromoted: () => {
        options.events?.onHostPromoted?.()
      },
      onHostDemoted: (info) => {
        options.events?.onHostDemoted?.(info)
      },
      onActiveHostLeft: () => {
        options.events?.onActiveHostLeft?.(options.isStandbyHost())
      },
      onHostDisconnected: () => {
        options.events?.onHostDisconnected?.()
      },
      onWitnessMetadataDiscovered: async (witness) => {
        await promoteWitnessMetadataIfNeeded(witness)
      },
      onEpochWitnessUpdated: (witness) => {
        void promoteWitnessMetadataIfNeeded(witness)
      }
    }
  }

  function ensureCrdtHubAttached(roomId: string): void {
    if (!crdtHub && roomId) {
      const existingHandle = getExistingEventCrdt(roomId)
      if (existingHandle) {
        activeCrdtRoomId = roomId
        crdtHub = createHubForHandle(existingHandle)
        bindCrdtSyncTrigger()
      }
    }
  }

  async function setupRoom(): Promise<void> {
    const identity = options.getIdentity()
    if (!identity.userId && !identity.token) {
      options.events?.onAuthRequired?.()
      return
    }
    if (!identity.token) {
      options.events?.onAuthRequired?.()
      return
    }
    const meta = options.getRoomMetadata()
    if (!meta) return

    const rtcCallbacks = buildRtcCallbacks()
    const existingRtc = options.getCurrentRtcService()
    const curStatus = options.getConnectionStatus()
    const isSameRoom = meta.id === options.getRoomId()
    const isServiceAlive =
      Boolean(existingRtc) &&
      isSameRoom &&
      curStatus !== 'offline' &&
      curStatus !== 'long_offline'

    if (isServiceAlive && existingRtc) {
      ensureCrdtHubAttached(meta.id)
      existingRtc.updateCallbacks?.(rtcCallbacks)
      options.events?.onServiceReady?.(existingRtc)
      return
    }

    if (existingRtc) {
      cleanupRoom()
    }

    ensureCrdtHubAttached(meta.id)

    const rtc = createWebRtcService<TMeta, TRecord, TMessage>(rtcCallbacks)
    options.setCurrentRtcService(rtc)
    options.events?.onServiceReady?.(rtc)

    try {
      const shouldHost = Boolean(
        options.canActAsHost() &&
          (options.isRoomHost() ||
            meta.hostId === identity.userId ||
            (typeof rtc.isHostMode === 'function' && rtc.isHostMode()))
      )
      if (shouldHost) {
        rtcStartedAsHost = true
        await rtc.host(meta.inviteCode, meta, identity.username, identity.userId)
      } else {
        rtcStartedAsHost = false
        await rtc.join(meta.inviteCode, identity.username, identity.userId)
      }
    } catch {
      options.events?.onStatusChange?.('offline')
    }
  }

  async function triggerClientSyncPipeline(): Promise<void> {
    const meta = options.getRoomMetadata()
    if (!meta || (options.isRoomHost() && !options.isStandbyHost())) return
    if (options.isSessionConflictActive()) {
      return
    }
    const now = Date.now()
    if (now - lastSyncPipelineTriggeredAt < 1200) {
      return
    }
    lastSyncPipelineTriggeredAt = now
    hostChannelNeedsFullSync = false

    const rtc = options.getCurrentRtcService()
    const identity = options.getIdentity()
    rtc?.requestSync(0, undefined, identity.userId, identity.username, identity.token)

    await options.events?.onClientSyncPipelineTriggered?.({ roomId: meta.id })

    if (rtc && crdtHub) {
      void crdtHub.triggerFullSyncWithPeer('host')
    }
  }

  async function handleStatusTransition(status: ConnectionStatus, oldStatus?: ConnectionStatus): Promise<void> {
    const meta = options.getRoomMetadata()
    if (status !== 'connected' || !meta) return

    const isActiveHost = Boolean(options.isRoomHost() && !options.isStandbyHost())
    options.events?.onConnected?.({ roomId: meta.id, isActiveHost })

    if (!isActiveHost) {
      if (options.isSessionConflictActive()) {
        return
      }
      const crdtEid = activeCrdtRoomId || meta.id
      if (openCrdtPeers.has('host') && crdtEid) {
        setCrdtTransportActive(crdtEid, true)
        if (oldStatus === 'degraded') {
          options.events?.onTransientRecoveryProjection?.(meta.id)
        }
      }

      const isTransientRecoveryOnSameChannel =
        (oldStatus === 'degraded' || oldStatus === 'unstable') &&
        !hostChannelNeedsFullSync &&
        openCrdtPeers.has('host')

      if (isTransientRecoveryOnSameChannel) {
        await options.events?.onTransientRecovery?.({ roomId: meta.id, oldStatus })
        return
      }

      await triggerClientSyncPipeline()
    } else {
      await options.events?.onHostConnected?.({ roomId: meta.id })
    }
  }

  async function handleConflictResolved(): Promise<void> {
    if (
      options.getConnectionStatus() === 'connected' &&
      (!options.isRoomHost() || options.isStandbyHost())
    ) {
      await triggerClientSyncPipeline()
    }
  }

  function cleanupRoom(): void {
    rtcStartedAsHost = false
    openCrdtPeers.clear()
    hostChannelNeedsFullSync = true
    options.setCrdtSyncTrigger(null)
    const crdtEid = activeCrdtRoomId || options.getRoomId()
    if (crdtEid) {
      setCrdtTransportActive(crdtEid, false)
    }
    if (crdtHub) {
      void crdtHub.destroy()
      crdtHub = null
    }
    options.getCurrentRtcService()?.disconnect()
    options.setCurrentRtcService(null)
    options.events?.onRoomCleanedUp?.()
  }

  function handleBeforeUnload(): void {
    if (options.isRoomHost()) {
      options.getCurrentRtcService()?.disconnect()
    }
  }

  return {
    getActiveCrdtRoomId: () => activeCrdtRoomId,
    getCrdtHub: () => crdtHub,
    attachCrdtHandle,
    detachCrdtHandle,
    migrateCrdtRoomId,
    setupRoom,
    cleanupRoom,
    handleBeforeUnload,
    handleStatusTransition,
    handleConflictResolved,
    triggerClientSyncPipeline,
    getLastSyncPipelineTriggeredAt: () => lastSyncPipelineTriggeredAt,
    promoteWitnessMetadataIfNeeded,
    getRtcService: () => options.getCurrentRtcService()
  }
}
