import { createMergeableStore, type MergeableContent, type MergeableStore } from 'tinybase'
import { createIndexedDbPersister, type IndexedDbPersister } from 'tinybase/persisters/persister-indexed-db'
import type { CalibratedMonotonicClock } from '../clock'
import { getSyncHostAdapters } from '../sync/adapters'
import { getSyncNamespaceConfig } from '../sync/namespaceConfig'
import { isPlaceholderEventId } from '../webrtc/epochStore'
import {
  defaultCrdtHttpTransport,
  type CrdtHttpTransport,
  type CrdtSaveStateResponse
} from './crdtApi'
import { extractMaxHlcPtFromSnapshot } from './hlcGuard'

export const DEFAULT_CRDT_DEBOUNCE_MS = 1500
export const DEFAULT_CRDT_MAX_WAIT_MS = 5000
const MAX_STALE_RETRIES = 3

function extractDirtySubSnapshot(
  store: MergeableStore,
  batchDirty: Record<string, string[]>
): unknown[] | null {
  const content = store.getMergeableContent()
  if (!Array.isArray(content) || content.length < 2) return null
  const tablesStamp = content[0]
  if (!Array.isArray(tablesStamp) || !tablesStamp[0] || typeof tablesStamp[0] !== 'object') {
    return null
  }
  const tablesObj = tablesStamp[0] as Record<string, unknown>
  const prunedTables: Record<string, unknown> = {}
  let matchedRows = 0

  for (const [tableId, rowIds] of Object.entries(batchDirty)) {
    if (!Array.isArray(rowIds) || rowIds.length === 0) continue
    const tableStamp = tablesObj[tableId]
    if (!Array.isArray(tableStamp) || !tableStamp[0] || typeof tableStamp[0] !== 'object') {
      continue
    }
    const rowsObj = tableStamp[0] as Record<string, unknown>
    const prunedRows: Record<string, unknown> = {}
    let hasTableRow = false
    for (const rowId of rowIds) {
      const rowStamp = rowsObj[rowId]
      if (!Array.isArray(rowStamp)) continue
      // Drop TinyBase trailing stamp hash so the partial tree stays compact for keepalive delivery
      const rawCells = rowStamp[0]
      if (rawCells && typeof rawCells === 'object' && !Array.isArray(rawCells)) {
        const cleanCells: Record<string, unknown> = {}
        for (const [cellId, cellStamp] of Object.entries(rawCells as Record<string, unknown>)) {
          cleanCells[cellId] = Array.isArray(cellStamp) ? cellStamp.slice(0, 2) : cellStamp
        }
        prunedRows[rowId] = [cleanCells, typeof rowStamp[1] === 'string' ? rowStamp[1] : '']
      } else {
        prunedRows[rowId] = rowStamp.slice(0, 2)
      }
      hasTableRow = true
      matchedRows++
    }
    if (hasTableRow) {
      prunedTables[tableId] = [prunedRows, typeof tableStamp[1] === 'string' ? tableStamp[1] : '']
    }
  }

  if (matchedRows === 0) return null
  return [
    [prunedTables, typeof tablesStamp[1] === 'string' ? tablesStamp[1] : ''],
    [{}, '']
  ]
}

export interface CrdtPersistenceOptions {
  eventId: string
  store: MergeableStore
  clock: CalibratedMonotonicClock
  getHostEpoch: () => number
  debounceMs?: number
  maxWaitMs?: number
  transport?: CrdtHttpTransport
  enableHttp?: boolean
  enableIndexedDb?: boolean
  onStaleRevision?: (res: CrdtSaveStateResponse) => void
  onPersistError?: (err: unknown) => void
}

export interface FlushOptions {
  keepalive?: boolean
  fullProjection?: boolean
}

function isVitestRuntime(): boolean {
  return Boolean(
    (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || process.env?.VITEST === 'true')) ||
      (globalThis as Record<string, unknown>).__vitest_worker__
  )
}

function hasUsableIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined'
}

export interface CrdtHydrateResult {
  loaded: boolean
  hostEpoch: number
  snapshotRevision: number
  hasLocalDiff: boolean
}

export interface CrdtPersistenceController {
  initLocalPersistence: () => Promise<void>
  hydrateFromH2: () => Promise<CrdtHydrateResult>
  applyMergeableSnapshot: (snapshot: unknown, markAllDirty?: boolean) => boolean
  markAllRowsDirty: () => void
  scheduleFlush: () => void
  flushNow: (options?: FlushOptions) => Promise<CrdtSaveStateResponse | null>
  getPendingDirtyRows: () => Record<string, string[]>
  getSnapshotRevision: () => number
  setHostEpochResolver: (resolver: () => number) => void
  destroy: () => Promise<void>
}

export function createCrdtPersistenceController(opts: CrdtPersistenceOptions): CrdtPersistenceController {
  const { eventId, store, clock } = opts
  const debounceMs = opts.debounceMs ?? DEFAULT_CRDT_DEBOUNCE_MS
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_CRDT_MAX_WAIT_MS
  const transport = opts.transport ?? defaultCrdtHttpTransport
  const isHttpEnabled =
    opts.enableHttp ??
    (!isVitestRuntime() ||
      Boolean(opts.transport) ||
      Boolean((globalThis as Record<string, unknown>).__TEST_ENABLE_CRDT_HTTP__))
  const isIndexedDbEnabled =
    opts.enableIndexedDb ??
    (hasUsableIndexedDb() &&
      (!isVitestRuntime() || Boolean((globalThis as Record<string, unknown>).__TEST_ENABLE_CRDT_IDB__)))

  function canUseHttpForEvent(): boolean {
    if (!isHttpEnabled) return false
    if (!opts.transport && opts.enableHttp !== true && (getSyncHostAdapters().platform.isStaticCloudHost() || isPlaceholderEventId(eventId))) {
      return false
    }
    return true
  }

  let getHostEpoch = opts.getHostEpoch
  let snapshotRevision = 0
  let suppressDirtyTracking = 0
  let idbPersister: IndexedDbPersister | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null
  let inFlightPromise: Promise<CrdtSaveStateResponse | null> | null = null
  let queuedFlush = false
  let queuedFlushOpts: FlushOptions = {}
  let destroyed = false
  let isReconcilingStale = false
  let staleRetryCount = 0

  const pendingDirtyRows = new Map<string, Set<string>>()

  function addDirtyRow(tableId: string, rowId: string): void {
    let set = pendingDirtyRows.get(tableId)
    if (!set) {
      set = new Set<string>()
      pendingDirtyRows.set(tableId, set)
    }
    set.add(rowId)
  }

  function snapshotAndClearDirtyRows(): Record<string, string[]> {
    const out: Record<string, string[]> = {}
    for (const [tableId, rowSet] of pendingDirtyRows.entries()) {
      if (rowSet.size > 0) {
        out[tableId] = Array.from(rowSet)
      }
    }
    pendingDirtyRows.clear()
    return out
  }

  function restoreDirtyRows(batch: Record<string, string[]>): void {
    for (const [tableId, ids] of Object.entries(batch)) {
      for (const rid of ids) {
        addDirtyRow(tableId, rid)
      }
    }
  }

  function hasPendingDirty(): boolean {
    for (const rowSet of pendingDirtyRows.values()) {
      if (rowSet.size > 0) return true
    }
    return false
  }

  function clearTimers(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (maxWaitTimer) {
      clearTimeout(maxWaitTimer)
      maxWaitTimer = null
    }
  }

  function scheduleFlush(): void {
    if (destroyed || !canUseHttpForEvent()) return
    if (debounceTimer) {
      clearTimeout(debounceTimer)
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (maxWaitTimer) {
        clearTimeout(maxWaitTimer)
        maxWaitTimer = null
      }
      void flushNow()
    }, debounceMs)

    if (!maxWaitTimer) {
      maxWaitTimer = setTimeout(() => {
        maxWaitTimer = null
        if (debounceTimer) {
          clearTimeout(debounceTimer)
          debounceTimer = null
        }
        void flushNow()
      }, maxWaitMs)
    }
  }

  const listenerId = store.addDidFinishTransactionListener(() => {
    if (suppressDirtyTracking > 0 || destroyed) return
    const [changedTables] = store.getTransactionChanges()
    if (!changedTables || typeof changedTables !== 'object') return

    let touched = false
    for (const [tableId, rows] of Object.entries(changedTables)) {
      if (!rows || typeof rows !== 'object') continue
      for (const rowId of Object.keys(rows)) {
        addDirtyRow(tableId, rowId)
        touched = true
      }
    }

    if (touched) {
      clock.recordCommittedHlcPt(clock.now())
      scheduleFlush()
    }
  })

  function markAllRowsDirty(): void {
    const tables = store.getTables()
    for (const [tableId, rows] of Object.entries(tables)) {
      if (!rows || typeof rows !== 'object') continue
      for (const rowId of Object.keys(rows)) {
        addDirtyRow(tableId, rowId)
      }
    }
  }

  function applyMergeableSnapshot(snapshot: unknown, markAllDirty = false): boolean {
    if (!Array.isArray(snapshot) || snapshot.length < 2) {
      return false
    }
    const tablesStamp = snapshot[0]
    const valuesStamp = snapshot[1]
    if (!Array.isArray(tablesStamp) || !Array.isArray(valuesStamp)) {
      return false
    }

    const maxPt = extractMaxHlcPtFromSnapshot(snapshot)
    if (maxPt > 0 && maxPt <= clock.now() + 300_000) {
      clock.recordCommittedHlcPt(maxPt)
    }

    if (markAllDirty) {
      store.applyMergeableChanges([tablesStamp, valuesStamp, 1] as unknown as MergeableContent)
      return true
    }

    suppressDirtyTracking++
    try {
      store.applyMergeableChanges([tablesStamp, valuesStamp, 1] as unknown as MergeableContent)
    } finally {
      suppressDirtyTracking--
    }
    return true
  }

  async function initLocalPersistence(): Promise<void> {
    if (!isIndexedDbEnabled || idbPersister || destroyed) return
    const persister = createIndexedDbPersister(
      store,
      `${getSyncNamespaceConfig().storageKeys.crdtIdbPrefix}${eventId}`
    )
    idbPersister = persister
    try {
      suppressDirtyTracking++
      try {
        await persister.load()
      } finally {
        suppressDirtyTracking--
      }
      if (destroyed || idbPersister !== persister) {
        await persister.destroy().catch(() => {})
        if (idbPersister === persister) {
          idbPersister = null
        }
        return
      }
      const maxPt = extractMaxHlcPtFromSnapshot(store.getMergeableContent())
      if (maxPt > 0 && maxPt <= clock.now() + 300_000) {
        clock.recordCommittedHlcPt(maxPt)
      }
      await persister.startAutoSave()
      if (destroyed || idbPersister !== persister) {
        await persister.destroy().catch(() => {})
        if (idbPersister === persister) {
          idbPersister = null
        }
      }
    } catch {
      if (idbPersister === persister) {
        idbPersister = null
      }
      await persister.destroy().catch(() => {})
    }
  }

  function hasNonEmptyLocalContent(): boolean {
    const hashes = store.getMergeableContentHashes()
    return hashes[0] !== 0 || hashes[1] !== 0
  }

  function snapshotDiffersFromStore(snapshot: unknown): boolean {
    if (!Array.isArray(snapshot) || snapshot.length < 2) {
      return hasNonEmptyLocalContent()
    }
    try {
      const probe = createMergeableStore('crdt_diff_probe', () => clock.now(), 300)
      probe.applyMergeableChanges([snapshot[0], snapshot[1], 1] as unknown as MergeableContent)
      const localHashes = store.getMergeableContentHashes()
      const remoteHashes = probe.getMergeableContentHashes()
      return localHashes[0] !== remoteHashes[0] || localHashes[1] !== remoteHashes[1]
    } catch {
      return hasNonEmptyLocalContent()
    }
  }

  async function hydrateFromH2(): Promise<CrdtHydrateResult> {
    if (!canUseHttpForEvent()) {
      return {
        loaded: false,
        hostEpoch: getHostEpoch(),
        snapshotRevision,
        hasLocalDiff: hasNonEmptyLocalContent()
      }
    }
    try {
      const res = await transport.loadState(eventId)
      if (!res) {
        return {
          loaded: false,
          hostEpoch: getHostEpoch(),
          snapshotRevision,
          hasLocalDiff: hasNonEmptyLocalContent()
        }
      }
      if (typeof res.snapshotRevision === 'number' && res.snapshotRevision > snapshotRevision) {
        snapshotRevision = res.snapshotRevision
      }
      let loaded = false
      let hasLocalDiff = false
      if (res.exists && res.snapshot) {
        loaded = applyMergeableSnapshot(res.snapshot, false)
        hasLocalDiff = snapshotDiffersFromStore(res.snapshot)
      } else {
        hasLocalDiff = hasNonEmptyLocalContent()
      }
      return {
        loaded,
        hostEpoch: res.hostEpoch || 1,
        snapshotRevision,
        hasLocalDiff
      }
    } catch {
      return {
        loaded: false,
        hostEpoch: getHostEpoch(),
        snapshotRevision,
        hasLocalDiff: hasNonEmptyLocalContent()
      }
    }
  }

  async function reconcileStaleState(conflictRes?: CrdtSaveStateResponse): Promise<void> {
    if (destroyed || isReconcilingStale || !canUseHttpForEvent()) return
    isReconcilingStale = true
    try {
      await hydrateFromH2()
      if (destroyed) return
      const canRetryEpoch =
        !conflictRes ||
        conflictRes.error !== 'stale_epoch' ||
        getHostEpoch() >= (conflictRes.hostEpoch ?? 1)
      if (conflictRes && canRetryEpoch && hasPendingDirty() && staleRetryCount <= MAX_STALE_RETRIES) {
        scheduleFlush()
      }
    } finally {
      isReconcilingStale = false
    }
  }

  async function executeFlush(flushOpts: FlushOptions): Promise<CrdtSaveStateResponse | null> {
    const batchDirty = snapshotAndClearDirtyRows()
    if (!flushOpts.fullProjection && Object.keys(batchDirty).length === 0) {
      return null
    }

    const baseRevision = snapshotRevision
    snapshotRevision += 1
    const sentRev = snapshotRevision
    const sentEpoch = Math.max(1, getHostEpoch())
    // 为什么仅在 keepalive && baseRevision > 0 时裁剪脏行增量：
    // 1. 服务端尚无基准快照（baseRevision === 0）时必须上传完整引导快照，否则会丢失其余存量表；
    // 2. 已有基准后在卸载路径仅传脏行（isDelta: true）可大幅压低体积，避免突破 Fetch 64 KiB keepalive 上限，
    //    服务端会在写入前与存量快照按 HLC 合并而非整列覆盖。
    const canSendDelta = Boolean(flushOpts.keepalive) && !flushOpts.fullProjection && baseRevision > 0
    const deltaSnapshot = canSendDelta ? extractDirtySubSnapshot(store, batchDirty) : null
    const snapshot = deltaSnapshot ?? store.getMergeableContent()
    const isDelta = Boolean(deltaSnapshot)

    try {
      const res = await transport.saveState(
        eventId,
        {
          hostEpoch: sentEpoch,
          snapshotRevision: sentRev,
          snapshot,
          dirtyRows: batchDirty,
          fullProjection: Boolean(flushOpts.fullProjection),
          ...(isDelta ? { isDelta: true } : {})
        },
        { keepalive: flushOpts.keepalive }
      )

      if (res.stale) {
        restoreDirtyRows(batchDirty)
        // 为什么先回滚乐观 +1 并强制 hydrateFromH2()，而不是直接把 snapshotRevision 跳到 res.snapshotRevision：
        // 若不先拉取并按 HLC 合并服务端中间版本（localRev+1 .. serverRev），下一次刷盘就会携带过期本地状态
        // 却声称拥有更高修订号，从而静默覆盖其他端刚刚落盘的变更。
        snapshotRevision = Math.max(0, sentRev - 1)
        staleRetryCount += 1
        opts.onStaleRevision?.(res)
        void reconcileStaleState(res)
        return res
      }

      staleRetryCount = 0
      if (typeof res.snapshotRevision === 'number' && res.snapshotRevision > snapshotRevision) {
        snapshotRevision = res.snapshotRevision
      }
      // 为什么 200 OK 且 merged: true 时仍需异步回拉：服务端虽已替本次写入保留并合并了对端的兄弟行/单元格，
      // 但本端内存视图仍缺对端刚提交的数据，必须回拉一次才能保持本地与服务端一致。
      if (res.merged) {
        void reconcileStaleState()
      }
      return res
    } catch (err) {
      restoreDirtyRows(batchDirty)
      snapshotRevision = Math.max(0, sentRev - 1)
      opts.onPersistError?.(err)
      return null
    }
  }

  async function flushNow(flushOpts: FlushOptions = {}): Promise<CrdtSaveStateResponse | null> {
    clearTimers()
    if (!canUseHttpForEvent()) return null
    if (!flushOpts.fullProjection && !hasPendingDirty() && !inFlightPromise) {
      return null
    }

    if (inFlightPromise) {
      queuedFlush = true
      queuedFlushOpts = {
        keepalive: queuedFlushOpts.keepalive || flushOpts.keepalive,
        fullProjection: queuedFlushOpts.fullProjection || flushOpts.fullProjection
      }
      await inFlightPromise
      if (queuedFlush && (hasPendingDirty() || queuedFlushOpts.fullProjection)) {
        const nextOpts = { ...queuedFlushOpts }
        queuedFlush = false
        queuedFlushOpts = {}
        return await flushNow(nextOpts)
      }
      return null
    }

    const run = (async (): Promise<CrdtSaveStateResponse | null> => {
      let lastRes: CrdtSaveStateResponse | null = null
      lastRes = await executeFlush(flushOpts)
      while (queuedFlush && !destroyed && (hasPendingDirty() || queuedFlushOpts.fullProjection)) {
        const nextOpts = { ...queuedFlushOpts }
        queuedFlush = false
        queuedFlushOpts = {}
        lastRes = await executeFlush(nextOpts)
      }
      return lastRes
    })()

    inFlightPromise = run
    try {
      return await run
    } finally {
      if (inFlightPromise === run) {
        inFlightPromise = null
      }
    }
  }

  async function destroy(): Promise<void> {
    destroyed = true
    clearTimers()
    store.delListener(listenerId)
    if (idbPersister) {
      try {
        await idbPersister.save()
        await idbPersister.destroy()
      } catch {}
      idbPersister = null
    }
  }

  return {
    initLocalPersistence,
    hydrateFromH2,
    applyMergeableSnapshot,
    markAllRowsDirty,
    scheduleFlush,
    flushNow,
    getPendingDirtyRows: () => {
      const out: Record<string, string[]> = {}
      for (const [t, set] of pendingDirtyRows.entries()) {
        if (set.size > 0) out[t] = Array.from(set)
      }
      return out
    },
    getSnapshotRevision: () => snapshotRevision,
    setHostEpochResolver: (resolver: () => number) => {
      getHostEpoch = resolver
    },
    destroy
  }
}
