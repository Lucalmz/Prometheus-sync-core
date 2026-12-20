import { getSyncHostAdapters } from '../sync/adapters'
import type { ChannelMessageHandlerContext } from './channelMessageHandler'

const IDENTITY_AND_TAKEOVER_MESSAGE_TYPES = new Set([
  'TAKEOVER_REQUEST',
  'TAKEOVER_DECISION',
  'SESSION_CONFLICT',
  'TAKEOVER_PROMPT',
  'TAKEOVER_SUCCESS',
  'SESSION_KICKED',
  'IDENTITY_MIGRATION',
  'ACK_MIGRATION',
  'MERGE_ACCOUNT_REQUEST',
  'MERGE_ACCOUNT_RESPONSE'
])

export function isChannelIdentityAndTakeoverMessageType(type: string | undefined): boolean {
  return Boolean(type && IDENTITY_AND_TAKEOVER_MESSAGE_TYPES.has(type))
}

/**
 * 处理会话接管 (TAKEOVER_*)、冲突与踢出 (SESSION_CONFLICT / SESSION_KICKED)、
 * 身份迁移 (IDENTITY_MIGRATION / ACK_MIGRATION) 及账号合并 (MERGE_ACCOUNT_*) 协议
 * @returns true 表示消息已由本模块处理完毕
 */
export async function handleChannelIdentityAndTakeoverMessage(
  ctx: ChannelMessageHandlerContext,
  quarantinedSenders: Set<string>,
  msg: any,
  senderId?: string
): Promise<boolean> {
  const isHostMode = ctx.isHostMode()
  const currentInviteCode = ctx.currentInviteCode()
  const callbacks = ctx.callbacks

  switch (msg.type) {
    case 'TAKEOVER_REQUEST': {
      if (!isHostMode || !senderId) return true
      const username = msg.username
      let userId: string | undefined = msg.userId
      if (!userId && username) {
        for (const [cid, name] of ctx.clientIdToScoutName.entries()) {
          if (name.trim().toLowerCase() === username.trim().toLowerCase()) {
            userId = ctx.clientIdToScoutId.get(cid)
            break
          }
        }
      }
      if (!username || !userId) return true

      // 30s Cooldown check (case-insensitive so attackers cannot bypass rate limits by toggling casing)
      const cooldownKey = username.trim().toLowerCase()
      const now = Date.now()
      const lastReq = ctx.takeoverCooldowns.get(cooldownKey) || 0
      if (now - lastReq < 30000) {
        console.warn(`[WebRTC Host] Takeover request rate limited for "${username}"`)
        ctx.sendMessage(
          {
            type: 'SESSION_CONFLICT',
            conflictingUsername: username,
            conflictingUserId: userId,
            rejected: true,
            authCode: currentInviteCode
          },
          senderId
        )
        return true
      }
      ctx.takeoverCooldowns.set(cooldownKey, now)

      const clientIds = ctx.scoutIdToClientIds.get(userId)
      const oldClientId = clientIds ? Array.from(clientIds).find((cid) => cid !== senderId) : undefined
      const oldClient = oldClientId ? ctx.clients.get(oldClientId) : undefined

      if (!oldClientId || !oldClient || !oldClient.dc || oldClient.dc.readyState !== 'open') {
        // Old client is not connected, immediately permit takeover
        ctx.promoteTakeover(userId, username, senderId, oldClientId, 'TAKEOVER_PERMITTED')
        return true
      }

      // Send 15s takeover prompt to old client
      ctx.sendMessage(
        {
          type: 'TAKEOVER_PROMPT',
          requesterUsername: username,
          timeoutSeconds: 15,
          authCode: currentInviteCode
        },
        oldClientId
      )

      const existingPending = ctx.pendingTakeovers.get(userId)
      if (existingPending) {
        clearTimeout(existingPending.timeoutTimer)
      }

      const timer = setTimeout(() => {
        console.log(`[WebRTC Host] 15s takeover prompt timed out for "${username}". Auto-permitting takeover.`)
        ctx.pendingTakeovers.delete(userId)
        ctx.promoteTakeover(userId, username, senderId, oldClientId, 'TAKEOVER_TIMEOUT')
      }, 15000)

      ctx.pendingTakeovers.set(userId, {
        newClientId: senderId,
        oldClientId,
        username,
        timeoutTimer: timer
      })
      return true
    }

    case 'TAKEOVER_DECISION': {
      if (!isHostMode || !senderId) return true
      const username = msg.username

      // Security: ONLY the original challenged socket (pending.oldClientId === senderId) may decide a takeover;
      // matching by username/userId alone lets the requester self-approve and kick the legitimate session.
      let pendingKey: string | undefined
      let pending: { newClientId: string; oldClientId?: string; username: string; timeoutTimer: any } | undefined
      for (const [key, p] of ctx.pendingTakeovers.entries()) {
        if (p.oldClientId && p.oldClientId === senderId) {
          pending = p
          pendingKey = key
          break
        }
      }
      if (!pending || !pendingKey) {
        console.warn(`[WebRTC Host Security] Ignored unauthorized TAKEOVER_DECISION from ${senderId} for "${username || ''}"`)
        return true
      }

      const targetUserId = pendingKey

      clearTimeout(pending.timeoutTimer)
      ctx.pendingTakeovers.delete(pendingKey)

      if (msg.permit) {
        ctx.promoteTakeover(targetUserId, pending.username, pending.newClientId, pending.oldClientId, 'TAKEOVER_PERMITTED')
      } else {
        console.log(`[WebRTC Host] Takeover rejected by old client for "${username}"`)
        ctx.sendMessage(
          {
            type: 'SESSION_CONFLICT',
            conflictingUsername: pending.username,
            conflictingUserId: targetUserId,
            rejected: true,
            authCode: currentInviteCode
          },
          pending.newClientId
        )
      }
      return true
    }

    case 'SESSION_CONFLICT':
      if (isHostMode) {
        console.warn(`[WebRTC Host Security] Ignored client-sent SESSION_CONFLICT from ${senderId}`)
        return true
      }
      callbacks.onSessionConflict?.(
        msg.conflictingUsername,
        msg.conflictingUserId,
        msg.rejected,
        msg.conflictType,
        msg.suggestedName
      )
      return true

    case 'TAKEOVER_PROMPT':
      if (isHostMode) {
        console.warn(`[WebRTC Host Security] Ignored client-sent TAKEOVER_PROMPT from ${senderId}`)
        return true
      }
      callbacks.onTakeoverPrompt?.(msg.requesterUsername, msg.timeoutSeconds)
      return true

    case 'TAKEOVER_SUCCESS':
      if (isHostMode) {
        console.warn(`[WebRTC Host Security] Ignored client-sent TAKEOVER_SUCCESS from ${senderId}`)
        return true
      }
      console.log('[WebRTC] Session takeover was successful!')
      callbacks.onTakeoverSuccess?.()
      return true

    case 'SESSION_KICKED':
      if (isHostMode) {
        console.warn(`[WebRTC Host Security] Ignored client-sent SESSION_KICKED from ${senderId}`)
        return true
      }
      console.warn(`[WebRTC] Session kicked by host. Reason: ${msg.reason}`)
      callbacks.onSessionKicked?.(msg.reason)
      // 原因：仅 closeClient() 而不标记显式关闭并关停 SignalingChannel 时，Host 每 3 秒广播的 host_heartbeat
      // 会触发 maybeRecoverOnHostPresence() 将已被踢出的客户端自动复活重连。优先调用 kickClient() 彻底退出房间。
      if (ctx.kickClient) {
        ctx.kickClient()
      } else {
        ctx.closeClient()
      }
      ctx.setStatus('offline')
      return true

    case 'IDENTITY_MIGRATION':
      if (msg.eventId && msg.oldScoutId && msg.newScoutId && msg.newScoutName) {
        if (isHostMode && senderId) {
          const boundScoutId = ctx.clientIdToScoutId.get(senderId)
          // Security: refuse migrating an oldScoutId that does not belong to this sender.
          if (boundScoutId && msg.oldScoutId !== boundScoutId) {
            console.warn(
              `[WebRTC Host Security] Rejected IDENTITY_MIGRATION from ${senderId}: oldScoutId=${msg.oldScoutId} != bound=${boundScoutId}`
            )
            return true
          }
          const hostIdentity = getSyncHostAdapters().identity.getIdentity()
          const hostUserId = hostIdentity?.userId || ctx.getUserId?.() || ''
          const hostUsername = hostIdentity?.username || ctx.getUsername?.() || ''
          const hasOtherActivePeer = (uid: string): boolean => {
            const set = ctx.scoutIdToClientIds.get(uid)
            if (!set) return false
            for (const cid of set) {
              if (cid !== senderId) {
                const peer = ctx.clients.get(cid)
                if (peer && peer.dc && peer.dc.readyState === 'open') return true
              }
            }
            return false
          }
          if (
            (hostUserId && (msg.oldScoutId === hostUserId || msg.newScoutId === hostUserId)) ||
            hasOtherActivePeer(msg.oldScoutId) ||
            hasOtherActivePeer(msg.newScoutId)
          ) {
            console.warn(
              `[WebRTC Host Security] Rejected IDENTITY_MIGRATION from ${senderId}: target/source user belongs to Host or another active peer`
            )
            return true
          }
          const normalizedNewName = String(msg.newScoutName).trim().toLowerCase()
          let hasNameCollision = Boolean(
            hostUsername &&
            hostUserId !== msg.newScoutId &&
            hostUsername.trim().toLowerCase() === normalizedNewName
          )
          if (!hasNameCollision) {
            for (const [otherUid, otherCids] of ctx.scoutIdToClientIds.entries()) {
              if (otherUid === msg.newScoutId) continue
              for (const cid of otherCids) {
                if (cid === senderId) continue
                const otherName = ctx.clientIdToScoutName.get(cid)
                const otherPeer = ctx.clients.get(cid)
                if (
                  otherName &&
                  otherName.trim().toLowerCase() === normalizedNewName &&
                  otherPeer?.dc?.readyState === 'open'
                ) {
                  hasNameCollision = true
                  break
                }
              }
              if (hasNameCollision) break
            }
          }
          if (hasNameCollision) {
            console.warn(
              `[WebRTC Host Security] Rejected IDENTITY_MIGRATION from ${senderId}: newScoutName "${msg.newScoutName}" still collides`
            )
            return true
          }
        }
        console.log(
          `[WebRTC] Received IDENTITY_MIGRATION for event ${msg.eventId}: ${msg.oldScoutId} -> ${msg.newScoutId} (${msg.newScoutName})`
        )
        if (callbacks.onIdentityMigration) {
          await callbacks.onIdentityMigration(msg.eventId, msg.oldScoutId, msg.newScoutId, msg.newScoutName)
        }
        if (isHostMode) {
          if (senderId) {
            quarantinedSenders.delete(senderId)
            // Only migrate this sender's own socket mapping; never hijack other peers' sockets from oldSet.
            const oldSet = ctx.scoutIdToClientIds.get(msg.oldScoutId)
            if (oldSet) {
              oldSet.delete(senderId)
              if (oldSet.size === 0) {
                ctx.scoutIdToClientIds.delete(msg.oldScoutId)
              }
            }
            let targetSet = ctx.scoutIdToClientIds.get(msg.newScoutId)
            if (!targetSet) {
              targetSet = new Set<string>()
              ctx.scoutIdToClientIds.set(msg.newScoutId, targetSet)
            }
            targetSet.add(senderId)
            ctx.clientIdToScoutId.set(senderId, msg.newScoutId)
            ctx.clientIdToScoutName.set(senderId, msg.newScoutName)
          }
          // Broadcast IDENTITY_MIGRATION to all other clients through SAS-gated sendMessage
          ctx.clients.forEach((_c, cid) => {
            if (cid !== senderId) {
              void ctx.sendMessage(msg, cid).catch(() => {})
            }
          })
          if (senderId) {
            ctx.sendMessage(
              {
                type: 'ACK_MIGRATION',
                eventId: msg.eventId,
                newScoutId: msg.newScoutId,
                authCode: currentInviteCode
              },
              senderId
            )
          }
        }
      }
      return true

    case 'ACK_MIGRATION':
      if (isHostMode) return true
      console.log(`[WebRTC] Host acknowledged identity migration for newScoutId ${msg.newScoutId}`)
      return true

    case 'MERGE_ACCOUNT_REQUEST': {
      if (!isHostMode) return true
      const { requestId, targetUsername, targetPassword, sourceUserId } = msg
      try {
        const cleanUser = (targetUsername || '').trim()
        const rawPwd = targetPassword ?? ''
        const authAdapter = getSyncHostAdapters().identity
        if (!authAdapter.authenticateCredentials) {
          throw new Error('Credential authentication adapter not configured')
        }
        const authRes = await authAdapter.authenticateCredentials(cleanUser, rawPwd)

        if (!authRes || !authRes.id) {
          throw new Error('Invalid credentials')
        }

        if (senderId && sourceUserId && sourceUserId !== authRes.id) {
          const boundScoutId = ctx.clientIdToScoutId.get(senderId)
          if (boundScoutId && boundScoutId !== sourceUserId) {
            throw new Error('Source identity mismatch')
          }
          const hostUserId = authAdapter.getIdentity()?.userId || ctx.getUserId?.() || ''
          if (hostUserId && sourceUserId === hostUserId) {
            throw new Error('Cannot merge another active user account')
          }
          const sourcePeers = ctx.scoutIdToClientIds.get(sourceUserId)
          if (sourcePeers) {
            for (const cid of sourcePeers) {
              if (cid !== senderId) {
                const peer = ctx.clients.get(cid)
                if (peer && peer.dc && peer.dc.readyState === 'open') {
                  throw new Error('Cannot merge another active user account')
                }
              }
            }
          }
        }

        const currentEventId = ctx.getCurrentEventId?.() || ctx.currentInviteCode()
        if (callbacks.onIdentityMigration && currentEventId && sourceUserId && sourceUserId !== authRes.id) {
          await callbacks.onIdentityMigration(currentEventId, sourceUserId, authRes.id, authRes.username)
        }

        if (senderId) {
          quarantinedSenders.delete(senderId)
          let targetSet = ctx.scoutIdToClientIds.get(authRes.id)
          if (!targetSet) {
            targetSet = new Set<string>()
            ctx.scoutIdToClientIds.set(authRes.id, targetSet)
          }
          // Only rebind this sender's own socket; never hijack other peers sharing sourceUserId.
          if (sourceUserId && sourceUserId !== authRes.id) {
            const oldSet = ctx.scoutIdToClientIds.get(sourceUserId)
            if (oldSet) {
              oldSet.delete(senderId)
              if (oldSet.size === 0) {
                ctx.scoutIdToClientIds.delete(sourceUserId)
              }
            }
          }
          targetSet.add(senderId)
          ctx.clientIdToScoutId.set(senderId, authRes.id)
          ctx.clientIdToScoutName.set(senderId, authRes.username)
        }

        // Broadcast IDENTITY_MIGRATION to all other connected clients if ID changed
        if (currentEventId && sourceUserId && sourceUserId !== authRes.id) {
          const migrationMsg = {
            type: 'IDENTITY_MIGRATION' as const,
            eventId: currentEventId,
            oldScoutId: sourceUserId,
            newScoutId: authRes.id,
            newScoutName: authRes.username,
            authCode: currentInviteCode
          }
          ctx.clients.forEach((_c, cid) => {
            if (cid !== senderId) {
              void ctx.sendMessage(migrationMsg, cid).catch(() => {})
            }
          })
        }

        if (senderId) {
          await ctx.sendMessage(
            {
              type: 'MERGE_ACCOUNT_RESPONSE',
              requestId,
              success: true,
              newId: authRes.id,
              newUsername: authRes.username,
              token: authRes.token,
              authCode: currentInviteCode
            },
            senderId
          )
        }
      } catch (err: any) {
        console.warn('[WebRTC Host] Account merge failed for request:', requestId, err?.message)
        let errorMsg = err?.message || 'Invalid target account password'
        if (err?.status === 401 || errorMsg.includes('401') || errorMsg.includes('Invalid credentials')) {
          errorMsg = 'Invalid target account password'
        }
        if (senderId) {
          await ctx.sendMessage(
            {
              type: 'MERGE_ACCOUNT_RESPONSE',
              requestId,
              success: false,
              error: errorMsg,
              authCode: currentInviteCode
            },
            senderId
          )
        }
      }
      return true
    }

    case 'MERGE_ACCOUNT_RESPONSE': {
      if (isHostMode) return true
      if (ctx.handleMergeAccountResponse) {
        ctx.handleMergeAccountResponse(msg)
      }
      return true
    }

    default:
      return false
  }
}
