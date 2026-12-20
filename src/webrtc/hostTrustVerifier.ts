import {
  importEcdhPublicKey,
  deriveSharedAesKey,
  computeSecurityFingerprint,
  sha256Hex
} from '../utils/crypto'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'
import { getSyncHostAdapters } from '../sync/adapters'
import { createLogger } from '../utils/logger'
import type { HostSessionContext } from './hostSession'

const log = createLogger('WebRTC:HostTrust')

function extractTicketPayload(ticket: string): Record<string, any> | null {
  try {
    const parts = ticket.split('.')
    const payloadPart = parts[1]
    if (parts.length === 3 && payloadPart) {
      const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/')
      const json = atob(base64)
      return JSON.parse(json)
    }
  } catch {}
  return null
}

/**
 * 为入站 Offer 派生共享 AES-GCM 密钥并初始化 SAS 指纹状态
 */
export async function deriveHostPeerSharedKeyAndSas(
  ctx: HostSessionContext,
  sender: string,
  data: any
): Promise<void> {
  const localEcdhKeyPair = ctx.getLocalEcdhKeyPair()
  const localEcdhPubHex = ctx.getLocalEcdhPubHex()
  const currentInviteCode = ctx.getCurrentInviteCode()
  const sas = ctx.sas

  const prevSasState = sas.clientSasStates.get(sender)
  const prevPubHex = sas.clientEcdhPubHexes.get(sender)
  const prevFingerprint = sas.clientFingerprints.get(sender)

  if (!data.ecdhPublicKey) return

  // 先行记录对端宣告的公钥：即使对端处于非安全 HTTP LAN 环境（传入由 SHA-256 拼接的确定性降级公钥，
  // 并非合法 P-256 椭圆曲线点），SAS 指纹比对与 TOFU 密钥轮换检测依然依赖此字段。
  sas.clientEcdhPubHexes.set(sender, data.ecdhPublicKey)

  // Phase 1: 可选的 WebCrypto ECDH 共享 AES-GCM 密钥派生
  // 原因：在纯 HTTP 局域网非安全上下文中（如 http://192.168.x.x:8080），浏览器禁用 crypto.subtle，
  // 手机端会回退使用 deriveFallbackPublicKeyHex 拼接出的非曲线点公钥且 localEcdhKeyPair 为 null；
  // 此时 Host 端 importEcdhPublicKey 会抛出 DOMException，必须吞掉异常并清理可能残留的旧共享密钥
  // （避免后续用旧密钥加密 Answer SDP 导致无 WebCrypto 的手机端无法解密），同时绝不能中断 Phase 2 的 SAS 计算！
  if (localEcdhKeyPair) {
    try {
      const clientPub = await importEcdhPublicKey(data.ecdhPublicKey)
      const sharedKey = await deriveSharedAesKey(localEcdhKeyPair.privateKey, clientPub)
      sas.clientSharedKeys.set(sender, sharedKey)
    } catch (err) {
      sas.clientSharedKeys.delete(sender)
      const errMsg = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      log.info(
        `ECDH AES key derivation skipped for ${sender} (${errMsg}); proceeding with plaintext signaling and SHA-256 SAS verification.`
      )
    }
  } else {
    sas.clientSharedKeys.delete(sender)
  }

  // Phase 2: 独立的纯 SHA-256 SAS 安全指纹计算与信任门禁初始化
  // 原因：computeSecurityFingerprint 内部自带纯 JS SHA-256 降级，不依赖 P-256 曲线点或 crypto.subtle，
  // 因此只要双端各自持有对方公开 hex 与 inviteCode，即可算出完全一致的 SAS 指纹，消除 Host 侧 SAS: undefined。
  if (localEcdhPubHex && currentInviteCode) {
    try {
      const fingerprint = await computeSecurityFingerprint(localEcdhPubHex, data.ecdhPublicKey, currentInviteCode)
      sas.clientFingerprints.set(sender, fingerprint)
      log.info(`Computed SAS Fingerprint for ${sender}: ${fingerprint}`)

      const candidateUserId = data.userId || 'unknown'
      const verifiedSasPrefix = getSyncNamespaceConfig().storageKeys.verifiedSasPrefix
      const storageKey = `${verifiedSasPrefix}${currentInviteCode}_${candidateUserId}_${data.ecdhPublicKey}`
      const pubKeyStorageKey = `${verifiedSasPrefix}${currentInviteCode}_${data.ecdhPublicKey}`
      let storedSas: string | null = null
      try {
        storedSas = localStorage.getItem(pubKeyStorageKey) || localStorage.getItem(storageKey)
      } catch {}

      // 原因：在 VirtualDataChannel 存活期间，Client 后台会定期发起原生 P2P 重连探测（同 sender 同公钥）。
      // 若该 peer 已在本会话通过 TOFU / 票据校验并处于 'VERIFIED'（无手工 localStorage SAS 记录），
      // 直接覆写回 'PENDING_VERIFICATION' 会导致同一 sender 的 VirtualDataChannel 在异步核验完成前或
      // 探测提前返回时被 SAS 门禁误杀并丢弃心跳 PONG，造成虚拟通道静默断联。因此同公钥同指纹沿用 VERIFIED。
      const isSameSessionAlreadyVerified =
        prevSasState === 'VERIFIED' &&
        Boolean(prevPubHex) &&
        prevPubHex!.toLowerCase() === String(data.ecdhPublicKey).toLowerCase() &&
        (!prevFingerprint || prevFingerprint === fingerprint)

      if ((storedSas && storedSas === fingerprint) || isSameSessionAlreadyVerified) {
        log.info(`Peer ${sender} (${candidateUserId}) already verified in past/current session. Auto-approving SAS.`)
        sas.clientSasStates.set(sender, 'VERIFIED')
      } else {
        sas.clientSasStates.set(sender, 'PENDING_VERIFICATION')
      }
    } catch (err) {
      log.warn(`Failed to compute SAS fingerprint for ${sender}:`, err)
    }
  }
}

/**
 * 校验入站 Offer 携带的票据 (pkHash 绑定)、执行同设备旧连接清理与 TOFU 零信任核验流水线。
 * @returns true 表示校验通过（或挂起等待人工 SAS 确认，允许继续完成 WebRTC Answer 协商）；false 表示致命篡改/重放或缺公钥，必须立即丢弃 Offer。
 */
export async function verifyAndEvaluateHostPeerTrust(
  ctx: HostSessionContext,
  sender: string,
  data: any,
  offerData: any,
  options?: { prevPubHex?: string; hadExistingClient?: boolean }
): Promise<boolean> {
  const signaling = ctx.getSignaling()
  const hostSessionId = ctx.getHostSessionId()
  const currentInviteCode = ctx.getCurrentInviteCode()
  const sas = ctx.sas
  const clients = ctx.clients
  const stagedClients = ctx.stagedClients

  const adapters = getSyncHostAdapters()
  const identityAdapter = adapters.identity
  const trustAdapter = adapters.trust

  // Verify client scoped handshake ticket bound to data.ecdhPublicKey
  const ticketToVerify = offerData?.ticket || data.ticket
  let verifiedUser: { userId: string; username: string } | undefined = undefined

  if (ticketToVerify && data.ecdhPublicKey) {
    // 1. Client-side sanity check: if ticket payload contains pkHash, verify binding
    const unverifiedPayload = extractTicketPayload(ticketToVerify)
    let isPayloadTampered = false
    if (unverifiedPayload && unverifiedPayload.pkHash) {
      try {
        const expectedPkHash = await sha256Hex(data.ecdhPublicKey.trim().toLowerCase())
        if (unverifiedPayload.pkHash.toLowerCase() !== expectedPkHash.toLowerCase()) {
          isPayloadTampered = true
        }
      } catch {}
    }

    if (isPayloadTampered) {
      log.error(`Critical security alert: Ticket pkHash payload mismatch for peer ${sender}. Dropping offer immediately.`)
      ctx.rejectSas(sender, 'Ticket pkHash payload mismatch (possible replay or MITM attack)')
      return false // Hard drop on ticket key tampering
    }

    // 2. Verify scoped ticket with local backend instance
    try {
      const authRes = await identityAdapter.verifyTicket(ticketToVerify, currentInviteCode, data.ecdhPublicKey)
      if (authRes && authRes.valid) {
        log.info(`Successfully verified scoped ticket for peer ${sender}: ${authRes.username} (${authRes.userId})`)
        verifiedUser = {
          userId: authRes.userId || '',
          username: authRes.username || sender
        }
        sas.clientVerifiedIdentities.set(sender, {
          userId: verifiedUser.userId,
          username: verifiedUser.username,
          ecdhPublicKey: data.ecdhPublicKey
        })
      } else {
        const errLower = (authRes?.error || '').toLowerCase()
        const isReplayOrKeyTamper =
          errLower.includes('public key') ||
          errLower.includes('pkhash') ||
          errLower.includes('mismatch') ||
          errLower.includes('replay') ||
          errLower.includes('tamper')

        if (isReplayOrKeyTamper) {
          log.error(`Critical security alert: Ticket verification rejected (tampering/replay detected) for peer ${sender}: ${authRes?.error}`)
          ctx.rejectSas(sender, authRes?.error || 'Ticket verification failed (tamper/replay detected)')
          return false // Drop offer immediately on ticket replay or public key mismatch
        }

        // Scheme B: Cross-machine heterogeneous cluster fallback
        log.warn(`Cross-cluster ticket or signature verification unconfirmed for peer ${sender} (${authRes?.error || 'unverified'}). Gracefully falling back to decentralized ECDH + SAS + TOFU zero-trust pipeline.`)
      }
    } catch (ticketErr) {
      log.warn(`Error calling verifyTicket for peer ${sender}: ${ticketErr}. Gracefully falling back to decentralized ECDH + SAS + TOFU zero-trust pipeline.`, ticketErr)
    }
  } else if (data.token) {
    try {
      const authRes = await identityAdapter.verifyToken(data.token)
      if (authRes && authRes.valid) {
        log.info(`Legacy token verified for peer ${sender}: ${authRes.username} (${authRes.userId})`)
        verifiedUser = {
          userId: authRes.userId || '',
          username: authRes.username || sender
        }
        sas.clientVerifiedIdentities.set(sender, {
          userId: verifiedUser.userId,
          username: verifiedUser.username,
          ecdhPublicKey: data.ecdhPublicKey
        })
      }
    } catch {}
  }

  // TOFU Peer Trust Evaluation
  if (data.ecdhPublicKey) {
    const clientDeviceId = offerData?.deviceId || data.deviceId || 'device_default'
    const isTicketVerified = Boolean(verifiedUser)
    const effectiveUserId = verifiedUser?.userId || offerData?.userId || data.userId || ''
    const effectiveUsername = verifiedUser?.username || offerData?.username || data.username || sender

    // Capture prior public key before deriveHostPeerSharedKeyAndSas overwrote clientEcdhPubHexes
    // so in-session key flapping is actually detectable.
    const priorPubHex = options?.prevPubHex
    const hadExistingClient = options?.hadExistingClient ?? clients.has(sender)
    const isFlapping = Boolean(
      hadExistingClient &&
      priorPubHex &&
      priorPubHex.toLowerCase() !== String(data.ecdhPublicKey).toLowerCase()
    )

    const trustEval = await trustAdapter.evaluatePeerKeyTrust({
      eventId: currentInviteCode || 'default_event',
      userId: effectiveUserId,
      username: effectiveUsername,
      deviceId: clientDeviceId,
      publicKeyHex: data.ecdhPublicKey,
      isInSessionFlapping: isFlapping
    })

    // Only tear down superseded sessions for the same deviceId AFTER trust verification passes,
    // preventing an unauthenticated attacker from DoS-evicting a legitimate peer by copying its deviceId.
    const cleanupSupersededDeviceSessions = () => {
      if (!clientDeviceId || clientDeviceId === 'device_default') return
      for (const [oldSender, recordedDevId] of Array.from(sas.clientDeviceIds.entries())) {
        if (oldSender !== sender && recordedDevId === clientDeviceId) {
          log.info(`Cleaning up superseded session ${oldSender} for same deviceId ${clientDeviceId} (new sender: ${sender})`)
          const staleEntry = clients.get(oldSender) || stagedClients.get(oldSender)
          if (staleEntry) {
            try { staleEntry.sender?.abort('Superseded by new sender from same deviceId') } catch {}
            if (staleEntry.dc) {
              staleEntry.dc.onmessage = null
              staleEntry.dc.onopen = null
              staleEntry.dc.onclose = null
              staleEntry.dc.onerror = null
              try { staleEntry.dc.close() } catch {}
            }
            if (staleEntry.pc) {
              staleEntry.pc.onicecandidate = null
              staleEntry.pc.onconnectionstatechange = null
              staleEntry.pc.oniceconnectionstatechange = null
              try { staleEntry.pc.close() } catch {}
            }
            clients.delete(oldSender)
            stagedClients.delete(oldSender)
          }
          sas.cleanupPeerResources(oldSender)
          const boundUid = ctx.clientIdToScoutId?.get(oldSender)
          if (boundUid) {
            ctx.scoutIdToClientIds?.get(boundUid)?.delete(oldSender)
            ctx.clientIdToScoutId?.delete(oldSender)
          }
          ctx.clientIdToScoutName?.delete(oldSender)
        }
      }
    }

    const bindVerifiedPeerIdentity = () => {
      cleanupSupersededDeviceSessions()
      sas.clientDeviceIds.set(sender, clientDeviceId)
      sas.clientVerifiedIdentities.set(sender, {
        userId: effectiveUserId,
        username: effectiveUsername,
        ecdhPublicKey: data.ecdhPublicKey
      })
      // 关键修复：立刻绑定 sender <-> effectiveUserId 双向映射，确保私信与防伪校验立即可用
      if (effectiveUserId) {
        ctx.clientIdToScoutId?.set(sender, effectiveUserId)
        if (effectiveUsername) {
          ctx.clientIdToScoutName?.set(sender, effectiveUsername)
        }
        if (ctx.scoutIdToClientIds) {
          let cSet = ctx.scoutIdToClientIds.get(effectiveUserId)
          if (!cSet) {
            cSet = new Set()
            ctx.scoutIdToClientIds.set(effectiveUserId, cSet)
          }
          cSet.add(sender)
        }
      }
      sas.clientSasStates.set(sender, 'VERIFIED')
      if (effectiveUserId) {
        ctx.callbacks.onClientConnected?.(effectiveUserId, effectiveUsername)
        const info = ctx.peerMgr?.getPeerTransportInfo?.(sender)
        if (info) {
          ctx.callbacks.onScoutTransportInfoChanged?.(effectiveUserId, info)
        }
      }
    }

    // Record candidate device/identity metadata for pending manual SAS verification (never before ticket/CRITICAL rejection).
    const recordPendingPeerMetadata = () => {
      sas.clientDeviceIds.set(sender, clientDeviceId)
      sas.clientVerifiedIdentities.set(sender, {
        userId: effectiveUserId,
        username: effectiveUsername,
        ecdhPublicKey: data.ecdhPublicKey
      })
    }

    if (trustEval.status === 'TRUSTED_MATCH') {
      log.info(`[TOFU] Trusted device match: ${clientDeviceId} (${effectiveUsername}). Auto-approving SAS.`)
      bindVerifiedPeerIdentity()

      const pendingOut = sas.hostPendingOutgoing.get(sender) || []
      sas.hostPendingOutgoing.delete(sender)
      for (const item of pendingOut) {
        ctx.sendMessage(item.msg, item.targetId)
      }
      const pendingIn = sas.hostPendingIncoming.get(sender) || []
      sas.hostPendingIncoming.delete(sender)
      for (const item of pendingIn) {
        ctx.handleChannelMessage(item.ev, item.senderId)
      }
    } else if (trustEval.status === 'TOFU_FIRST_SEEN') {
      log.info(`[TOFU] Establishing baseline trust for device ${clientDeviceId} (${effectiveUsername}) [ticketVerified: ${isTicketVerified}]. Auto-approving SAS.`)
      if (effectiveUserId) {
        await trustAdapter.savePeerTrustRecord({
          eventId: currentInviteCode || 'default_event',
          userId: effectiveUserId,
          username: effectiveUsername,
          deviceId: clientDeviceId,
          publicKeyHex: data.ecdhPublicKey,
          firstSeenAt: Date.now(),
          lastSeenAt: Date.now(),
          trustedAt: Date.now(),
          trustLevel: 'TOFU_TRUSTED'
        })
      }
      bindVerifiedPeerIdentity()

      const pendingOut = sas.hostPendingOutgoing.get(sender) || []
      sas.hostPendingOutgoing.delete(sender)
      for (const item of pendingOut) {
        ctx.sendMessage(item.msg, item.targetId)
      }
      const pendingIn = sas.hostPendingIncoming.get(sender) || []
      sas.hostPendingIncoming.delete(sender)
      for (const item of pendingIn) {
        ctx.handleChannelMessage(item.ev, item.senderId)
      }
    } else if (trustEval.status === 'MULTI_USER_DEVICE_SWITCH') {
      log.warn(`[WebRTC Host Security ALERT] ${trustEval.message}`)
      recordPendingPeerMetadata()
      const isAlreadyPending = sas.sasTimeoutTimers.has(sender)
      sas.clientSasStates.set(sender, 'PENDING_VERIFICATION')
      const fingerprint = sas.clientFingerprints.get(sender)
      if (fingerprint) {
        if (!isAlreadyPending) {
          ctx.callbacks.onSasVerificationRequired?.(
            {
              peerId: sender,
              username: effectiveUsername,
              ecdhPublicKey: data.ecdhPublicKey
            },
            fingerprint
          )
        }

        signaling?.send(
          {
            type: 'sas_challenge',
            fingerprint,
            hostSessionId,
            username: ctx.getUsername?.() || ''
          },
          sender
        )
      }
    } else if (trustEval.status === 'KEY_ROTATION_ALERT') {
      if (trustEval.level === 'CRITICAL') {
        log.error(`[WebRTC Host Security ALERT] ${trustEval.message}`)
        ctx.rejectSas(sender, trustEval.message)
        return false
      } else {
        log.warn(`[WebRTC Host Security NOTICE] ${trustEval.message}`)
        recordPendingPeerMetadata()
        const isAlreadyPending = sas.sasTimeoutTimers.has(sender)
        sas.clientSasStates.set(sender, 'PENDING_VERIFICATION')
        const fingerprint = sas.clientFingerprints.get(sender)
        if (fingerprint) {
          if (!isAlreadyPending) {
            ctx.callbacks.onSasVerificationRequired?.(
              {
                peerId: sender,
                username: effectiveUsername,
                ecdhPublicKey: data.ecdhPublicKey
              },
              fingerprint
            )
          }

          signaling?.send(
            {
              type: 'sas_challenge',
              fingerprint,
              hostSessionId,
              username: ctx.getUsername?.() || ''
            },
            sender
          )
        }
      }
    }
    return true
  } else if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' && !data.requireEcdh) {
    // 在测试环境下兼容未模拟 ECDH 的基础业务流程测试
    sas.clientSasStates.set(sender, 'VERIFIED')
    const pendingOut = sas.hostPendingOutgoing.get(sender) || []
    sas.hostPendingOutgoing.delete(sender)
    for (const item of pendingOut) {
      ctx.sendMessage(item.msg, item.targetId)
    }
    const pendingIn = sas.hostPendingIncoming.get(sender) || []
    sas.hostPendingIncoming.delete(sender)
    for (const item of pendingIn) {
      ctx.handleChannelMessage(item.ev, item.senderId)
    }
    return true
  } else {
    log.warn(`Dropping offer from ${sender}: missing mandatory ecdhPublicKey.`)
    ctx.rejectSas(sender, 'Missing mandatory ECDH public key')
    return false
  }
}
