import type { ConnectionTransportInfo, SyncRoomMetadata, SyncWireMessage } from '../sync/protocol'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'
import { DataChannelSender } from '../transport/dataChannelSender'
import {
  importEcdhPublicKey,
  deriveSharedAesKey,
  encryptSignalingData,
  decryptSignalingData
} from '../utils/crypto'

import type { ClientEntry, WebRtcCallbacks } from './types'
import {
  buildIceConfiguration,
  optimizeCandidatePriority,
  synthesizeSymmetricNatPortCandidatesForPeer,
  sortCandidatesPreferIpv6,
  probeLocalInterfaceIpv6,
  warmUpDoHStunIpv6,
  waitForDoHStunIpv6Bounded,
  isGlobalIpv6Address,
  isBogusOrTunCandidate,
  cleanIpAddress
} from './connectivity'
import type { SignalingChannel } from './signaling'
import { toSessionDescription, toIceCandidate } from './sdpUtil'
import type { SasSecurityManager } from './sasManager'
import type { PeerConnectionManager } from './peerManager'
import { VirtualDataChannel, tryDecryptVirtualFrame } from './virtualDataChannel'
import {
  deriveHostPeerSharedKeyAndSas,
  verifyAndEvaluateHostPeerTrust
} from './hostTrustVerifier'
import { createLogger } from '../utils/logger'

const log = createLogger('WebRTC:Host')

/**
 * 尚未找到匹配会话 PeerConnection 的远端候选（payload 可能仍是加密体，注入前再解密）
 */
export interface PreOfferCandidate {
  sessionTag?: string
  payload: any
}

export interface HostSessionContext {
  clients: Map<string, ClientEntry>
  stagedClients: Map<string, ClientEntry>
  preOfferCandidates: Map<string, PreOfferCandidate[]>
  enqueueHostTask: (sender: string, task: () => Promise<void>) => Promise<void>
  updateHostStatus: () => void
  peerMgr: PeerConnectionManager
  sas: SasSecurityManager
  getSignaling: () => SignalingChannel | null
  getLocalEcdhKeyPair: () => CryptoKeyPair | null
  getLocalEcdhPubHex: () => string
  getLocalDeviceId: () => string
  getHostSessionId: () => string
  getCurrentInviteCode: () => string
  getCurrentEventMetadata: () => SyncRoomMetadata | null
  sendMessage: (msg: SyncWireMessage, targetId?: string) => Promise<void>
  handleChannelMessage: (ev: MessageEvent, senderId?: string) => Promise<void>
  rejectSas: (peerId?: string, reason?: string) => void
  confirmSas?: (peerId: string) => void
  getUsername?: () => string
  getUserId?: () => string
  getHostEpoch?: () => number
  callbacks: WebRtcCallbacks<any, any>
  clientIdToScoutId?: Map<string, string>
  clientIdToScoutName?: Map<string, string>
  scoutIdToClientIds?: Map<string, Set<string>>
  onPeerDisconnected?: (sender: string) => void
}

/** 每个 sender 最多缓存的“尚无匹配 PeerConnection”的候选数，防止异常对端撑爆内存 */
const MAX_PRE_OFFER_CANDIDATES = 64

export function createHostSignalingHandler(ctx: HostSessionContext) {
  // 仅用于 host_hello 诊断展示（真实 IPv6 直连依赖 ICE 的 STUN srflx / prflx 候选，不依赖此值）
  let cachedHostIpv6: string | null = null
  const seenOpenFrameIvs = new Set<string>()
  const MAX_SEEN_OPEN_IVS = 512

  probeLocalInterfaceIpv6()
    .then((ip) => {
      if (ip && isGlobalIpv6Address(ip)) cachedHostIpv6 = cleanIpAddress(ip)
    })
    .catch(() => {})
  void warmUpDoHStunIpv6().catch(() => {})

  const handler = (data: any) => {
    const sender = data.sender
    if (!sender) return

    const signaling = ctx.getSignaling()
    if (!signaling) return

    const hostSessionId = ctx.getHostSessionId()
    const localEcdhPubHex = ctx.getLocalEcdhPubHex()
    const localDeviceId = ctx.getLocalDeviceId()
    const currentInviteCode = ctx.getCurrentInviteCode()
    const sas = ctx.sas
    const clients = ctx.clients
    const stagedClients = ctx.stagedClients
    const preOfferCandidates = ctx.preOfferCandidates

    if (data.type === 'client_hello') {
      log.info(`Received client_hello from ${sender}, responding with host_hello`, {
        hostSessionId,
        deviceId: localDeviceId
      })
      const sendHostHello = (encryptedCustomTurnConfig?: any) => {
        signaling.send(
          {
            type: 'host_hello',
            hostSessionId,
            hostIpv6: cachedHostIpv6 || undefined,
            ecdhPublicKey: localEcdhPubHex,
            deviceId: localDeviceId,
            hostEpoch: ctx.getHostEpoch?.() || 1,
            username: ctx.getUsername?.() || '',
            userId: ctx.getUserId?.() || '',
            ...(encryptedCustomTurnConfig ? { encryptedCustomTurnConfig } : {})
          },
          sender
        )
      }
      const customTurn = ctx.getCurrentEventMetadata?.()?.customTurnConfig
      const localKeyPair = ctx.getLocalEcdhKeyPair()
      // 原因：自定义 TURN 凭证不能明文广播在公共 MQTT 房间，但若等 Answer 甚至 DataChannel 打开后才下发，
      // 对称 NAT 移动端的首轮 TURN 兜底会出现“先要连上才能拿到中继配置”的鸡生蛋死结；
      // 借 client_hello 已携带公钥的时机用 ECDH+AES-GCM 密文随单播 host_hello 提前投递。
      if (customTurn && data.ecdhPublicKey && localKeyPair) {
        void ctx.enqueueHostTask(sender, async () => {
          let encryptedTurn: any = undefined
          try {
            const clientPub = await importEcdhPublicKey(data.ecdhPublicKey)
            const sharedKey = await deriveSharedAesKey(localKeyPair.privateKey, clientPub)
            encryptedTurn = await encryptSignalingData(sharedKey, JSON.stringify(customTurn))
          } catch (err) {
            log.warn(`Failed to encrypt customTurnConfig in host_hello for ${sender}:`, err)
          }
          sendHostHello(encryptedTurn)
        })
      } else {
        sendHostHello()
      }
      return
    }

    if (data.type === 'sas_retry') {
      log.info(`Peer ${sender} requested SAS verification retry`)
      const fingerprint = sas.clientFingerprints.get(sender)
      if (fingerprint) {
        sas.clientSasStates.set(sender, 'PENDING_VERIFICATION')
        const username = sas.clientVerifiedIdentities.get(sender)?.username || 'Client'
        ctx.callbacks.onSasVerificationRequired?.(
          {
            peerId: sender,
            username,
            ecdhPublicKey: sas.clientEcdhPubHexes.get(sender) || ''
          },
          fingerprint
        )
        signaling.send(
          {
            type: 'sas_challenge',
            fingerprint,
            hostSessionId,
            username: ctx.getUsername?.() || ''
          },
          sender
        )
      }
      return
    }

    if (data.offer) {
      log.info(`Received WebRTC offer from ${sender}`, {
        clientSessionId: data.clientSessionId,
        hasTicket: Boolean(data.ticket || data.offer?.ticket),
        hasToken: Boolean(data.token),
        hasEcdhPub: Boolean(data.ecdhPublicKey),
        ecdhPublicKeyPrefix: data.ecdhPublicKey ? data.ecdhPublicKey.slice(0, 16) + '...' : undefined
      })

      ctx.enqueueHostTask(sender, async () => {
        if (!cachedHostIpv6) {
          try {
            const ip = await probeLocalInterfaceIpv6()
            if (ip && isGlobalIpv6Address(ip)) cachedHostIpv6 = cleanIpAddress(ip)
          } catch {}
        }
        await waitForDoHStunIpv6Bounded(0)

        const existing = clients.get(sender)
        let clientData: ClientEntry

        const setupDcHandler = (targetPc: RTCPeerConnection) => {
          targetPc.ondatachannel = (ev) => {
            const dc = ev.channel
            log.info(`Host DataChannel received from ${sender} (label: ${dc.label}, state: ${dc.readyState})`)
            const stagedMatch = stagedClients.get(sender)
            const targetHolder = stagedMatch?.pc === targetPc ? stagedMatch : clients.get(sender)
            const senderObj = new DataChannelSender(dc)
            dc.onmessage = (e) => ctx.handleChannelMessage(e, sender)

            const promoteNativeDc = () => {
              const staged = stagedClients.get(sender)
              const holder = staged?.pc === targetPc ? staged : clients.get(sender)
              if (holder) {
                const prevDc = holder.dc
                if (prevDc && prevDc !== dc && (prevDc as any)?.isVirtual) {
                  log.info(`Host hot-upgrading ${sender} from VirtualDataChannel to Native UDP DataChannel!`)
                  if (holder.drainingVirtualDc && holder.drainingVirtualDc !== prevDc) {
                    try { holder.drainingVirtualDc.close() } catch {}
                  }
                  prevDc.onclose = null
                  holder.drainingVirtualDc = prevDc
                  ;(prevDc as any).startDrain?.(5000, 1000, () => {
                    if (holder.drainingVirtualDc === prevDc) {
                      holder.drainingVirtualDc = null
                    }
                  })
                }
                ctx.peerMgr.unmarkVirtualChannelActive?.(holder.pc)
                ctx.peerMgr.unmarkVirtualChannelActive?.(targetPc)
                holder.dc = dc
                holder.sender = senderObj

                if (staged?.pc === targetPc) {
                  const prevActive = clients.get(sender)
                  stagedClients.delete(sender)
                  clients.set(sender, holder)
                  if (prevActive && prevActive.pc !== targetPc) {
                    log.info(`Host promoted non-destructive probe PC for ${sender}; closing superseded TURN PC.`)
                    if (prevActive.sender) {
                      try { prevActive.sender.abort('Superseded by direct probe upgrade') } catch {}
                    }
                    if (prevActive.dc && prevActive.dc !== dc) {
                      prevActive.dc.onmessage = null
                      prevActive.dc.onopen = null
                      prevActive.dc.onclose = null
                      prevActive.dc.onerror = null
                      try { prevActive.dc.close() } catch {}
                    }
                    prevActive.pc.onicecandidate = null
                    prevActive.pc.onconnectionstatechange = null
                    prevActive.pc.oniceconnectionstatechange = null
                    try { prevActive.pc.ondatachannel = () => {} } catch {}
                    try { prevActive.pc.close() } catch {}
                  }
                }
              }
            }

            // 若当前尚未挂载活跃的 VirtualDataChannel，可立即绑定；否则等到原生 dc.onopen 真正打开时再无缝热切换！
            if (targetHolder && (!targetHolder.dc || !(targetHolder.dc as any)?.isVirtual || targetHolder.dc.readyState !== 'open')) {
              targetHolder.dc = dc
              targetHolder.sender = senderObj
            }

            dc.onopen = () => {
              log.info(`Host DataChannel state is now OPEN with ${sender}`)
              const hadOpenVirtual = Boolean(
                targetHolder && (targetHolder.dc as any)?.isVirtual && targetHolder.dc?.readyState === 'open'
              )
              promoteNativeDc()
              void ctx.peerMgr.updateTransportInfo(targetPc, sender)
              ctx.updateHostStatus()
              if (!hadOpenVirtual) {
                const currentEventMetadata = ctx.getCurrentEventMetadata()
                if (currentEventMetadata) {
                  ctx.sendMessage(
                    {
                      type: 'EVENT_METADATA',
                      event: currentEventMetadata,
                      authCode: currentInviteCode || undefined,
                      hostSessionId: hostSessionId || undefined
                    },
                    sender
                  )
                }
              }
              // Fail closed: never fire onPeerDataChannelOpen if SAS state is absent or unverified.
              if (sas.clientSasStates.get(sender) === 'VERIFIED') {
                ctx.callbacks.onPeerDataChannelOpen?.(sender)
              }
            }
            dc.onclose = () => {
              const holder = stagedClients.get(sender) || clients.get(sender)
              if (holder && holder.dc && holder.dc !== dc && holder.dc.readyState === 'open') {
                return
              }
              log.warn(`Host DataChannel closed with ${sender}`)
              ctx.updateHostStatus()
              ctx.callbacks.onPeerDataChannelClose?.(sender)
            }
          }
        }

        const isIceRestart = Boolean(
          (data.iceRestart || data.offer?.iceRestart) &&
          existing &&
          existing.pc &&
          !['closed', 'failed'].includes(existing.pc.connectionState) &&
          data.clientSessionId &&
          existing.sessionId === data.clientSessionId
        )

        const makeOnDisconnect = (targetPc: RTCPeerConnection) => () => {
          const curActive = clients.get(sender)
          if (curActive && curActive.pc === targetPc && (curActive.dc as any)?.isVirtual && curActive.dc?.readyState === 'open') {
            log.info(`Host native PC for ${sender} closed, but VirtualDataChannel is active; preserving client session.`)
            return
          }
          log.warn(`Host peer connection for ${sender} stalled or closed. Cleaning up peer resources...`)
          if (curActive && curActive.pc === targetPc) {
            if (curActive.sender) {
              try { curActive.sender.abort('Host peer connection disconnected') } catch {}
              curActive.sender = undefined
            }
            if (curActive.drainingVirtualDc) {
              try { curActive.drainingVirtualDc.close() } catch {}
              curActive.drainingVirtualDc = undefined
            }
            if (curActive.dc) {
              curActive.dc.onmessage = null
              curActive.dc.onopen = null
              curActive.dc.onclose = null
              curActive.dc.onerror = null
              try { curActive.dc.close() } catch {}
            }
            curActive.pc.onicecandidate = null
            curActive.pc.onconnectionstatechange = null
            curActive.pc.oniceconnectionstatechange = null
            try { curActive.pc.ondatachannel = () => {} } catch {}
            try { curActive.pc.close() } catch {}
            clients.delete(sender)
            ctx.peerMgr.clearPeerTransportInfo?.(sender)
            ctx.onPeerDisconnected?.(sender)
          }
          const curStaged = stagedClients.get(sender)
          if (curStaged && curStaged.pc === targetPc) {
            if (curStaged.sender) {
              try { curStaged.sender.abort('Host staged connection disconnected') } catch {}
              curStaged.sender = undefined
            }
            if (curStaged.drainingVirtualDc) {
              try { curStaged.drainingVirtualDc.close() } catch {}
              curStaged.drainingVirtualDc = undefined
            }
            if (curStaged.dc) {
              curStaged.dc.onmessage = null
              curStaged.dc.onopen = null
              curStaged.dc.onclose = null
              curStaged.dc.onerror = null
              try { curStaged.dc.close() } catch {}
            }
            curStaged.pc.onicecandidate = null
            curStaged.pc.onconnectionstatechange = null
            curStaged.pc.oniceconnectionstatechange = null
            try { curStaged.pc.ondatachannel = () => {} } catch {}
            try { curStaged.pc.close() } catch {}
            stagedClients.delete(sender)
          }
          ctx.updateHostStatus()
        }

        const isSilentUpgradeProbe = Boolean(
          (data.silentUpgradeProbe || data.offer?.silentUpgradeProbe) &&
          existing &&
          existing.dc &&
          existing.dc.readyState === 'open' &&
          !(existing.dc as any)?.isVirtual
        )

        const cleanupStagedProbeEntry = () => {
          const existingStaged = stagedClients.get(sender)
          if (!existingStaged) return
          if (existingStaged.drainingVirtualDc) {
            try { existingStaged.drainingVirtualDc.close() } catch {}
            existingStaged.drainingVirtualDc = undefined
          }
          if (existingStaged.sender) {
            try { existingStaged.sender.abort('Superseded staged probe') } catch {}
            existingStaged.sender = undefined
          }
          if (existingStaged.dc) {
            existingStaged.dc.onmessage = null
            existingStaged.dc.onopen = null
            existingStaged.dc.onclose = null
            existingStaged.dc.onerror = null
            try { existingStaged.dc.close() } catch {}
          }
          if (existingStaged.pc) {
            existingStaged.pc.onicecandidate = null
            existingStaged.pc.onconnectionstatechange = null
            existingStaged.pc.oniceconnectionstatechange = null
            try { existingStaged.pc.ondatachannel = () => {} } catch {}
            try { existingStaged.pc.close() } catch {}
          }
          stagedClients.delete(sender)
        }

        // Snapshot prior SAS & peer state BEFORE deriving new keys so decrypt failures roll back cleanly
        // and trust verification can accurately detect in-session ECDH key flapping (R7/R8/R9).
        const hadExistingClient = clients.has(sender)
        const prevPubHex = sas.clientEcdhPubHexes.get(sender)
        const prevSasState = sas.clientSasStates.get(sender)
        const prevFingerprint = sas.clientFingerprints.get(sender)
        const prevSharedKey = sas.clientSharedKeys.get(sender)
        const prevDeviceId = sas.clientDeviceIds.get(sender)
        const prevVerifiedIdentity = sas.clientVerifiedIdentities.get(sender)
        const restoreSasSnapshot = () => {
          if (prevPubHex !== undefined) sas.clientEcdhPubHexes.set(sender, prevPubHex)
          else sas.clientEcdhPubHexes.delete(sender)
          if (prevSasState !== undefined) sas.clientSasStates.set(sender, prevSasState)
          else sas.clientSasStates.delete(sender)
          if (prevFingerprint !== undefined) sas.clientFingerprints.set(sender, prevFingerprint)
          else sas.clientFingerprints.delete(sender)
          if (prevSharedKey !== undefined) sas.clientSharedKeys.set(sender, prevSharedKey)
          else sas.clientSharedKeys.delete(sender)
          if (prevDeviceId !== undefined) sas.clientDeviceIds.set(sender, prevDeviceId)
          else sas.clientDeviceIds.delete(sender)
          if (prevVerifiedIdentity !== undefined) sas.clientVerifiedIdentities.set(sender, prevVerifiedIdentity)
          else sas.clientVerifiedIdentities.delete(sender)
        }

        // Derive shared AES key from client's public key & compute SAS fingerprint BEFORE creating PC / mutating clients.
        await deriveHostPeerSharedKeyAndSas(ctx, sender, data)

        // Decrypt offer if encrypted
        let offerData = data.offer
        if (data.offer && data.offer.ciphertext) {
          if (!sas.clientSharedKeys.has(sender)) {
            console.warn('[WebRTC Host] Encrypted offer arrived without derived shared AES key; dropping.')
            restoreSasSnapshot()
            if (isSilentUpgradeProbe) cleanupStagedProbeEntry()
            return
          }
          try {
            const decryptedStr = await decryptSignalingData(sas.clientSharedKeys.get(sender)!, data.offer)
            offerData = JSON.parse(decryptedStr)
          } catch (err) {
            console.warn('[WebRTC Host] Failed to decrypt offer SDP:', err)
            restoreSasSnapshot()
            if (isSilentUpgradeProbe) cleanupStagedProbeEntry()
            return
          }
        }

        // Verify ticket & evaluate TOFU peer trust BEFORE allocating RTCPeerConnection or inserting into clients.
        const trustPassed = await verifyAndEvaluateHostPeerTrust(ctx, sender, data, offerData, {
          prevPubHex,
          hadExistingClient
        })
        if (!trustPassed) {
          if (isSilentUpgradeProbe) {
            cleanupStagedProbeEntry()
          }
          return
        }

        if (isIceRestart && existing) {
          log.info(`Performing in-place ICE restart renegotiation for existing peer ${sender}`)
          const allowTurnOnRestart = Boolean(data.allowTurn || data.offer?.allowTurn || data.forceRelay)
          const primaryTurnOnlyOnRestart = Boolean(data.primaryTurnOnly || data.offer?.primaryTurnOnly)
          ctx.peerMgr.holdLocalCandidates(existing.pc)
          try {
            if (typeof existing.pc.setConfiguration === 'function') {
              existing.pc.setConfiguration(
                buildIceConfiguration(allowTurnOnRestart, false, { primaryTurnOnly: primaryTurnOnlyOnRestart })
              )
            }
          } catch {}
          clientData = existing
        } else if (isSilentUpgradeProbe) {
          log.info(`Staging non-destructive direct probe PC for ${sender} while keeping active connection alive`)
          cleanupStagedProbeEntry()
          let pcRef: RTCPeerConnection
          const onDisconnect = () => {
            if (pcRef) makeOnDisconnect(pcRef)()
          }
          const pc = ctx.peerMgr.createPeerConnection(sender, onDisconnect, false, undefined, {
            sessionTag: data.clientSessionId,
            holdLocalCandidates: true,
            allowTurn: false
          })
          pcRef = pc
          setupDcHandler(pc)
          clientData = {
            pc,
            dc: undefined,
            sender: undefined,
            sessionId: data.clientSessionId,
            pendingCandidates: []
          }
          stagedClients.set(sender, clientData)
        } else {
          // 若当前存在活跃的 VirtualDataChannel，在新的原生 DataChannel 真正 open 之前保留虚拟通道，支持无缝后台热升级
          const preservedVirtualDc =
            existing && (existing.dc as any)?.isVirtual && existing.dc?.readyState === 'open'
              ? existing.dc
              : undefined
          const preservedVirtualSender = preservedVirtualDc ? existing?.sender : undefined

          if (existing) {
            log.info(`Tearing down previous connection for peer ${sender} before creating new PeerConnection`)
            if (existing.drainingVirtualDc) {
              try { existing.drainingVirtualDc.close() } catch {}
              existing.drainingVirtualDc = undefined
            }
            if (!preservedVirtualDc) {
              if (existing.sender) {
                try { existing.sender.abort('Connection torn down by new session offer') } catch {}
                existing.sender = undefined
              }
              if (existing.dc) {
                existing.dc.onmessage = null
                existing.dc.onopen = null
                existing.dc.onclose = null
                existing.dc.onerror = null
                try { existing.dc.close() } catch {}
              }
            } else if (data.clientSessionId) {
              ;(preservedVirtualDc as any).sessionId = data.clientSessionId
            }
            if (existing.pc) {
              existing.pc.onicecandidate = null
              existing.pc.onconnectionstatechange = null
              existing.pc.oniceconnectionstatechange = null
              try { existing.pc.ondatachannel = () => {} } catch {}
              try { existing.pc.close() } catch {}
            }
            clients.delete(sender)
          }
          cleanupStagedProbeEntry()
          let pcRef: RTCPeerConnection
          const onDisconnect = () => {
            if (pcRef) makeOnDisconnect(pcRef)()
          }
          const allowTurn = Boolean(data.allowTurn || data.offer?.allowTurn || data.forceRelay)
          const primaryTurnOnly = Boolean(data.primaryTurnOnly || data.offer?.primaryTurnOnly)
          const pc = ctx.peerMgr.createPeerConnection(sender, onDisconnect, false, undefined, {
            sessionTag: data.clientSessionId,
            holdLocalCandidates: true,
            allowTurn,
            primaryTurnOnly
          })
          pcRef = pc
          if (preservedVirtualDc) {
            ctx.peerMgr.markVirtualChannelActive(pc)
          }
          setupDcHandler(pc)
          clientData = {
            pc,
            dc: preservedVirtualDc,
            sender: preservedVirtualSender,
            sessionId: data.clientSessionId,
            pendingCandidates: []
          }
          clients.set(sender, clientData)
        }

        const pc = clientData.pc
        const cached = preOfferCandidates.get(sender) || []
        preOfferCandidates.delete(sender)
        for (const entry of cached) {
          if (!entry.sessionTag || !data.clientSessionId || entry.sessionTag === data.clientSessionId) {
            clientData.pendingCandidates.push(entry.payload)
          }
        }

        await pc.setRemoteDescription(toSessionDescription(offerData))
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)

        // 等待最多 180ms（测试环境跳过）让 Chromium 采集完本地公网 IPv6 (2000::/3) host 候选与 STUN srflx 候选（一旦集齐立即在 8ms 轮询中提前结束），
        // 直接内嵌进 answer.sdp 随单条信令发回从机，确保双端代理环境下高延迟反射的 srflx 候选也能直接随首包下发
        const isTestEnv =
          (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || process.env?.VITEST === 'true')) ||
          Boolean((globalThis as any).__vitest_worker__)
        if (!isTestEnv && pc.iceGatheringState !== 'complete') {
          await new Promise<void>((resolve) => {
            let done = false
            const finish = () => {
              if (done) return
              done = true
              clearInterval(pollTimer)
              clearTimeout(maxTimer)
              resolve()
            }
            const pollTimer = setInterval(() => {
              const curSdp = pc.localDescription?.sdp || ''
              const hasV6Host = /a=candidate:[^\r\n]*\s[23][0-9a-f]{0,3}:[^\r\n]*\styp\s+host/i.test(curSdp)
              const hasSrflx = /a=candidate:[^\r\n]*\styp\s+srflx/i.test(curSdp)
              if (pc.iceGatheringState === 'complete' || (hasV6Host && hasSrflx)) {
                finish()
              }
            }, 8)
            const maxTimer = setTimeout(finish, 180)
          })
        }

        const finalizedAnswerSdp = await ctx.peerMgr.finalizeLocalSdp(
          pc,
          pc?.localDescription?.sdp || answer.sdp || ''
        )
        const optimizedAnswer = {
          type: answer.type,
          sdp: finalizedAnswerSdp,
          customTurnConfig: ctx.getCurrentEventMetadata()?.customTurnConfig ?? null
        }

        const isAnswerEncrypted = sas.clientSharedKeys.has(sender)
        let answerPayload: any = isAnswerEncrypted
          ? optimizedAnswer
          // Never send customTurnConfig credentials in plaintext when no shared AES key is established.
          : { type: answer.type, sdp: finalizedAnswerSdp }
        if (isAnswerEncrypted) {
          try {
            answerPayload = await encryptSignalingData(
              sas.clientSharedKeys.get(sender)!,
              JSON.stringify(optimizedAnswer)
            )
          } catch (err) {
            log.warn(`Failed to encrypt answer for ${sender}, sending plaintext fallback without TURN credentials:`, err)
            answerPayload = { type: answer.type, sdp: finalizedAnswerSdp }
          }
        }

        log.info(`Sending WebRTC answer to ${sender}`, {
          encrypted: isAnswerEncrypted,
          hasSessionDescription: Boolean(answer.sdp),
          clientSessionId: data.clientSessionId
        })

        signaling.send(
          {
            answer: answerPayload,
            // 回显 clientSessionId：Client 据此丢弃针对旧 Offer 的过期 Answer
            clientSessionId: data.clientSessionId,
            hostSessionId,
            hostIpv6: cachedHostIpv6 || undefined,
            ecdhPublicKey: localEcdhPubHex,
            deviceId: localDeviceId,
            username: ctx.getUsername?.() || '',
            userId: ctx.getUserId?.() || ''
          },
          sender
        )

        // Answer 已发出：现在放行暂存的本地 Trickle 候选，严格保证 Answer -> Candidate 顺序
        ctx.peerMgr.releaseLocalCandidates(pc)

        // 若 Offer SDP 内已内嵌了从机的 srflx 候选，合成紧邻端口预测候选以穿透手机 VPN 四元组 NAT / CGNAT
        if (offerData?.sdp && typeof offerData.sdp === 'string') {
          for (const line of offerData.sdp.split(/\r?\n/)) {
            if (line.startsWith('a=candidate:') && /\btyp\s+srflx\b/i.test(line)) {
              const predictedList = synthesizeSymmetricNatPortCandidatesForPeer(pc, line.slice(2))
              for (const predCandStr of predictedList) {
                try {
                  await pc.addIceCandidate(
                    toIceCandidate({ candidate: predCandStr, sdpMid: '0', sdpMLineIndex: 0 })
                  )
                } catch {}
              }
            }
          }
        }

        const sortedPending = sortCandidatesPreferIpv6(clientData.pendingCandidates)
        clientData.pendingCandidates = []
        for (const c of sortedPending) {
          try {
            let candidateObj: any = c
            if (candidateObj && candidateObj.ciphertext && sas.clientSharedKeys.has(sender)) {
              try {
                const decStr = await decryptSignalingData(sas.clientSharedKeys.get(sender)!, candidateObj)
                candidateObj = JSON.parse(decStr)
              } catch (err) {
                console.warn('[WebRTC Host] Error decrypting pending candidate:', err)
                continue
              }
            }
            if (candidateObj && candidateObj.candidate) {
              if (isBogusOrTunCandidate(candidateObj.candidate, true)) {
                continue
              }
              candidateObj.candidate = optimizeCandidatePriority(candidateObj.candidate, {
                preserveRemoteSrflxTier: true
              })
              log.info(`Remote ICE Candidate (pending) added from ${sender}: ${String(candidateObj.candidate).trim()}`)
            }
            await pc.addIceCandidate(toIceCandidate(candidateObj))
            if (candidateObj?.candidate) {
              const predictedList = synthesizeSymmetricNatPortCandidatesForPeer(pc, candidateObj.candidate)
              for (const predCandStr of predictedList) {
                try {
                  await pc.addIceCandidate(
                    toIceCandidate({
                      ...candidateObj,
                      candidate: predCandStr
                    })
                  )
                } catch {}
              }
            }
          } catch (err) {
            console.warn('[WebRTC Host] Error adding pending ICE candidate:', err)
          }
        }
      })
    } else if (data.encrypted) {
      ctx.enqueueHostTask(sender, async () => {
        const targetHolder = clients.get(sender)
        if (!targetHolder) return
        // Fail closed: unverified or rejected peers cannot open a VirtualDataChannel or inject frames.
        const peerSasState = sas.clientSasStates.get(sender) ?? 'PENDING_VERIFICATION'
        if (peerSasState !== 'VERIFIED') {
          log.warn(`[Security] Dropped encrypted virtual frame from unverified peer ${sender} (state=${peerSasState})`)
          return
        }
        const sharedKey = sas.clientSharedKeys.get(sender)
        const frame = await tryDecryptVirtualFrame(sharedKey, data.encrypted)
        if (!frame) return
        // Reject reflected Host-to-Client frames echoed back to Host.
        if (frame.dir === 'h2c') {
          log.warn(`[Security] Dropped reflected h2c virtual frame from ${sender}`)
          return
        }
        if (frame.vdc === 'open') {
          const openKey = `${sender}:${frame.sessionId}:${frame.iv}`
          if (seenOpenFrameIvs.has(openKey)) return
          if (seenOpenFrameIvs.size >= MAX_SEEN_OPEN_IVS) {
            const oldest = seenOpenFrameIvs.values().next().value
            if (oldest) seenOpenFrameIvs.delete(oldest)
          }
          seenOpenFrameIvs.add(openKey)
        }

        const hasOpenNativeDc = Boolean(
          targetHolder.dc &&
          targetHolder.dc.readyState === 'open' &&
          !(targetHolder.dc as any)?.isVirtual
        )

        if (!hasOpenNativeDc) {
          // 标记该客户端的后台原生 PC 已由虚拟通道兜底，防止 15s ICE 超时误杀会话与密钥
          ctx.peerMgr.markVirtualChannelActive(targetHolder.pc)

          // 若该客户端尚未打开虚拟通道，为其挂载 VirtualDataChannel
          if (!targetHolder.dc || targetHolder.dc.readyState !== 'open') {
            const vdc = new VirtualDataChannel({
              label: getSyncNamespaceConfig().virtualDataChannelLabel,
              sessionId: frame.sessionId,
              direction: 'h2c',
              getSignaling: ctx.getSignaling,
              getSharedAesKey: () => sas.clientSharedKeys.get(sender) || null,
              getTargetPeerId: () => sender
            })
            const senderObj = new DataChannelSender(vdc as unknown as RTCDataChannel)
            targetHolder.dc = vdc as unknown as RTCDataChannel
            targetHolder.sender = senderObj
            vdc.onmessage = (e) => ctx.handleChannelMessage(e, sender)
            vdc.onopen = () => {
              log.info(`Host VirtualDataChannel state is now OPEN with ${sender}`)
              const vdcTransportInfo: ConnectionTransportInfo = {
                type: 'relay',
                label: 'ECDH Tunnel (TLS)',
                isVirtualTunnel: true,
                localAddress: 'virtual-e2ee',
                remoteAddress: 'wss-broker:8084',
                localCandidateType: 'virtual',
                remoteCandidateType: 'virtual',
                protocol: 'wss/tls',
                rttMs: null,
                securityFingerprint: sas.clientFingerprints.get(sender) || undefined
              }
              ctx.peerMgr.setPeerTransportInfo?.(sender, vdcTransportInfo)
              ctx.updateHostStatus()
              const currentEventMetadata = ctx.getCurrentEventMetadata()
              if (currentEventMetadata) {
                ctx.sendMessage(
                  {
                    type: 'EVENT_METADATA',
                    event: currentEventMetadata,
                    authCode: currentInviteCode || undefined,
                    hostSessionId: hostSessionId || undefined
                  },
                  sender
                )
              }
              if (sas.clientSasStates.get(sender) === 'VERIFIED') {
                ctx.callbacks.onPeerDataChannelOpen?.(sender)
              }
            }
            vdc.onclose = () => {
              const holder = stagedClients.get(sender) || clients.get(sender)
              if (holder && holder.dc && holder.dc !== (vdc as unknown as RTCDataChannel) && holder.dc.readyState === 'open') {
                return
              }
              log.warn(`Host VirtualDataChannel closed with ${sender}`)
              ctx.updateHostStatus()
              ctx.callbacks.onPeerDataChannelClose?.(sender)
            }
            vdc.open()
          }
        } else if (frame.vdc === 'open') {
          return
        }

        const recipientDc = (targetHolder.dc as any)?.isVirtual
          ? targetHolder.dc
          : targetHolder.drainingVirtualDc
        if (frame.vdc === 'data' && typeof frame.payload === 'string' && (recipientDc as any)?.receiveDecryptedPayload) {
          if (typeof (recipientDc as any).validateIncomingFrame === 'function' && !(recipientDc as any).validateIncomingFrame(frame)) {
            log.warn(`[Security] Dropped replayed or invalid virtual frame from ${sender}`)
            return
          }
          ;(recipientDc as any).receiveDecryptedPayload(frame.payload)
        }
      })
    } else if (data.candidate) {
      ctx.enqueueHostTask(sender, async () => {
        const candidateSessionTag: string | undefined = data.clientSessionId || undefined
        let candidateData = data.candidate
        if (data.candidate && data.candidate.ciphertext && sas.clientSharedKeys.has(sender)) {
          try {
            const decStr = await decryptSignalingData(sas.clientSharedKeys.get(sender)!, data.candidate)
            candidateData = JSON.parse(decStr)
          } catch (err) {
            console.warn('[WebRTC Host] Error decrypting candidate:', err)
            return
          }
        }
        if (candidateData && candidateData.candidate) {
          // 传入 allowClientTunSrflx = true 允许 Client（手机端）通过 VPN 隧道反射的二阶 srflx 候选到达，并保留发送端分流代理降权 (typePref=80) 与国内直连提权 (typePref=95)
          if (isBogusOrTunCandidate(candidateData.candidate, true)) {
            log.info(`Dropped remote bogus/TUN poison candidate from ${sender}:`, candidateData.candidate)
            return
          }
          candidateData.candidate = optimizeCandidatePriority(candidateData.candidate, {
            preserveRemoteSrflxTier: true
          })
        }

        const staged = stagedClients.get(sender)
        const active = clients.get(sender)
        const targetHolder = candidateSessionTag
          ? (staged?.sessionId === candidateSessionTag
              ? staged
              : active?.sessionId === candidateSessionTag
                ? active
                : (staged || active))
          : (staged || active)
        const isSessionMismatch = Boolean(
          targetHolder &&
          candidateSessionTag &&
          targetHolder.sessionId &&
          targetHolder.sessionId !== candidateSessionTag
        )
        if (!targetHolder || isSessionMismatch) {
          // 尚无对应会话的 PeerConnection（Offer 未到 / 旧会话 PC 仍在）：按会话标签暂存，Offer 到达时只注入匹配会话的候选
          const cachedList = preOfferCandidates.get(sender) || []
          cachedList.push({ sessionTag: candidateSessionTag, payload: candidateData })
          if (cachedList.length > MAX_PRE_OFFER_CANDIDATES) {
            cachedList.splice(0, cachedList.length - MAX_PRE_OFFER_CANDIDATES)
          }
          preOfferCandidates.set(sender, cachedList)
          return
        }
        if (targetHolder.pc) {
          try {
            if (candidateData?.candidate) {
              log.info(`Remote ICE Candidate added from ${sender}: ${String(candidateData.candidate).trim()}`)
            }
            await targetHolder.pc.addIceCandidate(toIceCandidate(candidateData))
            if (candidateData?.candidate) {
              const predictedList = synthesizeSymmetricNatPortCandidatesForPeer(
                targetHolder.pc,
                candidateData.candidate
              )
              for (const predCandStr of predictedList) {
                try {
                  await targetHolder.pc.addIceCandidate(
                    toIceCandidate({
                      ...candidateData,
                      candidate: predCandStr
                    })
                  )
                } catch {}
              }
            }
          } catch {
            targetHolder.pendingCandidates.push(candidateData)
          }
        }
      })
    } else if (data.type === 'sas_verified') {
      // Security: remote sas_verified MUST NOT auto-approve local PENDING_VERIFICATION state,
      // otherwise an untrusted MITM peer can unilaterally self-approve and persist MANUAL_VERIFIED.
      log.info(`Peer ${sender} reported remote SAS confirmation; awaiting local confirmation.`)
    } else if (data.type === 'sas_rejected') {
      if (!clients.has(sender) && !stagedClients.has(sender) && !sas.clientSasStates.has(sender)) {
        return
      }
      log.warn(`Peer ${sender} rejected SAS verification. Reason: ${data.reason || 'Rejected by peer'}`)
      ctx.rejectSas(sender, data.reason || 'Rejected by peer')
    }
  }

  handler.getHostIpv6 = () => cachedHostIpv6
  return handler
}
