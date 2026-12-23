import {
  getSyncHostAdapters,
  type CrdtHttpTransport,
  type CrdtLoadStateResponse,
  type CrdtSaveStateRequest,
  type CrdtSaveStateResponse
} from '../sync/adapters'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'

export type {
  CrdtHttpTransport,
  CrdtLoadStateResponse,
  CrdtSaveStateRequest,
  CrdtSaveStateResponse
}

function readAuthToken(): string | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(getSyncNamespaceConfig().storageKeys.authUser)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return typeof parsed?.token === 'string' && parsed.token ? parsed.token : null
  } catch {
    return null
  }
}

function maybeApplyRefreshedToken(res: Response): void {
  if (typeof localStorage === 'undefined') return
  const refreshed = res.headers.get('X-Refreshed-Token')
  if (!refreshed) return
  try {
    const authUserKey = getSyncNamespaceConfig().storageKeys.authUser
    const raw = localStorage.getItem(authUserKey)
    if (!raw) return
    const parsed = JSON.parse(raw)
    parsed.token = refreshed
    localStorage.setItem(authUserKey, JSON.stringify(parsed))
  } catch {}
}

function handleUnauthorizedIfNeeded(res: Response): void {
  if (res.status !== 401) return
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(getSyncNamespaceConfig().storageKeys.authUser)
    } catch {}
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new Event('auth-unauthorized'))
    } catch {}
  }
}

export async function fetchCrdtState(eventId: string): Promise<CrdtLoadStateResponse | null> {
  if (!eventId) return null
  const token = readAuthToken()
  if (!token) return null

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`
  }

  const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/crdt-state`, {
    method: 'GET',
    headers
  })
  maybeApplyRefreshedToken(res)
  handleUnauthorizedIfNeeded(res)

  if (!res.ok) {
    throw new Error(`CRDT GET /api/events/${eventId}/crdt-state failed (${res.status})`)
  }
  return (await res.json()) as CrdtLoadStateResponse
}

// 预留 4 KiB 余量（Fetch 规范对所有在途 keepalive 请求共享 64 KiB 硬上限，超出时会同步抛出 TypeError
// 导致大快照在卸载时静默丢失；此处按 UTF-8 真实字节长度测量而非 UTF-16 `.length`，避免多字节字符低估体积）。
export const KEEPALIVE_SAFE_MAX_BYTES = 60 * 1024

function measureJsonBytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength
  }
  return text.length * 3
}

export async function saveCrdtState(
  eventId: string,
  payload: CrdtSaveStateRequest,
  options?: { keepalive?: boolean }
): Promise<CrdtSaveStateResponse> {
  const token = readAuthToken()
  if (!token) {
    throw new Error('Missing auth token for CRDT state save')
  }

  const bodyStr = JSON.stringify(payload)
  // Fetch rejects `keepalive: true` synchronously with TypeError once the body exceeds 64 KiB
  // (Chromium/Safari/JCEF). Degrade to normal fetch when above the safe budget so unload/flush
  // attempts do not vanish silently.
  const effectiveKeepalive = Boolean(options?.keepalive) && measureJsonBytes(bodyStr) <= KEEPALIVE_SAFE_MAX_BYTES

  const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/crdt-state`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: bodyStr,
    keepalive: effectiveKeepalive
  })
  maybeApplyRefreshedToken(res)
  handleUnauthorizedIfNeeded(res)

  const text = await res.text()
  let parsed: CrdtSaveStateResponse | null = null
  try {
    parsed = text ? (JSON.parse(text) as CrdtSaveStateResponse) : null
  } catch {
    parsed = null
  }

  if (res.status === 409 && parsed) {
    return {
      saved: false,
      stale: true,
      error: parsed.error || 'stale_revision',
      eventId: parsed.eventId || eventId,
      hostEpoch: parsed.hostEpoch ?? payload.hostEpoch,
      snapshotRevision: parsed.snapshotRevision ?? payload.snapshotRevision
    }
  }

  if (!res.ok) {
    throw new Error(parsed?.error || `CRDT PUT /api/events/${eventId}/crdt-state failed (${res.status})`)
  }

  return (
    parsed
      ? {
          ...parsed,
          ...(typeof parsed.merged === 'boolean' ? { merged: parsed.merged } : {})
        }
      : {
          saved: true,
          eventId,
          hostEpoch: payload.hostEpoch,
          snapshotRevision: payload.snapshotRevision
        }
  )
}

export const defaultCrdtHttpTransport: CrdtHttpTransport = {
  loadState: (eventId: string) => {
    const adapter = getSyncHostAdapters().snapshot.fetchSnapshot
    return adapter ? adapter(eventId) : fetchCrdtState(eventId)
  },
  saveState: (eventId: string, payload: CrdtSaveStateRequest, options?: { keepalive?: boolean }) => {
    const adapter = getSyncHostAdapters().snapshot.pushSnapshot
    return adapter ? adapter(eventId, payload, options) : saveCrdtState(eventId, payload, options)
  }
}
