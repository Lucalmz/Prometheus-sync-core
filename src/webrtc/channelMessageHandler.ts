import type {
  ConnectionStatus,
  SyncCustomMessage,
  SyncProtocolMessage,
  SyncRecordPayload,
  SyncWireMessage,
  WebRtcClockSyncRes,
  WebRtcForceClockResync
} from '../sync/protocol'
import { safeJsonParse } from '../utils/json'
import {
  getSyncHostAdapters,
  getWebRtcMessageHandlers,
  type WebRtcCustomMessageHandler
} from '../sync/adapters'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'
import type { SasState, WebRtcCallbacks, ClientEntry } from './types'
import type { OfflineMessageManager } from './offlineQueue'
import { handleChannelIdentityAndTakeoverMessage, isChannelIdentityAndTakeoverMessageType } from './channelIdentityHandler'
import { createLogger } from '../utils/logger'

const log = createLogger('WebRTC:Data')

export interface ChannelMessageHandlerContext {
  isHostMode: () => boolean
  currentInviteCode: () => string
  getHostSessionId: () => string
  getCurrentHostSessionId: () => string
  setCurrentHostSessionId: (id: string) => void
  callbacks: WebRtcCallbacks<any, any>
  clients: Map<string, ClientEntry>
  stagedClients: Map<string, ClientEntry>
  scoutIdToClientIds: Map<string, Set<string>>
  clientIdToScoutId: Map<string, string>
  clientIdToScoutName: Map<string, string>
  pendingTakeovers: Map<string, { newClientId: string; oldClientId?: string; username: string; timeoutTimer: any }>
  takeoverCooldowns: Map<string, number>
  offlineMessages: OfflineMessageManager
  sendMessage: (msg: SyncWireMessage, targetId?: string) => Promise<void>
  customMessageHandlers?: WebRtcCustomMessageHandler[]
  getPeerSasState?: (peerId: string) => SasState | undefined
  promoteTakeover: (userId: string, username: string, newClientId: string, oldClientId: string | undefined, reason: string) => void
  enqueueHostTask: (sender: string, task: () => Promise<void>) => Promise<void>
  cleanupPeerResources: (peerId: string) => void
  closeClient: () => void
  /** 被 Host 显式踢出（如账号顶号/踢除）时调用，必须同步关停信令与自动恢复防止复活重连 */
  kickClient?: () => void
  setStatus: (s: ConnectionStatus) => void
  getCurrentEventId?: () => string
  getUsername?: () => string
  getUserId?: () => string
  handleMergeAccountResponse?: (msg: any) => void
  onPongReceived?: (timestamp: number) => void
  onPeerPingReceived?: (senderId: string, msg: any) => void
  onPeerIdentityBound?: (senderId: string, userId: string) => void
  getHostClockNow?: () => number
  getHostEpoch?: () => number
  onClockSyncResponse?: (res: WebRtcClockSyncRes) => void
  onForceClockResync?: (msg: WebRtcForceClockResync) => void
}

export type ChannelMessageHandler = ((ev: MessageEvent, senderId?: string) => Promise<void>) & {
  isQuarantinedPeer: (senderId: string) => boolean
  clearQuarantine: (senderId: string) => void
}

export function createChannelMessageHandler(ctx: ChannelMessageHandlerContext): ChannelMessageHandler {
  const OFFLINE_MSG_TTL_MS = 10 * 60 * 1000
  const quarantinedSenders = new Set<string>()

  const handler = async function handleChannelMessage(ev: MessageEvent, senderId?: string): Promise<void> {
    const msg = safeJsonParse<SyncProtocolMessage>(ev.data)
    if (!msg) {
      log.warn('Ignored invalid or malformed data-channel message payload')
      return
    }

    const currentInviteCode = ctx.currentInviteCode()
    if (msg.authCode && msg.authCode !== currentInviteCode) {
      log.warn(`Auth code mismatch for message ${msg.type}, ignoring message`, {
        expected: currentInviteCode,
        received: msg.authCode
      })
      return
    }

    // 原因：与发送端对齐，对 silentLogMessageTypes 静默跳过入站日志打印，切断远程日志回传的自激放大链路；
    // 同时 Client 模式默认对端标识为 'host'，避免日志频繁刷出无意义的 `from unknown`。
    const isHostMode = ctx.isHostMode()
    const peerLabel = senderId || (isHostMode ? 'unknown' : 'host')
    const silentLogTypes = getSyncHostAdapters().webrtc.silentLogMessageTypes
    if (!silentLogTypes?.includes(msg.type)) {
      log.info(`Received message ${msg.type} from ${peerLabel}`)
    }

    const callbacks = ctx.callbacks

    const normalizeIncomingEventId = (rawEventId?: string): string | undefined => {
      if (!rawEventId || !isHostMode) return rawEventId
      const hostAuthEventId = ctx.getCurrentEventId?.()
      const rawUpper = rawEventId.trim().toUpperCase()
      const codeUpper = (currentInviteCode || '').trim().toUpperCase()
      if (
        hostAuthEventId &&
        codeUpper &&
        (rawUpper === `EVT-${codeUpper}` || rawUpper === `EXT_${codeUpper}`)
      ) {
        return hostAuthEventId
      }
      return rawEventId
    }

    // Only promote a staged probe PC if this message actually arrived on the open staged DataChannel;
    // promoting on any message (e.g. a 2s PING on the active TURN channel) tears down the live connection (R13).
    if (isHostMode && senderId && ctx.stagedClients?.has(senderId)) {
      const staged = ctx.stagedClients.get(senderId)
      if (staged && staged.dc && staged.dc.readyState === 'open' && ev?.target === staged.dc) {
        const oldActive = ctx.clients.get(senderId)
        if (oldActive && oldActive !== staged) {
          if (oldActive.dc) {
            oldActive.dc.onmessage = null
            oldActive.dc.onopen = null
            oldActive.dc.onclose = null
            oldActive.dc.onerror = null
            try { oldActive.dc.close() } catch {}
          }
          if (oldActive.pc) {
            oldActive.pc.onicecandidate = null
            oldActive.pc.onconnectionstatechange = null
            oldActive.pc.oniceconnectionstatechange = null
            try { oldActive.pc.ondatachannel = () => {} } catch {}
            try { oldActive.pc.close() } catch {}
          }
        }
        ctx.clients.set(senderId, staged)
        ctx.stagedClients.delete(senderId)
      }
    }

    const customHandlers = [...(ctx.customMessageHandlers ?? []), ...getWebRtcMessageHandlers()]
    for (const customHandler of customHandlers) {
      if (customHandler.canHandle(msg.type)) {
        const handled = await customHandler.handle(ctx, msg, senderId)
        if (handled) return
      }
    }

    if (isChannelIdentityAndTakeoverMessageType(msg.type)) {
      await handleChannelIdentityAndTakeoverMessage(ctx, quarantinedSenders, msg, senderId)
      return
    }

    switch (msg.type) {
      case 'PING' as any: {
        if (isHostMode) {
          await ctx.sendMessage({ type: 'PONG' as any, timestamp: (msg as any).timestamp }, senderId)
          if (senderId) {
            ctx.onPeerPingReceived?.(senderId, msg)
          }
        }
        return
      }
      case 'PONG' as any: {
        if (!isHostMode && ctx.onPongReceived) {
          ctx.onPongReceived((msg as any).timestamp)
        }
        return
      }
      case 'CLOCK_SYNC_REQ': {
        if (isHostMode && senderId) {
          await ctx.sendMessage(
            {
              type: 'CLOCK_SYNC_RES',
              reqId: msg.reqId,
              clientMonoM1: msg.clientMonoM1,
              hostNow: ctx.getHostClockNow?.() ?? Date.now(),
              hostEpoch: ctx.getHostEpoch?.() ?? 1,
              authCode: currentInviteCode || undefined
            },
            senderId
          )
        }
        return
      }
      case 'CLOCK_SYNC_RES': {
        if (!isHostMode) {
          ctx.onClockSyncResponse?.(msg)
        }
        return
      }
      case 'FORCE_CLOCK_RESYNC': {
        if (!isHostMode) {
          log.warn(`Host requested forced clock resync: ${msg.reason || 'clock_skew_detected'}`)
          ctx.onForceClockResync?.(msg)
        }
        return
      }
      case 'CRDT_SYNC_MSG':
      case 'CRDT_SYNC_CHUNK': {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping ${msg.type} from quarantined conflicting peer ${senderId}`)
          return
        }
        ctx.callbacks.onCrdtSyncMessage?.(senderId || 'host', msg)
        return
      }
      case 'REQUEST_SYNC':
        if (isHostMode && senderId) {
          const existingBoundUserId = ctx.clientIdToScoutId.get(senderId)
          const claimedUserId = msg.senderUserId
          // Security: never allow REQUEST_SYNC to overwrite an already-bound peer identity (prevents DM flush hijacking
          // and getPeerUserId spoofing for downstream ECDSA member_identities countersigning).
          if (existingBoundUserId && claimedUserId && claimedUserId !== existingBoundUserId) {
            log.warn(
              `[WebRTC Host Security] Ignored spoofed senderUserId="${claimedUserId}" in REQUEST_SYNC from ${senderId} (bound="${existingBoundUserId}")`
            )
          }
          const senderUserId = existingBoundUserId || claimedUserId
          const senderUserName = existingBoundUserId && claimedUserId && claimedUserId !== existingBoundUserId
            ? ctx.clientIdToScoutName.get(senderId)
            : msg.senderUserName

          if (senderUserId) {
            // Mode 1: SAME USER ID - Multi-Device Coexistence!
            // Clean up any stale/closed clients for this user first
            const existingClientIds = ctx.scoutIdToClientIds.get(senderUserId)
            if (existingClientIds) {
              for (const cid of Array.from(existingClientIds)) {
                if (cid === senderId) continue
                const existingClient = ctx.clients.get(cid)
                if (!existingClient || !existingClient.dc || existingClient.dc.readyState !== 'open') {
                  if (existingClient) {
                    if (existingClient.dc) existingClient.dc.onclose = null
                    existingClient.pc.close()
                    ctx.clients.delete(cid)
                  }
                  existingClientIds.delete(cid)
                  ctx.clientIdToScoutId.delete(cid)
                  ctx.clientIdToScoutName.delete(cid)
                  ctx.cleanupPeerResources(cid)
                }
              }
              if (existingClientIds.size === 0) {
                ctx.scoutIdToClientIds.delete(senderUserId)
              }
            }

            // Mode 2: DUPLICATE NAME Conflict (Different Person, Same Display Name)
            if (senderUserName) {
              let conflictingExistingId: string | null = null

              // 1. Check against Host's own user identity
              let hostUser: { id?: string; username?: string } | null = null
              const adapterIdentity = getSyncHostAdapters().identity.getIdentity()
              if (adapterIdentity && (adapterIdentity.userId || adapterIdentity.username)) {
                hostUser = {
                  id: adapterIdentity.userId || '',
                  username: adapterIdentity.username || ''
                }
              }
              if (!hostUser && typeof localStorage !== 'undefined') {
                try {
                  const raw = localStorage.getItem(getSyncNamespaceConfig().storageKeys.authUser)
                  if (raw) hostUser = JSON.parse(raw)
                } catch {}
              }
              if (!hostUser && ctx.getUsername?.()) {
                hostUser = { id: ctx.getUserId?.() || '', username: ctx.getUsername?.() || '' }
              }

              if (
                hostUser &&
                hostUser.id !== senderUserId &&
                hostUser.username &&
                hostUser.username.trim().toLowerCase() === senderUserName.trim().toLowerCase()
              ) {
                conflictingExistingId = hostUser.id || null
              }

              // 2. Check against other connected clients
              if (!conflictingExistingId) {
                for (const [boundScoutId, boundClientIds] of ctx.scoutIdToClientIds.entries()) {
                  if (boundScoutId !== senderUserId) {
                    for (const boundClientId of boundClientIds) {
                      if (boundClientId !== senderId) {
                        const boundName = ctx.clientIdToScoutName.get(boundClientId)
                        if (boundName && boundName.trim().toLowerCase() === senderUserName.trim().toLowerCase()) {
                          const peerClient = ctx.clients.get(boundClientId)
                          if (peerClient && peerClient.dc && peerClient.dc.readyState === 'open') {
                            conflictingExistingId = boundScoutId
                            break
                          }
                        }
                      }
                    }
                    if (conflictingExistingId) break
                  }
                }
              }

              if (conflictingExistingId) {
                console.warn(
                  `[WebRTC Host] Detected duplicate name conflict for username "${senderUserName}" (different userId ${senderUserId} vs existing ${conflictingExistingId}). Placing client ${senderId} in quarantine.`
                )
                quarantinedSenders.add(senderId)
                const randomSuffix = Math.floor(10 + Math.random() * 90)
                ctx.sendMessage(
                  {
                    type: 'SESSION_CONFLICT',
                    conflictType: 'DUPLICATE_NAME',
                    conflictingUsername: senderUserName,
                    conflictingUserId: conflictingExistingId,
                    suggestedName: `${senderUserName}-${randomSuffix}`,
                    authCode: currentInviteCode
                  },
                  senderId
                )
                return
              } else {
                // 已无同名冲突（已重命名或合法合并），解除隔离
                quarantinedSenders.delete(senderId)
              }
            }

            let clientSet = ctx.scoutIdToClientIds.get(senderUserId)
            if (!clientSet) {
              clientSet = new Set<string>()
              ctx.scoutIdToClientIds.set(senderUserId, clientSet)
            }
            clientSet.add(senderId)
            if (!existingBoundUserId) {
              ctx.clientIdToScoutId.set(senderId, senderUserId)
            }
            if (senderUserName) {
              ctx.clientIdToScoutName.set(senderId, senderUserName)
              callbacks.onClientConnected?.(senderUserId, senderUserName)
            }
            ctx.onPeerIdentityBound?.(senderId, senderUserId)
            const pending = ctx.offlineMessages.flush(senderUserId)
            if (pending && pending.length > 0) {
              const now = Date.now()
              pending
                .filter((item) => now - item.queuedAt < OFFLINE_MSG_TTL_MS)
                .forEach((item) => ctx.sendMessage(item.message, senderId))
            }
          }
        }
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Suppressing REQUEST_SYNC full sync for quarantined conflicting peer ${senderId}`)
          return
        }
        callbacks.onRequestSync(msg.sinceVersion ?? 0, senderId)
        break

      case 'SYNC_DATA': {
        if (!Array.isArray(msg.records)) {
          console.warn('[WebRTC] Received SYNC_DATA with non-array records payload, ignoring')
          break
        }
        if (msg.hostSessionId) {
          ctx.setCurrentHostSessionId(msg.hostSessionId)
        }

        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping SYNC_DATA from quarantined conflicting peer ${senderId} - records isolated`)
          return
        }

        if (isHostMode && senderId && !ctx.clientIdToScoutId.has(senderId)) {
          const senderUserId = msg.senderUserId
          const senderUserName = msg.senderUserName
          if (senderUserId) {
            let clientSet = ctx.scoutIdToClientIds.get(senderUserId)
            if (!clientSet) {
              clientSet = new Set<string>()
              ctx.scoutIdToClientIds.set(senderUserId, clientSet)
            }
            clientSet.add(senderId)
            ctx.clientIdToScoutId.set(senderId, senderUserId)
            if (senderUserName) {
              ctx.clientIdToScoutName.set(senderId, senderUserName)
              callbacks.onClientConnected?.(senderUserId, senderUserName)
            }
            ctx.onPeerIdentityBound?.(senderId, senderUserId)
          }
        }

        if (isHostMode) {
          return ctx.enqueueHostTask(senderId || 'default', async () => {
            const expectedScoutId = senderId ? ctx.clientIdToScoutId.get(senderId) : undefined

            // 安全过滤：防伪造冒充。每一条同步的记录必须匹配该 DataChannel 经 JWT 验证绑定的权威 scoutId
            const legitimateRecords: SyncRecordPayload[] = []
            const forgedRecordIds: string[] = []

            for (const r of msg.records as SyncRecordPayload[]) {
              if (!r || typeof r !== 'object' || !r.id) continue
              if (!expectedScoutId || r.scoutId !== expectedScoutId) {
                log.error(`Dropped forged record ${r.id}: claimed scoutId="${r.scoutId}" does not match peer authenticated scoutId="${expectedScoutId}"`)
                forgedRecordIds.push(r.id)
              } else {
                const hostAuthEventId = ctx.getCurrentEventId?.()
                const recEventUpper = (r.eventId || '').trim().toUpperCase()
                const codeUpper = (currentInviteCode || '').trim().toUpperCase()
                if (
                  hostAuthEventId &&
                  codeUpper &&
                  (recEventUpper === `EVT-${codeUpper}` || recEventUpper === `EXT_${codeUpper}`)
                ) {
                  r.eventId = hostAuthEventId
                }
                legitimateRecords.push(r)
              }
            }

            // 步骤 1：本地接收过滤
            const accepted =
              legitimateRecords.length > 0
                ? await callbacks.onRecordsReceived(legitimateRecords, senderId)
                : []

            // 步骤 2：持久化先于广播执行！确保落库成功后再通知外界
            const persistSyncedRecords = getSyncHostAdapters().records.persistSyncedRecords
            if (accepted.length > 0 && persistSyncedRecords) {
              try {
                await persistSyncedRecords(accepted)
              } catch (err) {
                console.error('[WebRTC Host] Failed to persist synced records to DB:', err)
                // 回传拒绝回执，提示客户端重试
                ctx.sendMessage(
                  {
                    type: 'ACK_SYNC',
                    recordIds: (msg.records as SyncRecordPayload[]).map((r) => r.id),
                    stampedRecords: [],
                    rejectedRecordIds: (msg.records as SyncRecordPayload[]).map((r) => r.id),
                    authCode: currentInviteCode,
                    hostSessionId: ctx.getHostSessionId()
                  },
                  senderId
                )
                return
              }
            }

            const rejectedRecordIds = [
              ...forgedRecordIds,
              ...legitimateRecords.filter((r) => !accepted.some((a) => a.id === r.id)).map((r) => r.id)
            ]

            // 步骤 3：持久化成功，向原始推送者回传 ACK（含已打号记录及被拒记录 ID）
            ctx.sendMessage(
              {
                type: 'ACK_SYNC',
                recordIds: (msg.records as SyncRecordPayload[]).map((r) => r.id),
                stampedRecords: accepted,
                rejectedRecordIds,
                authCode: currentInviteCode,
                hostSessionId: ctx.getHostSessionId()
              },
              senderId
            )

            // 步骤 4：唯有 Host 持久化成功后，才向房间内其他 Client 广播更新（经由 SAS 门控）
            if (accepted.length > 0) {
              const BATCH_SIZE = 15
              for (let i = 0; i < accepted.length; i += BATCH_SIZE) {
                const chunk = accepted.slice(i, i + BATCH_SIZE)
                const broadcastMsg: SyncWireMessage = {
                  type: 'SYNC_DATA',
                  records: chunk,
                  authCode: currentInviteCode,
                  hostSessionId: ctx.getHostSessionId()
                }
                ctx.clients.forEach((_c, cid) => {
                  if (cid !== senderId) {
                    void ctx.sendMessage(broadcastMsg, cid).catch(() => {})
                  }
                })
              }
            }
          })
        } else {
          // Client 收到 Host 下发的记录，写入本地
          const safeRecords = (msg.records as SyncRecordPayload[]).filter((r) => r && typeof r === 'object' && r.id)
          if (safeRecords.length > 0) {
            await callbacks.onRecordsReceived(safeRecords, senderId)
          }
        }
        break
      }

      case 'ACK_SYNC':
        if (isHostMode) {
          log.warn(`[WebRTC Host Security] Ignored client-sent ACK_SYNC from ${senderId}`)
          break
        }
        if (!Array.isArray(msg.recordIds)) {
          console.warn('[WebRTC] Received ACK_SYNC with non-array recordIds payload, ignoring')
          break
        }
        if (msg.hostSessionId) {
          ctx.setCurrentHostSessionId(msg.hostSessionId)
        }
        callbacks.onAckReceived(
          msg.recordIds,
          Array.isArray(msg.stampedRecords) ? msg.stampedRecords : undefined,
          Array.isArray(msg.rejectedRecordIds) ? msg.rejectedRecordIds : undefined
        )
        break

      case 'DIRECT_MESSAGE': {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping DIRECT_MESSAGE from quarantined conflicting peer ${senderId}`)
          break
        }
        const boundSenderId = isHostMode && senderId ? ctx.clientIdToScoutId.get(senderId) : undefined
        const boundSenderName = isHostMode && senderId ? ctx.clientIdToScoutName.get(senderId) : undefined
        // Overwrite self-asserted sender metadata with Host-bound identity to prevent DM impersonation.
        const dmMsg =
          isHostMode && (boundSenderId || boundSenderName)
            ? {
                ...msg,
                ...(boundSenderId ? { senderId: boundSenderId } : {}),
                ...(boundSenderName ? { senderName: boundSenderName } : {})
              }
            : msg

        const myUserId =
          getSyncHostAdapters().identity.getIdentity()?.userId || ctx.getUserId?.() || ''

        // 目标是本地用户或者未指定目标时，通过适配器或回调投递至本地收件箱
        if (!dmMsg.targetId || dmMsg.targetId === myUserId || (isHostMode && dmMsg.targetId === 'host')) {
          callbacks.onDirectMessageReceived?.(dmMsg as any)
          getSyncHostAdapters().notifications.onDirectMessageReceived?.(dmMsg as any)
        }

        // Host 负责星型拓扑下的私信转发（严格遵守 SAS 门控）
        if (isHostMode) {
          if (dmMsg.targetId && dmMsg.targetId !== myUserId && dmMsg.targetId !== 'host') {
            const targetClientIds = ctx.scoutIdToClientIds.get(dmMsg.targetId)
            let forwardedOrGated = false
            let rejected = false

            const forwardToClient = (cid: string, targetClient: ClientEntry) => {
              const peerSas = ctx.getPeerSasState?.(cid)
              if (peerSas === 'REJECTED') {
                rejected = true
                return
              }
              if (
                peerSas === 'PENDING_VERIFICATION' ||
                (targetClient.dc && targetClient.dc.readyState === 'open') ||
                (targetClient.drainingVirtualDc && targetClient.drainingVirtualDc.readyState === 'open')
              ) {
                void ctx.sendMessage(dmMsg, cid).catch(() => {})
                forwardedOrGated = true
              }
            }

            if (targetClientIds && targetClientIds.size > 0) {
              for (const cid of targetClientIds) {
                if (cid === senderId) continue // Do not echo back to the sender's device socket
                const targetClient = ctx.clients.get(cid)
                if (targetClient) {
                  forwardToClient(cid, targetClient)
                }
              }
            } else if (dmMsg.targetId !== senderId) {
              const targetClient = ctx.clients.get(dmMsg.targetId)
              if (targetClient) {
                forwardToClient(dmMsg.targetId, targetClient)
              }
            }

            if (!forwardedOrGated && !rejected) {
              ctx.offlineMessages.enqueue(dmMsg.targetId, dmMsg)
            }
          }
        }
        break
      }

      case 'TEAM_TAGS_UPDATE' as any: {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping TEAM_TAGS_UPDATE from quarantined conflicting peer ${senderId}`)
          break
        }
        // Why: delegate sender authorization to the host adapter before mutating local state or
        // relaying to other peers, keeping the sync kernel domain-neutral. Use optional chaining on
        // clientIdToScoutId because legacy test harnesses may omit the map.
        const tagAuthHook = getSyncHostAdapters().webrtc.isInboundMessageAuthorized
        if (
          tagAuthHook &&
          !tagAuthHook({
            isHostMode,
            senderPeerId: senderId,
            senderUserId: senderId ? ctx.clientIdToScoutId?.get(senderId) : undefined,
            message: msg as unknown as Record<string, unknown>
          })
        ) {
          log.warn(`[WebRTC Host] Dropping unauthorized TEAM_TAGS_UPDATE from peer ${senderId}`)
          break
        }
        const p = msg as Record<string, any>
        if (p.eventId && p.tag) {
          if (isHostMode) {
            p.eventId = normalizeIncomingEventId(p.eventId) || p.eventId
            if (p.tag.eventId) {
              p.tag.eventId = normalizeIncomingEventId(p.tag.eventId) || p.tag.eventId
            }
          }
          callbacks.onTagUpdateReceived?.(p.tag, p.action, p.eventId, p.teamNumber)
          // Host 广播给其他 Client
          if (isHostMode && senderId) {
            ctx.clients.forEach((_c, cid) => {
              if (cid !== senderId) {
                void ctx.sendMessage(msg, cid).catch(() => {})
              }
            })
          }
        }
        break
      }

      case 'REQUEST_TAGS_SYNC' as any:
        if (isHostMode) {
          if (senderId && quarantinedSenders.has(senderId)) {
            log.warn(`[WebRTC Host] Dropping REQUEST_TAGS_SYNC from quarantined conflicting peer ${senderId}`)
            break
          }
          callbacks.onRequestTagsSync?.(senderId)
        }
        break

      case 'TAGS_FULL_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && p.eventId && Array.isArray(p.tags)) {
          callbacks.onTagsFullSyncReceived?.(p.tags, p.eventId)
        }
        break
      }

      case 'REQUEST_CUSTOM_FIELDS_SYNC' as any:
        if (isHostMode) {
          if (senderId && quarantinedSenders.has(senderId)) {
            log.warn(`[WebRTC Host] Dropping REQUEST_CUSTOM_FIELDS_SYNC from quarantined conflicting peer ${senderId}`)
            break
          }
          callbacks.onRequestCustomFieldsSync?.(senderId)
        }
        break

      case 'CUSTOM_FIELDS_FULL_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.fields)) {
          callbacks.onCustomFieldsFullSyncReceived?.(p.fields, p.eventId)
        }
        break
      }

      case 'CUSTOM_FIELD_UPDATE' as any: {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping CUSTOM_FIELD_UPDATE from quarantined conflicting peer ${senderId}`)
          break
        }
        const cfAuthHook = getSyncHostAdapters().webrtc.isInboundMessageAuthorized
        if (
          cfAuthHook &&
          !cfAuthHook({
            isHostMode,
            senderPeerId: senderId,
            senderUserId: senderId ? ctx.clientIdToScoutId?.get(senderId) : undefined,
            message: msg as unknown as Record<string, unknown>
          })
        ) {
          log.warn(`[WebRTC Host] Dropping unauthorized CUSTOM_FIELD_UPDATE from peer ${senderId}`)
          break
        }
        const p = msg as Record<string, any>
        if (p.field) {
          callbacks.onCustomFieldUpdateReceived?.(p.field, p.action, p.eventId)
          if (isHostMode) {
            // Forward to other clients through SAS-gated sendMessage
            ctx.clients.forEach((_c, cid) => {
              if (cid !== senderId) {
                void ctx.sendMessage(msg, cid).catch(() => {})
              }
            })
          }
        }
        break
      }

      case 'REQUEST_SCHEDULE_SYNC' as any:
        if (isHostMode) {
          if (senderId && quarantinedSenders.has(senderId)) {
            log.warn(`[WebRTC Host] Dropping REQUEST_SCHEDULE_SYNC from quarantined conflicting peer ${senderId}`)
            break
          }
          callbacks.onRequestScheduleSync?.(senderId)
        }
        break

      case 'SCHEDULE_FULL_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.schedules)) {
          callbacks.onScheduleFullSyncReceived?.(p.schedules, p.assignments || [])
        }
        break
      }

      case 'SCHEDULE_BATCH_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.schedules)) {
          callbacks.onScheduleBatchSyncReceived?.(
            p.schedules,
            p.assignments || [],
            p.batchIndex ?? 0,
            p.totalBatches ?? 1
          )
        }
        break
      }

      case 'ASSIGNMENT_UPDATE' as any: {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping ASSIGNMENT_UPDATE from quarantined conflicting peer ${senderId}`)
          break
        }
        const assignAuthHook = getSyncHostAdapters().webrtc.isInboundMessageAuthorized
        if (
          assignAuthHook &&
          !assignAuthHook({
            isHostMode,
            senderPeerId: senderId,
            senderUserId: senderId ? ctx.clientIdToScoutId?.get(senderId) : undefined,
            message: msg as unknown as Record<string, unknown>
          })
        ) {
          log.warn(`[WebRTC Host] Dropping unauthorized ASSIGNMENT_UPDATE from peer ${senderId}`)
          break
        }
        const p = msg as Record<string, any>
        if (p.assignment) {
          callbacks.onAssignmentUpdateReceived?.(p.assignment)
          if (isHostMode) {
            // Forward to other clients through SAS-gated sendMessage
            ctx.clients.forEach((_c, cid) => {
              if (cid !== senderId) {
                void ctx.sendMessage(msg, cid).catch(() => {})
              }
            })
          }
        }
        break
      }

      case 'REQUEST_PIT_SYNC' as any:
        if (isHostMode) {
          if (senderId && quarantinedSenders.has(senderId)) {
            log.warn(`[WebRTC Host] Dropping REQUEST_PIT_SYNC from quarantined conflicting peer ${senderId}`)
            break
          }
          callbacks.onRequestPitSync?.(senderId)
        }
        break

      case 'PIT_SCOUT_FULL_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.records)) {
          callbacks.onPitScoutFullSyncReceived?.(p.records)
        }
        break
      }

      case 'PIT_SCOUT_UPDATE' as any: {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping PIT_SCOUT_UPDATE from quarantined conflicting peer ${senderId}`)
          break
        }
        const pitAuthHook = getSyncHostAdapters().webrtc.isInboundMessageAuthorized
        if (
          pitAuthHook &&
          !pitAuthHook({
            isHostMode,
            senderPeerId: senderId,
            senderUserId: senderId ? ctx.clientIdToScoutId?.get(senderId) : undefined,
            message: msg as unknown as Record<string, unknown>
          })
        ) {
          log.warn(`[WebRTC Host] Dropping unauthorized PIT_SCOUT_UPDATE from peer ${senderId}`)
          break
        }
        const p = msg as Record<string, any>
        if (p.record) {
          if (isHostMode && p.record.eventId) {
            p.record.eventId = normalizeIncomingEventId(p.record.eventId) || p.record.eventId
          }
          callbacks.onPitScoutUpdateReceived?.(p.record)
          if (isHostMode) {
            // Forward to other clients through SAS-gated sendMessage
            ctx.clients.forEach((_c, cid) => {
              if (cid !== senderId) {
                void ctx.sendMessage(msg, cid).catch(() => {})
              }
            })
            // 回传确认回执给发送方 Client
            if (senderId && p.record.teamNumber) {
              ctx.sendMessage(
                {
                  type: 'PIT_SCOUT_ACK',
                  teamNumbers: [p.record.teamNumber],
                  authCode: currentInviteCode
                } as SyncWireMessage,
                senderId
              )
            }
          }
        }
        break
      }

      case 'PIT_SCOUT_BATCH_SYNC' as any: {
        if (isHostMode && senderId && quarantinedSenders.has(senderId)) {
          log.warn(`[WebRTC Host] Dropping PIT_SCOUT_BATCH_SYNC from quarantined conflicting peer ${senderId}`)
          break
        }
        const pitBatchAuthHook = getSyncHostAdapters().webrtc.isInboundMessageAuthorized
        if (
          pitBatchAuthHook &&
          !pitBatchAuthHook({
            isHostMode,
            senderPeerId: senderId,
            senderUserId: senderId ? ctx.clientIdToScoutId?.get(senderId) : undefined,
            message: msg as unknown as Record<string, unknown>
          })
        ) {
          log.warn(`[WebRTC Host] Dropping unauthorized PIT_SCOUT_BATCH_SYNC from peer ${senderId}`)
          break
        }
        const p = msg as Record<string, any>
        if (Array.isArray(p.records) && p.records.length > 0) {
          if (isHostMode) {
            for (const r of p.records) {
              if (r && r.eventId) {
                r.eventId = normalizeIncomingEventId(r.eventId) || r.eventId
              }
            }
          }
          callbacks.onPitScoutBatchSyncReceived?.(p.records, senderId)
          if (isHostMode) {
            // Forward to other clients through SAS-gated sendMessage
            ctx.clients.forEach((_c, cid) => {
              if (cid !== senderId) {
                void ctx.sendMessage(msg, cid).catch(() => {})
              }
            })
            // 回传批量确认回执给发送方 Client
            if (senderId) {
              const teamNumbers = p.records
                .map((r: any) => r?.teamNumber)
                .filter((n: any) => typeof n === 'number')
              if (teamNumbers.length > 0) {
                ctx.sendMessage(
                  {
                    type: 'PIT_SCOUT_ACK',
                    teamNumbers,
                    authCode: currentInviteCode
                  } as SyncWireMessage,
                  senderId
                )
              }
            }
          }
        }
        break
      }

      case 'PIT_SCOUT_ACK' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.teamNumbers)) {
          callbacks.onPitScoutAckReceived?.(p.teamNumbers)
        }
        break
      }

      case 'OFFICIAL_ROSTER_SYNC' as any: {
        const p = msg as Record<string, any>
        if (!isHostMode && Array.isArray(p.teams)) {
          callbacks.onOfficialRosterSyncReceived?.(p.teams)
        }
        break
      }

      case 'EVENT_METADATA':
        if (isHostMode) {
          log.warn(`[WebRTC Host Security] Ignored client-sent EVENT_METADATA from ${senderId}`)
          break
        }
        if (msg.event) {
          console.log(`[WebRTC] Received EVENT_METADATA for event ${msg.event.id} (${msg.event.name})`)
          callbacks.onEventMetadataReceived?.(msg.event)
        }
        break

      default:
        await callbacks.onCustomMessage?.(msg as unknown as SyncCustomMessage, senderId)
        break
    }
  }

  handler.isQuarantinedPeer = (senderId: string) => quarantinedSenders.has(senderId)
  handler.clearQuarantine = (senderId: string) => {
    quarantinedSenders.delete(senderId)
  }

  return handler as ChannelMessageHandler
}
