import type {
  ConnectionStatus,
  SyncRecordPayload,
  SyncRoomMetadata,
  SyncWireMessage,
  WebRtcDirectMessage
} from '../sync/protocol'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'
import { getSyncHostAdapters } from '../sync/adapters'
import { DataChannelSender } from '../transport/dataChannelSender'
import type { ClientEntry } from './types'
import type { OfflineMessageManager } from './offlineQueue'
import type { SasSecurityManager } from './sasManager'

export function getLocalAuthToken(): string | undefined {
  const adapters = getSyncHostAdapters()
  const fromAdapter = adapters.identity.getAuthToken?.() || adapters.identity.getIdentity()?.token
  if (fromAdapter) return fromAdapter
  try {
    const userJson = localStorage.getItem(getSyncNamespaceConfig().storageKeys.authUser)
    if (userJson) {
      const user = JSON.parse(userJson)
      if (user && user.token) return user.token
    }
  } catch {}
  return undefined
}

export interface MessageDispatcherContext {
  isHostMode: () => boolean
  getCurrentInviteCode: () => string
  getHostSessionId: () => string
  getCurrentEventMetadata?: () => SyncRoomMetadata | null
  clients: Map<string, ClientEntry>
  stagedClients?: Map<string, ClientEntry>
  scoutIdToClientIds: Map<string, Set<string>>
  clientIdToScoutId?: Map<string, string>
  clientIdToScoutName?: Map<string, string>
  offlineMessages: OfflineMessageManager
  sas: SasSecurityManager
  getClientDc: () => RTCDataChannel | null
  getClientPc?: () => RTCPeerConnection | null
  getClientSender: () => DataChannelSender | null
  setClientSender: (sender: DataChannelSender | null) => void
  getStatus?: () => ConnectionStatus
  setStatus: (s: ConnectionStatus) => void
  getLocalUserId: () => string | undefined
  setLocalUserId: (id: string | undefined) => void
  getLocalUserName: () => string | undefined
  setLocalUserName: (name: string | undefined) => void
  onClientConnected?: (userId: string, username: string) => void
  onRequestSync?: (sinceVersion: number, clientId: string) => void
}

const HIGH_PRIORITY_MSG_TYPES = new Set<string>([
  'PING',
  'PONG',
  'CLOCK_SYNC_REQ',
  'CLOCK_SYNC_RES',
  'FORCE_CLOCK_RESYNC'
])

export function createMessageDispatcher(ctx: MessageDispatcherContext) {
  const RECORD_CHUNK_SIZE = 15

  function sendMessage(msg: SyncWireMessage, targetId?: string): Promise<void> {
    // 原因：允许宿主把高频遥测或日志回传帧（如 DEV_LOG_BATCH / DEV_LOG_ACK）加入 silentLogMessageTypes，
    // 避免日志传输本身产生的控制台输出再次被日志采集器捕获，导致 250ms 周期空转刷屏。
    const silentLogTypes = getSyncHostAdapters().webrtc.silentLogMessageTypes
    if (!silentLogTypes?.includes(msg.type)) {
      console.log(`[WebRTC] Sending message ${msg.type} to ${targetId || 'all'}`)
    }
    const payload = JSON.stringify(msg)
    const sendOpts = {
      priority: HIGH_PRIORITY_MSG_TYPES.has(msg.type) ? ('high' as const) : ('normal' as const)
    }
    // Do not exempt MERGE_ACCOUNT_* from SAS gating so unverified peers cannot invoke credential auth.
    const isControlMsg =
      msg.type === 'SESSION_CONFLICT' ||
      msg.type === 'SESSION_KICKED' ||
      msg.type === 'TAKEOVER_PROMPT'

    if (ctx.isHostMode()) {
      if (targetId) {
        const peerSas = ctx.sas.clientSasStates.get(targetId)
        if (peerSas === 'PENDING_VERIFICATION' && !isControlMsg) {
          console.log(`[WebRTC Security Gating] Host: Buffering outgoing ${msg.type} for peer ${targetId} (SAS pending).`)
          const q = ctx.sas.hostPendingOutgoing.get(targetId) || []
          q.push({ msg, targetId })
          ctx.sas.hostPendingOutgoing.set(targetId, q)
          return Promise.resolve()
        }
        if (peerSas === 'REJECTED') {
          console.warn(`[WebRTC Security Gating] Dropping message to rejected peer ${targetId}.`)
          return Promise.resolve()
        }
        const c = ctx.clients.get(targetId) || ctx.stagedClients?.get(targetId)
        if (c) {
          if (c.dc && c.dc.readyState === 'open') {
            if (!c.sender || c.sender.isAborted() || c.sender.getChannel() !== c.dc) {
              c.sender = new DataChannelSender(c.dc)
            }
            return c.sender.enqueueSend(payload, sendOpts)
          } else if (c.drainingVirtualDc && c.drainingVirtualDc.readyState === 'open') {
            // Draining fallback: use local sender, do not mutate c.sender
            const localSender = new DataChannelSender(c.drainingVirtualDc)
            return localSender.enqueueSend(payload, sendOpts)
          }
        }
        return Promise.resolve()
      } else {
        const promises: Promise<void>[] = []
        ctx.clients.forEach((c, peerId) => {
          const peerSas = ctx.sas.clientSasStates.get(peerId)
          if (peerSas === 'PENDING_VERIFICATION' && !isControlMsg) {
            console.log(`[WebRTC Security Gating] Host: Buffering broadcast ${msg.type} for peer ${peerId} (SAS pending).`)
            const q = ctx.sas.hostPendingOutgoing.get(peerId) || []
            q.push({ msg, targetId: peerId })
            ctx.sas.hostPendingOutgoing.set(peerId, q)
            return
          }
          if (peerSas === 'REJECTED') return
          if (c.dc && c.dc.readyState === 'open') {
            if (!c.sender || c.sender.isAborted() || c.sender.getChannel() !== c.dc) {
              c.sender = new DataChannelSender(c.dc)
            }
            promises.push(c.sender.enqueueSend(payload, sendOpts))
          } else if (c.drainingVirtualDc && c.drainingVirtualDc.readyState === 'open') {
            const localSender = new DataChannelSender(c.drainingVirtualDc)
            promises.push(localSender.enqueueSend(payload, sendOpts))
          }
        })
        return Promise.all(promises).then(() => {})
      }
    } else {
      if (ctx.sas.clientSasState === 'PENDING_VERIFICATION' && !isControlMsg) {
        console.log(`[WebRTC Security Gating] Client: Buffering outgoing ${msg.type} to host (SAS pending).`)
        ctx.sas.clientPendingOutgoing.push({ msg, targetId })
        return Promise.resolve()
      }
      if (ctx.sas.clientSasState === 'REJECTED') {
        console.warn(`[WebRTC Security Gating] Dropping outgoing message to rejected host.`)
        return Promise.resolve()
      }
      const clientDc = ctx.getClientDc()
      if (clientDc && clientDc.readyState === 'open') {
        let clientSender = ctx.getClientSender()
        if (!clientSender || clientSender.isAborted() || clientSender.getChannel() !== clientDc) {
          clientSender = new DataChannelSender(clientDc, (isCongested) => {
            if (isCongested) {
              ctx.setStatus('unstable')
              return
            }
            // 原因：DataChannelSender 在背压期间触发 onCongestion(true) 将状态翻为 'unstable'，
            // 若在发送成功、队列排空触发 onCongestion(false) 时不对称恢复，连接即使恢复畅通也会永久停留在 'unstable'。
            if (ctx.getStatus?.() === 'unstable') {
              const pc = ctx.getClientPc?.()
              const isVirtual = Boolean((clientDc as any)?.isVirtual)
              if (clientDc.readyState === 'open' && (isVirtual || !pc || pc.connectionState === 'connected')) {
                ctx.setStatus('connected')
              }
            }
          })
          ctx.setClientSender(clientSender)
        }
        return clientSender.enqueueSend(payload, sendOpts)
      }
      return Promise.resolve()
    }
  }

  function promoteTakeover(
    userId: string,
    username: string,
    newClientId: string,
    oldClientId: string | undefined,
    reason: string
  ) {
    if (oldClientId && oldClientId !== newClientId) {
      sendMessage(
        {
          type: 'SESSION_KICKED',
          reason,
          authCode: ctx.getCurrentInviteCode()
        },
        oldClientId
      )
      const old = ctx.clients.get(oldClientId)
      if (old) {
        if (old.drainingVirtualDc) {
          try { old.drainingVirtualDc.close() } catch {}
          old.drainingVirtualDc = undefined
        }
        if (old.dc) old.dc.onclose = null
        old.pc.onconnectionstatechange = null
        old.pc.oniceconnectionstatechange = null
        old.dc?.close()
        old.pc.close()
        ctx.clients.delete(oldClientId)
      }
      ctx.clientIdToScoutId?.delete(oldClientId)
      ctx.clientIdToScoutName?.delete(oldClientId)
      ctx.sas.cleanupPeerResources(oldClientId)
    }

    const staged = ctx.stagedClients?.get(newClientId)
    if (staged) {
      const oldActive = ctx.clients.get(newClientId)
      if (oldActive && oldActive !== staged) {
        if (oldActive.drainingVirtualDc) {
          try { oldActive.drainingVirtualDc.close() } catch {}
          oldActive.drainingVirtualDc = undefined
        }
        if (oldActive.dc) oldActive.dc.onclose = null
        oldActive.pc.onconnectionstatechange = null
        oldActive.pc.oniceconnectionstatechange = null
        oldActive.dc?.close()
        oldActive.pc.close()
      }
      ctx.clients.set(newClientId, staged)
      ctx.stagedClients?.delete(newClientId)
    }

    let clientSet = ctx.scoutIdToClientIds.get(userId)
    if (!clientSet) {
      clientSet = new Set<string>()
      ctx.scoutIdToClientIds.set(userId, clientSet)
    }
    clientSet.add(newClientId)
    ctx.clientIdToScoutId?.set(newClientId, userId)
    ctx.clientIdToScoutName?.set(newClientId, username)
    ctx.onClientConnected?.(userId, username)

    const meta = ctx.getCurrentEventMetadata?.()
    if (meta) {
      sendMessage(
        {
          type: 'EVENT_METADATA',
          event: meta,
          authCode: ctx.getCurrentInviteCode() || undefined,
          hostSessionId: ctx.getHostSessionId() || undefined
        },
        newClientId
      )
    }

    sendMessage(
      {
        type: 'TAKEOVER_SUCCESS',
        authCode: ctx.getCurrentInviteCode() || undefined,
        message: 'Session takeover successfully completed'
      },
      newClientId
    )

    ctx.onRequestSync?.(0, newClientId)
  }

  function requestSync(
    sinceVersion: number = 0,
    authCode?: string,
    senderUserId?: string,
    senderUserName?: string,
    token?: string
  ) {
    if (senderUserId) ctx.setLocalUserId(senderUserId)
    if (senderUserName) ctx.setLocalUserName(senderUserName)
    const authToken = token || getLocalAuthToken()

    sendMessage({
      type: 'REQUEST_SYNC',
      lastSyncTime: '',
      sinceVersion,
      authCode: authCode || ctx.getCurrentInviteCode(),
      senderUserId,
      senderUserName,
      token: authToken,
      hostSessionId: ctx.isHostMode() ? ctx.getHostSessionId() : undefined
    })
  }

  function pushRecords(records: SyncRecordPayload[], targetId?: string): Promise<void> {
    const isHost = ctx.isHostMode()
    const authToken = isHost ? undefined : getLocalAuthToken()
    const currentInviteCode = ctx.getCurrentInviteCode()
    const hostSessionId = ctx.getHostSessionId()

    const firstRecord = records?.[0] as (SyncRecordPayload & { scoutName?: string }) | undefined
    const fallbackUserId = ctx.getLocalUserId() || firstRecord?.scoutId
    const fallbackUsername = ctx.getLocalUserName() || (typeof firstRecord?.scoutName === 'string' ? firstRecord.scoutName : undefined)
    if (fallbackUserId && !ctx.getLocalUserId()) ctx.setLocalUserId(fallbackUserId)
    if (fallbackUsername && !ctx.getLocalUserName()) ctx.setLocalUserName(fallbackUsername)

    const effectiveUserId = isHost ? undefined : (ctx.getLocalUserId() || fallbackUserId)
    const effectiveUsername = isHost ? undefined : (ctx.getLocalUserName() || fallbackUsername)

    if (!records || records.length === 0) {
      return sendMessage(
        {
          type: 'SYNC_DATA',
          records: [],
          authCode: currentInviteCode,
          senderUserId: effectiveUserId,
          senderUserName: effectiveUsername,
          token: authToken,
          hostSessionId: isHost ? hostSessionId : undefined
        },
        targetId
      )
    }
    const promises: Promise<void>[] = []
    for (let i = 0; i < records.length; i += RECORD_CHUNK_SIZE) {
      const chunk = records.slice(i, i + RECORD_CHUNK_SIZE)
      promises.push(
        sendMessage(
          {
            type: 'SYNC_DATA',
            records: chunk,
            authCode: currentInviteCode,
            senderUserId: effectiveUserId,
            senderUserName: effectiveUsername,
            token: authToken,
            hostSessionId: isHost ? hostSessionId : undefined
          },
          targetId
        )
      )
    }
    return Promise.all(promises).then(() => {})
  }

  function ackRecords(
    recordIds: string[],
    targetId?: string,
    stampedRecords?: SyncRecordPayload[],
    rejectedRecordIds?: string[]
  ) {
    return sendMessage(
      {
        type: 'ACK_SYNC',
        recordIds,
        stampedRecords,
        rejectedRecordIds,
        authCode: ctx.getCurrentInviteCode(),
        hostSessionId: ctx.isHostMode() ? ctx.getHostSessionId() : undefined
      },
      targetId
    )
  }

  async function sendDirectMessage(payload: {
    targetId: string
    title: string
    body: string
    messageId?: string
    senderId?: string
    senderName?: string
    targetName?: string
  }): Promise<boolean> {
    const currentInviteCode = ctx.getCurrentInviteCode()
    const localUserId = ctx.getLocalUserId()
    const localUserName = ctx.getLocalUserName()

    const directMsg: WebRtcDirectMessage = {
      type: 'DIRECT_MESSAGE',
      messageId:
        payload.messageId ||
        (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `msg-${Date.now()}`),
      targetId: payload.targetId,
      targetName: payload.targetName,
      senderId: payload.senderId || localUserId,
      senderName: payload.senderName || localUserName,
      title: payload.title,
      body: payload.body,
      authCode: currentInviteCode
    }

    if (ctx.isHostMode()) {
      const targetClientIds = ctx.scoutIdToClientIds.get(payload.targetId)
      let sent = false
      let buffered = false
      let rejected = false

      const deliverToClient = async (
        peerId: string,
        targetClient: ClientEntry
      ): Promise<'sent' | 'buffered' | 'rejected' | 'unavailable'> => {
        const peerSas = ctx.sas.clientSasStates.get(peerId)
        if (peerSas === 'REJECTED') {
          console.warn(`[WebRTC Security Gating] Dropping DIRECT_MESSAGE to rejected peer ${peerId}.`)
          return 'rejected'
        }
        if (peerSas === 'PENDING_VERIFICATION') {
          await sendMessage(directMsg, peerId)
          return 'buffered'
        }
        if (
          (targetClient.dc && targetClient.dc.readyState === 'open') ||
          (targetClient.drainingVirtualDc && targetClient.drainingVirtualDc.readyState === 'open')
        ) {
          await sendMessage(directMsg, peerId)
          return 'sent'
        }
        return 'unavailable'
      }

      if (targetClientIds && targetClientIds.size > 0) {
        for (const cid of targetClientIds) {
          const targetClient = ctx.clients.get(cid)
          if (targetClient) {
            const outcome = await deliverToClient(cid, targetClient)
            if (outcome === 'sent') sent = true
            else if (outcome === 'buffered') buffered = true
            else if (outcome === 'rejected') rejected = true
          }
        }
      } else {
        const targetClient = ctx.clients.get(payload.targetId)
        if (targetClient) {
          const outcome = await deliverToClient(payload.targetId, targetClient)
          if (outcome === 'sent') sent = true
          else if (outcome === 'buffered') buffered = true
          else if (outcome === 'rejected') rejected = true
        }
      }

      if (!sent && !buffered && !rejected) {
        ctx.offlineMessages.enqueue(payload.targetId, directMsg)
      }
      return sent
    } else {
      if (ctx.sas.clientSasState === 'REJECTED') {
        console.warn('[WebRTC Security Gating] Dropping outgoing DIRECT_MESSAGE to rejected host.')
        return false
      }
      if (ctx.sas.clientSasState === 'PENDING_VERIFICATION') {
        await sendMessage(directMsg)
        return false
      }
      const clientDc = ctx.getClientDc()
      if (clientDc && clientDc.readyState === 'open') {
        await sendMessage(directMsg)
        return true
      }
      return false
    }
  }

  function broadcastTagUpdate(tag: { eventId: string; teamNumber: number; [key: string]: unknown }, action: 'ADD' | 'REMOVE', targetId?: string) {
    const isHost = ctx.isHostMode()
    const authToken = isHost ? undefined : getLocalAuthToken()
    const payload: Record<string, unknown> = {
      type: 'TEAM_TAGS_UPDATE',
      eventId: tag.eventId,
      teamNumber: tag.teamNumber,
      tag,
      action,
      authCode: ctx.getCurrentInviteCode(),
      senderUserId: isHost ? undefined : ctx.getLocalUserId(),
      token: authToken,
      hostSessionId: isHost ? ctx.getHostSessionId() : undefined
    }
    return sendMessage(payload as unknown as SyncWireMessage, targetId)
  }

  function sendTagsFullSync(tags: unknown[], eventId: string, targetId?: string) {
    const isHost = ctx.isHostMode()
    const authToken = isHost ? undefined : getLocalAuthToken()
    const payload: Record<string, unknown> = {
      type: 'TAGS_FULL_SYNC',
      eventId,
      tags,
      authCode: ctx.getCurrentInviteCode(),
      senderUserId: isHost ? undefined : ctx.getLocalUserId(),
      token: authToken,
      hostSessionId: isHost ? ctx.getHostSessionId() : undefined
    }
    return sendMessage(payload as unknown as SyncWireMessage, targetId)
  }

  function requestTagsSync(eventId: string, targetId?: string) {
    const isHost = ctx.isHostMode()
    const authToken = isHost ? undefined : getLocalAuthToken()
    const payload: Record<string, unknown> = {
      type: 'REQUEST_TAGS_SYNC',
      eventId,
      authCode: ctx.getCurrentInviteCode(),
      senderUserId: isHost ? undefined : ctx.getLocalUserId(),
      token: authToken,
      hostSessionId: isHost ? ctx.getHostSessionId() : undefined
    }
    return sendMessage(payload as unknown as SyncWireMessage, targetId)
  }

  function requestTakeover(username: string, userId?: string) {
    return sendMessage({
      type: 'TAKEOVER_REQUEST',
      username,
      userId,
      authCode: ctx.getCurrentInviteCode()
    })
  }

  function sendTakeoverDecision(username: string, permit: boolean) {
    return sendMessage({
      type: 'TAKEOVER_DECISION',
      username,
      permit,
      authCode: ctx.getCurrentInviteCode()
    })
  }

  function sendIdentityMigration(eventId: string, oldScoutId: string, newScoutId: string, newScoutName: string) {
    if (!eventId || !oldScoutId || !newScoutId || !newScoutName) return
    return sendMessage({
      type: 'IDENTITY_MIGRATION',
      eventId,
      oldScoutId,
      newScoutId,
      newScoutName,
      authCode: ctx.getCurrentInviteCode()
    })
  }

  return {
    sendMessage,
    promoteTakeover,
    requestSync,
    pushRecords,
    ackRecords,
    sendDirectMessage,
    broadcastTagUpdate,
    sendTagsFullSync,
    requestTagsSync,
    requestTakeover,
    sendTakeoverDecision,
    sendIdentityMigration
  }
}
