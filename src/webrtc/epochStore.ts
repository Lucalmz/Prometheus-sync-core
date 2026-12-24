/**
 * Per-Event Host Epoch & Witness Metadata Store
 *
 * Strictly invite-code-bucketed persistence so concurrent/multiple rooms never collide,
 * and ensures stale placeholders (`evt-*` / `ext_*`) never overwrite authoritative UUIDs.
 */

import { DEFAULT_SYNC_NAMESPACE_CONFIG, getSyncNamespaceConfig } from '../sync/namespaceConfig'

export const EPOCH_STORAGE_PREFIX = DEFAULT_SYNC_NAMESPACE_CONFIG.storageKeys.epochPrefix
// Upper bound rejects malformed/poisoned epochs (e.g. Number.MAX_SAFE_INTEGER) that would permanently lock out room recovery.
export const MAX_VALID_HOST_EPOCH = 1_000_000_000
const MAX_EXTRA_KEYS = 20
const MAX_EXTRA_STRING_LEN = 256

export function getEpochStoragePrefix(): string {
  return getSyncNamespaceConfig().storageKeys.epochPrefix
}

export interface EventEpochWitnessRecord {
  inviteCode: string
  authoritativeEventId: string
  eventName: string
  hostUserId: string
  hostKeyFingerprint?: string
  extra?: Record<string, unknown>
  highestSeenEpoch: number
  activeHostSessionId?: string
  activeHostDeviceId?: string
  updatedAt: number
}

const KNOWN_WITNESS_CORE_KEYS = new Set([
  'inviteCode',
  'authoritativeEventId',
  'eventName',
  'hostUserId',
  'extra',
  'highestSeenEpoch',
  'activeHostSessionId',
  'activeHostDeviceId',
  'updatedAt',
  'type',
  'sender',
  'target',
  'nonce',
  'timestamp',
  'signature',
  'publishedAt',
  'encrypted',
  'iv',
  'offer',
  'answer',
  'candidate',
  'hostEpoch',
  'highestEpoch',
  'currentEpoch',
  'knownEpoch',
  'hostSessionId',
  'newHostSessionId',
  'hostDeviceId',
  'deviceId',
  'maxKnownHlcPt',
  'userId',
  'username',
  'ecdhPublicKey',
  'hostIpv6',
  'ticket',
  'token',
  'authCode',
  'hostSigningPubKey',
  'hostKeyFingerprint',
  'hostSignature',
  'expectedHostKeyFingerprint',
  '__proto__',
  'constructor',
  'prototype'
])

const CORE_ROOM_KEYS = new Set([
  'id',
  'name',
  'inviteCode',
  'hostId',
  'customTurnConfig',
  'hasCustomTurn',
  'extra'
])

function isAllowedExtraKey(key: string): boolean {
  return !KNOWN_WITNESS_CORE_KEYS.has(key) && !CORE_ROOM_KEYS.has(key)
}

function sanitizeExtraValue(value: unknown): string | number | boolean | undefined {
  if (typeof value === 'string') return value.slice(0, MAX_EXTRA_STRING_LEN)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return value
  return undefined
}

export function extractRoomExtraMetadata(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const merged: Record<string, unknown> = {}
  const assignCapped = (k: string, v: unknown) => {
    if (!isAllowedExtraKey(k) || v === undefined) return
    if (!(k in merged) && Object.keys(merged).length >= MAX_EXTRA_KEYS) return
    const safeVal = sanitizeExtraValue(v)
    if (safeVal !== undefined) {
      merged[k] = safeVal
    }
  }
  if (obj.extra && typeof obj.extra === 'object' && !Array.isArray(obj.extra)) {
    for (const [k, v] of Object.entries(obj.extra as Record<string, unknown>)) {
      assignCapped(k, v)
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    assignCapped(k, v)
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}

export function isPlaceholderEventId(id?: string | null): boolean {
  if (!id || !id.trim()) return true
  const trimmed = id.trim()
  const lower = trimmed.toLowerCase()
  return lower.startsWith('evt-') || lower.startsWith('ext_')
}

export function isPlaceholderHostUserId(hostUserId?: string | null): boolean {
  if (!hostUserId || !hostUserId.trim()) return true
  const lower = hostUserId.trim().toLowerCase()
  return lower === 'external_host' || lower === 'remote-host' || lower === 'unknown'
}

export function getEpochStorageKey(inviteCode: string): string {
  const normalized = (inviteCode || '').trim().toUpperCase() || 'DEFAULT'
  return `${getEpochStoragePrefix()}${normalized}`
}

export function getEpochWitnessRecord(inviteCode: string): EventEpochWitnessRecord | null {
  if (!inviteCode || !inviteCode.trim() || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(getEpochStorageKey(inviteCode))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<EventEpochWitnessRecord> & Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return null
    const extra = extractRoomExtraMetadata(parsed)
    return {
      inviteCode: (parsed.inviteCode || inviteCode).trim().toUpperCase(),
      authoritativeEventId: typeof parsed.authoritativeEventId === 'string' ? parsed.authoritativeEventId : '',
      eventName: typeof parsed.eventName === 'string' ? parsed.eventName : '',
      hostUserId: typeof parsed.hostUserId === 'string' ? parsed.hostUserId : '',
      ...(typeof parsed.hostKeyFingerprint === 'string' && parsed.hostKeyFingerprint.trim()
        ? { hostKeyFingerprint: parsed.hostKeyFingerprint.trim().toLowerCase() }
        : {}),
      ...(extra ? { extra } : {}),
      highestSeenEpoch:
        typeof parsed.highestSeenEpoch === 'number' &&
        Number.isSafeInteger(parsed.highestSeenEpoch) &&
        parsed.highestSeenEpoch >= 0 &&
        parsed.highestSeenEpoch <= MAX_VALID_HOST_EPOCH
          ? parsed.highestSeenEpoch
          : 0,
      activeHostSessionId: typeof parsed.activeHostSessionId === 'string' ? parsed.activeHostSessionId : undefined,
      activeHostDeviceId: typeof parsed.activeHostDeviceId === 'string' ? parsed.activeHostDeviceId : undefined,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()
    }
  } catch {
    return null
  }
}

export function getHighestSeenEpoch(inviteCode: string): number {
  return getEpochWitnessRecord(inviteCode)?.highestSeenEpoch ?? 0
}

export function saveEpochWitnessRecord(
  incoming: Partial<EventEpochWitnessRecord> & { inviteCode: string }
): EventEpochWitnessRecord {
  const normalizedCode = (incoming.inviteCode || '').trim().toUpperCase()
  const prev = getEpochWitnessRecord(normalizedCode)

  const prevEpoch = prev?.highestSeenEpoch ?? 0
  const rawIncomingEpoch = incoming.highestSeenEpoch
  const hasValidIncomingEpoch =
    typeof rawIncomingEpoch === 'number' &&
    Number.isSafeInteger(rawIncomingEpoch) &&
    rawIncomingEpoch >= 0 &&
    rawIncomingEpoch <= MAX_VALID_HOST_EPOCH
  const incomingEpoch = hasValidIncomingEpoch ? rawIncomingEpoch : 0

  // Prevent stale lower-epoch packets from rewriting authoritative event metadata or host bindings.
  if (prev && hasValidIncomingEpoch && incomingEpoch < prevEpoch) {
    return prev
  }

  const highestSeenEpoch = Math.max(prevEpoch, incomingEpoch)

  let authoritativeEventId = prev?.authoritativeEventId || ''
  if (incoming.authoritativeEventId && !isPlaceholderEventId(incoming.authoritativeEventId)) {
    authoritativeEventId = incoming.authoritativeEventId.trim()
  } else if (!authoritativeEventId && incoming.authoritativeEventId) {
    authoritativeEventId = incoming.authoritativeEventId.trim()
  }

  let hostUserId = prev?.hostUserId || ''
  if (incoming.hostUserId && !isPlaceholderHostUserId(incoming.hostUserId)) {
    hostUserId = incoming.hostUserId.trim()
  } else if (!hostUserId && incoming.hostUserId) {
    hostUserId = incoming.hostUserId.trim()
  }

  const eventName =
    (incoming.eventName && incoming.eventName.trim()) ||
    prev?.eventName ||
    ''

  const shouldUpdateActiveHost = incomingEpoch >= prevEpoch || !prev?.activeHostSessionId
  const activeHostSessionId = shouldUpdateActiveHost
    ? incoming.activeHostSessionId || prev?.activeHostSessionId
    : prev?.activeHostSessionId
  const activeHostDeviceId = shouldUpdateActiveHost
    ? incoming.activeHostDeviceId || prev?.activeHostDeviceId
    : prev?.activeHostDeviceId

  const mergedExtra = extractRoomExtraMetadata({
    extra: {
      ...(prev?.extra ?? {}),
      ...(extractRoomExtraMetadata(incoming) ?? {})
    }
  }) ?? {}

  const cleanIncomingFingerprint =
    typeof incoming.hostKeyFingerprint === 'string' ? incoming.hostKeyFingerprint.trim().toLowerCase() : ''
  // Preserve previously learned Host key fingerprint if an update omits it.
  const hostKeyFingerprint =
    shouldUpdateActiveHost && cleanIncomingFingerprint
      ? cleanIncomingFingerprint
      : prev?.hostKeyFingerprint || cleanIncomingFingerprint || undefined

  const merged: EventEpochWitnessRecord = {
    inviteCode: normalizedCode,
    authoritativeEventId,
    eventName,
    hostUserId,
    ...(hostKeyFingerprint ? { hostKeyFingerprint } : {}),
    ...(Object.keys(mergedExtra).length > 0 ? { extra: mergedExtra } : {}),
    highestSeenEpoch,
    activeHostSessionId,
    activeHostDeviceId,
    updatedAt: Date.now()
  }

  if (normalizedCode && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(getEpochStorageKey(normalizedCode), JSON.stringify(merged))
    } catch {
      // Ignore storage quota errors
    }
  }
  return merged
}

/**
 * Deterministically migrate a persisted epoch witness record from a legacy invite code
 * to its upgraded checksummed invite code and remove the obsolete storage key.
 */
export function migrateEpochWitnessCode(oldInviteCode: string, newInviteCode: string): EventEpochWitnessRecord | null {
  const oldCode = (oldInviteCode || '').trim().toUpperCase()
  const newCode = (newInviteCode || '').trim().toUpperCase()
  if (!oldCode || !newCode || oldCode === newCode) {
    return getEpochWitnessRecord(newCode)
  }
  const prev = getEpochWitnessRecord(oldCode)
  if (!prev) {
    return getEpochWitnessRecord(newCode)
  }
  const merged = saveEpochWitnessRecord({
    ...prev,
    inviteCode: newCode
  })
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(getEpochStorageKey(oldCode))
    } catch {
      // Ignore storage removal errors
    }
  }
  return merged
}
