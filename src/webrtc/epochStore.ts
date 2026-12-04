/**
 * Per-Event Host Epoch & Witness Metadata Store
 *
 * Strictly invite-code-bucketed persistence so concurrent/multiple rooms never collide,
 * and ensures stale placeholders (`evt-*` / `ext_*`) never overwrite authoritative UUIDs.
 */

import { DEFAULT_SYNC_NAMESPACE_CONFIG, getSyncNamespaceConfig } from '../sync/namespaceConfig'

export const EPOCH_STORAGE_PREFIX = DEFAULT_SYNC_NAMESPACE_CONFIG.storageKeys.epochPrefix

export function getEpochStoragePrefix(): string {
  return getSyncNamespaceConfig().storageKeys.epochPrefix
}

export interface EventEpochWitnessRecord {
  inviteCode: string
  authoritativeEventId: string
  eventName: string
  hostUserId: string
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

export function extractRoomExtraMetadata(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const merged: Record<string, unknown> = {}
  if (obj.extra && typeof obj.extra === 'object' && !Array.isArray(obj.extra)) {
    for (const [k, v] of Object.entries(obj.extra as Record<string, unknown>)) {
      if (isAllowedExtraKey(k) && v !== undefined) {
        merged[k] = v
      }
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (isAllowedExtraKey(k) && v !== undefined) {
      merged[k] = v
    }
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
      ...(extra ? { extra } : {}),
      highestSeenEpoch:
        typeof parsed.highestSeenEpoch === 'number' && Number.isFinite(parsed.highestSeenEpoch)
          ? Math.max(0, Math.floor(parsed.highestSeenEpoch))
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

  const incomingEpoch =
    typeof incoming.highestSeenEpoch === 'number' && Number.isFinite(incoming.highestSeenEpoch)
      ? Math.max(0, Math.floor(incoming.highestSeenEpoch))
      : 0
  const prevEpoch = prev?.highestSeenEpoch ?? 0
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

  const mergedExtra: Record<string, unknown> = {
    ...(prev?.extra ?? {}),
    ...(extractRoomExtraMetadata(incoming) ?? {})
  }

  const merged: EventEpochWitnessRecord = {
    inviteCode: normalizedCode,
    authoritativeEventId,
    eventName,
    hostUserId,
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
