import { SignalingChannel, type EpochBeaconPayload } from './signaling'
import { hasSubtleCrypto } from '../utils/crypto'
import {
  extractRoomExtraMetadata,
  getEpochWitnessRecord,
  saveEpochWitnessRecord,
  isPlaceholderEventId,
  isPlaceholderHostUserId
} from './epochStore'
import { createLogger } from '../utils/logger'

const log = createLogger('WebRTC:Discovery')

export interface RoomDiscoveryParams {
  inviteCode: string
  localDeviceId?: string
  userId?: string
  username?: string
  preferredBroker?: string
  timeoutMs?: number
  /** Optional 16-hex-char Host ECDSA public key fingerprint from QR code (`&hp=`). */
  expectedHostKeyFingerprint?: string
}

export interface RoomDiscoveryResult {
  found: boolean
  hasLiveHost: boolean
  /** True when the signaling broker/WS connected successfully (distinguishes "not found online" from "offline"). */
  signalingReachable: boolean
  /** True when only a retained beacon/witness was found without any live host reply. */
  beaconOnly: boolean
  /** True when at least one accepted host frame/beacon passed ECDSA P-256 signature verification. */
  hostSignatureVerified: boolean
  hostKeyFingerprint?: string
  /** Null when no pin was supplied; true when observed Host key matched pin; false when mismatched. */
  hostKeyMatchesPin: boolean | null
  authoritativeEventId: string
  eventName: string
  hostUserId: string
  extra?: Record<string, unknown>
  highestSeenEpoch: number
  activeHostSessionId?: string
  activeHostDeviceId?: string
  witnessMaxHlcPts: number[]
}

/**
 * Queries MQTT retained epoch beacon & live peers (`host_discovery` -> `epoch_witness`)
 * to recover authoritative event UUID & highest known host epoch before creating any local stub.
 */
export async function discoverRoomWitness(params: RoomDiscoveryParams): Promise<RoomDiscoveryResult> {
  const cleanCode = (params.inviteCode || '').trim().toUpperCase()
  const expectedPin = (params.expectedHostKeyFingerprint || '').trim().toLowerCase()
  const existingRaw = getEpochWitnessRecord(cleanCode)
  const existing =
    existingRaw &&
    (!expectedPin ||
      !existingRaw.hostKeyFingerprint ||
      existingRaw.hostKeyFingerprint.toLowerCase() === expectedPin)
      ? existingRaw
      : null
  const timeoutMs = params.timeoutMs ?? (globalThis as any).__TEST_DISCOVERY_MS__ ?? 1500

  let authoritativeEventId = existing?.authoritativeEventId || ''
  let eventName = existing?.eventName || ''
  let hostUserId = existing?.hostUserId || ''
  let extra = existing?.extra ? { ...existing.extra } : undefined
  let highestSeenEpoch = existing?.highestSeenEpoch ?? 0
  let activeHostSessionId = existing?.activeHostSessionId
  let activeHostDeviceId = existing?.activeHostDeviceId
  let hasLiveHost = false
  let signalingReachable = false
  let hostSignatureVerified = false
  let observedHostKeyFingerprint = existing?.hostKeyFingerprint || ''
  let sawPinMatch = false
  let sawPinMismatch = false
  // Deduplicate witness HLC timestamps by sender/deviceId to block Sybil witness duplication.
  const witnessMaxHlcPts = new Map<string, number>()

  if (!cleanCode) {
    return {
      found: false,
      hasLiveHost: false,
      signalingReachable: false,
      beaconOnly: false,
      hostSignatureVerified: false,
      hostKeyMatchesPin: expectedPin ? false : null,
      authoritativeEventId: '',
      eventName: '',
      hostUserId: '',
      highestSeenEpoch: 0,
      witnessMaxHlcPts: []
    }
  }

  const channel = new SignalingChannel(cleanCode, params.preferredBroker)
  await channel.initTopic()

  let finishDiscovery!: () => void
  let discoveryTimer: ReturnType<typeof setTimeout> | null = null

  const attachAuthorityFlags = (target: Record<string, unknown>, source: unknown): Record<string, unknown> => {
    // Why: Preserve both `_hostSignatureVerified` (HTTPS/WebCrypto) and `_hostAuthorityFieldsPresent`
    // (plain-HTTP LAN fallback where SubtleCrypto is absent) so pinned discovery enforces full-field
    // authority checks consistently across wrapper objects.
    Object.defineProperty(target, '_hostSignatureVerified', {
      value: Boolean((source as any)?._hostSignatureVerified),
      enumerable: false
    })
    Object.defineProperty(target, '_hostAuthorityFieldsPresent', {
      value: Boolean((source as any)?._hostAuthorityFieldsPresent),
      enumerable: false
    })
    return target
  }

  const persistDiscoveredWitness = () => {
    if (authoritativeEventId && !isPlaceholderEventId(authoritativeEventId)) {
      saveEpochWitnessRecord({
        inviteCode: cleanCode,
        authoritativeEventId,
        eventName,
        hostUserId,
        ...(observedHostKeyFingerprint ? { hostKeyFingerprint: observedHostKeyFingerprint } : {}),
        ...(extra ? { extra } : {}),
        highestSeenEpoch,
        activeHostSessionId,
        activeHostDeviceId
      })
    }
  }

  const absorbWitness = (data: {
    authoritativeEventId?: string
    eventName?: string
    hostUserId?: string
    hostKeyFingerprint?: string
    extra?: Record<string, unknown>
    highestEpoch?: number
    hostEpoch?: number
    activeHostSessionId?: string
    activeHostDeviceId?: string
    hostSessionId?: string
    deviceId?: string
    sender?: string
    maxKnownHlcPt?: number
    [key: string]: unknown
  }, isLiveFrame = false): boolean => {
    const incomingFp =
      typeof data.hostKeyFingerprint === 'string' ? data.hostKeyFingerprint.trim().toLowerCase() : ''
    const isSigVerified = Boolean((data as any)?._hostSignatureVerified)
    const isAuthenticatedHostPin = hasSubtleCrypto()
      ? isSigVerified
      : Boolean((data as any)?._hostAuthorityFieldsPresent)

    if (expectedPin) {
      // Why: Only an ECDSA-verified Host authority frame (or full signed-field Host frame in HTTP LAN
      // contexts lacking WebCrypto) may satisfy sawPinMatch. Unverified epoch_witness peer relays must
      // never confirm a QR `&hp=` pin or overwrite a legitimate signed Host match.
      if (incomingFp) {
        if (incomingFp === expectedPin) {
          if (isAuthenticatedHostPin) {
            sawPinMatch = true
          }
        } else {
          if (isAuthenticatedHostPin) {
            sawPinMismatch = true
          }
          // Do not overwrite pinned room metadata or witness storage with a mismatched Host key.
          if (!observedHostKeyFingerprint) {
            observedHostKeyFingerprint = incomingFp
          }
          if (!eventName && data.eventName && data.eventName.trim()) {
            eventName = data.eventName.trim()
          }
          return false
        }
      } else if (sawPinMatch) {
        // Once we already matched the pinned Host key, ignore unsigned frames lacking the pin.
        return false
      }
    }

    if (incomingFp) {
      observedHostKeyFingerprint = incomingFp
    }
    if (isSigVerified) {
      hostSignatureVerified = true
    }

    const incomingEp = Number(data.highestEpoch ?? data.hostEpoch ?? 0) || 0
    if (incomingEp > highestSeenEpoch) {
      highestSeenEpoch = incomingEp
    }
    if (data.authoritativeEventId && !isPlaceholderEventId(data.authoritativeEventId)) {
      authoritativeEventId = data.authoritativeEventId.trim()
    }
    if (data.eventName && data.eventName.trim()) {
      eventName = data.eventName.trim()
    }
    if (data.hostUserId && !isPlaceholderHostUserId(data.hostUserId)) {
      hostUserId = data.hostUserId.trim()
    }
    const incomingExtra = extractRoomExtraMetadata(data)
    if (incomingExtra) {
      extra = { ...(extra ?? {}), ...incomingExtra }
    }
    if (data.activeHostSessionId || data.hostSessionId) {
      activeHostSessionId = data.activeHostSessionId || data.hostSessionId
    }
    if (data.activeHostDeviceId || data.deviceId) {
      activeHostDeviceId = data.activeHostDeviceId || data.deviceId
    }
    const maxPt = Number(data.maxKnownHlcPt ?? 0)
    if (Number.isFinite(maxPt) && maxPt > 0) {
      const witnessId = String(data.deviceId || data.sender || 'anonymous')
      witnessMaxHlcPts.set(witnessId, maxPt)
    }

    if (isLiveFrame) {
      hasLiveHost = true
    }

    // Why: When `&hp=` pinning is active, never write room claims to localStorage until an
    // authenticated Host frame matches the pin. Persisting after `sawPinMatch` flips true also
    // captures an `epoch_witness` UUID that arrived slightly before the Host's signed heartbeat.
    const canPersist = !expectedPin || sawPinMatch
    if (canPersist) {
      persistDiscoveredWitness()
    }
    return true
  }

  try {
    await new Promise<void>((resolve) => {
      let resolved = false
      finishDiscovery = () => {
        if (resolved) return
        resolved = true
        if (discoveryTimer) {
          clearTimeout(discoveryTimer)
          discoveryTimer = null
        }
        resolve()
      }

      const preConnectTimeoutMs = (globalThis as any).__TEST_DISCOVERY_MS__
        ? timeoutMs
        : Math.max(timeoutMs + 6000, 8000)
      discoveryTimer = setTimeout(finishDiscovery, preConnectTimeoutMs)

      channel.connect({
        onConnect: () => {
          signalingReachable = true
          if (discoveryTimer) {
            clearTimeout(discoveryTimer)
          }
          discoveryTimer = setTimeout(finishDiscovery, timeoutMs)
          void channel.send({
            type: 'host_discovery',
            deviceId: params.localDeviceId || '',
            userId: params.userId || '',
            username: params.username || '',
            knownEpoch: highestSeenEpoch
          })
          void channel.send({
            type: 'host_probe',
            deviceId: params.localDeviceId || '',
            hostEpoch: highestSeenEpoch
          })
        },
        onEpochBeacon: (beacon: EpochBeaconPayload) => {
          const beaconExtra = extractRoomExtraMetadata(beacon)
          const beaconRecord = attachAuthorityFlags(
            {
              authoritativeEventId: beacon.authoritativeEventId,
              eventName: beacon.eventName,
              hostUserId: beacon.hostUserId,
              ...(beacon.hostKeyFingerprint ? { hostKeyFingerprint: beacon.hostKeyFingerprint } : {}),
              ...(beaconExtra ? { extra: beaconExtra } : {}),
              hostEpoch: beacon.hostEpoch,
              hostSessionId: beacon.hostSessionId,
              deviceId: beacon.hostDeviceId
            },
            beacon
          )
          absorbWitness(beaconRecord, false)
        },
        onMessage: (rawData: any) => {
          if (!rawData || typeof rawData !== 'object') return
          if (rawData.type === 'epoch_witness') {
            const accepted = absorbWitness(rawData, false)
            if (
              accepted &&
              authoritativeEventId &&
              !isPlaceholderEventId(authoritativeEventId) &&
              hasLiveHost &&
              (!expectedPin || sawPinMatch)
            ) {
              finishDiscovery()
            }
          } else if (rawData.type === 'host_heartbeat' || rawData.type === 'host_hello') {
            const accepted = absorbWitness(
              attachAuthorityFlags(
                {
                  hostUserId: rawData.userId,
                  hostEpoch: rawData.hostEpoch,
                  hostSessionId: rawData.hostSessionId,
                  deviceId: rawData.deviceId,
                  ...(rawData.hostKeyFingerprint ? { hostKeyFingerprint: rawData.hostKeyFingerprint } : {})
                },
                rawData
              ),
              true
            )
            if (
              accepted &&
              authoritativeEventId &&
              !isPlaceholderEventId(authoritativeEventId) &&
              (!expectedPin || sawPinMatch)
            ) {
              finishDiscovery()
            }
          } else if (rawData.type === 'epoch_superseded') {
            const accepted = absorbWitness(
              attachAuthorityFlags(
                {
                  hostEpoch: rawData.currentEpoch,
                  activeHostSessionId: rawData.activeHostSessionId,
                  activeHostDeviceId: rawData.activeHostDeviceId,
                  ...(rawData.hostKeyFingerprint ? { hostKeyFingerprint: rawData.hostKeyFingerprint } : {})
                },
                rawData
              ),
              true
            )
            if (!accepted) {
              return
            }
          }
        },
        onError: () => {
          if (!signalingReachable) {
            finishDiscovery()
          }
        }
      })
    })
  } catch (err) {
    log.warn(`Discovery failed for invite code ${cleanCode}:`, err)
  } finally {
    if (discoveryTimer) {
      clearTimeout(discoveryTimer)
      discoveryTimer = null
    }
    try {
      channel.close()
    } catch {}
  }

  const found = Boolean(
    (authoritativeEventId && !isPlaceholderEventId(authoritativeEventId)) || highestSeenEpoch > 0
  )
  // Why: Any `&hp=` QR code originates from an ECDSA-capable Host, so if signaling returned
  // room claims (`found`) or a mismatched key without a single authenticated pin match,
  // fail closed (`false`) to block unsigned `epoch_witness` / signature-omission spoofing.
  const hostKeyMatchesPin: boolean | null = expectedPin
    ? sawPinMatch
      ? true
      : sawPinMismatch || found
        ? false
        : null
    : null
  const pinRejected = Boolean(expectedPin && hostKeyMatchesPin === false)

  return {
    found: pinRejected ? false : found,
    hasLiveHost: pinRejected ? false : hasLiveHost,
    signalingReachable,
    beaconOnly: pinRejected ? false : found && !hasLiveHost,
    hostSignatureVerified,
    ...(observedHostKeyFingerprint ? { hostKeyFingerprint: observedHostKeyFingerprint } : {}),
    hostKeyMatchesPin,
    authoritativeEventId: pinRejected ? '' : authoritativeEventId,
    eventName,
    hostUserId: pinRejected ? '' : hostUserId,
    ...(extra && !pinRejected ? { extra } : {}),
    highestSeenEpoch: pinRejected ? 0 : highestSeenEpoch,
    activeHostSessionId: pinRejected ? undefined : activeHostSessionId,
    activeHostDeviceId: pinRejected ? undefined : activeHostDeviceId,
    witnessMaxHlcPts: pinRejected ? [] : Array.from(witnessMaxHlcPts.values())
  }
}
