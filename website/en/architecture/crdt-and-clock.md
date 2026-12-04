# CRDT Chunking, Backpressure & Calibrated Clock

## 1. Dual-Lane Queue & 16 KiB Safe Chunking

Oversized WebRTC SCTP frames or congested send buffers cause false heartbeat timeouts and dropped channels. `prometheus-sync` solves this at both the transport and CRDT encoding layers:

<DualLaneVisualizer />

- **Chunking Parameters (`crdtChunker.ts`)**:
  - `CRDT_MAX_FRAME_BYTES = 16 KiB` (hard per-frame wire ceiling)
  - `CRDT_CHUNK_DATA_CHARS = 12 KiB` (UTF-8 safe splitting without tearing Unicode surrogate pairs)
  - `createCrdtChunkReassembler(ttlMs = 30_000)`: Out-of-order chunk reassembly with 30s garbage collection.
- **Dual-Lane Flow Control (`DataChannelSender`)**:
  - `highQueue` preempts normal traffic for `PING`, `PONG`, `CLOCK_SYNC_REQ`, `CLOCK_SYNC_RES`, and `FORCE_CLOCK_RESYNC`;
  - `queue` carries business frames and 12 KiB CRDT chunks;
  - Watermarks: `BUFFER_HIGH_WATERMARK = 32 KiB`, `BUFFER_LOW_WATERMARK = 16 KiB`, `MAX_PAYLOAD_SIZE = 64 KiB`, `MAX_BACKPRESSURE_TIMEOUT = 5000ms`.

---

## 2. Calibrated Monotonic Clock (`CalibratedMonotonicClock`)

TinyBase `MergeableStore` conflict resolution relies on HLC (Hybrid Logical Clock) timestamps. On field tablets with wrong clocks or dead RTC batteries, trusting raw `Date.now()` from a device set +1 day in the future would "future-lock" registers against valid updates.

How `CalibratedMonotonicClock` prevents this:
1. **Monotonic Baseline**: Once anchored, elapsed time advances via `performance.now()` deltas, immune to OS wall-clock jumps.
2. **Multi-Round RTT Sync (`createClockSyncDriver`)**: Clients run `CLOCK_SYNC_REQ/RES` rounds against the Host, anchoring to the lowest-RTT sample and persisting anchors under `clockAnchorPrefix`.
3. **Robust Multi-Peer Witness Median (`computeRobustWitnessMedian`)**: Incorporates peer HLC witness clusters (`WITNESS_CLUSTER_WINDOW_MS = 5 min`) with hard safety bounds (`MAX_OFFLINE_WALL_COMPENSATION_MS = 12 hours`, `MAX_SINGLE_WITNESS_JUMP_MS = 30 days`).

---

## 3. Inbound HLC Skew Guard (`hlcGuard.ts`)

Before applying any remote `CRDT_SYNC_MSG` into `MergeableStore`, `webrtcCrdtSynchronizer.ts` runs `scanSyncMessageBody` across the entire stamp tree:
- If any inbound physical timestamp exceeds the calibrated clock by more than `MAX_CLOCK_SKEW_MS (300_000 ms / 5 min)`:
  - The frame is quarantined and rejected before touching local state or star-hub fan-out;
  - `onFutureClockSkew` fires and the Host sends `FORCE_CLOCK_RESYNC` to re-anchor the sender.

---

## 4. IndexedDB + Debounced HTTP Persistence (`crdtPersistence.ts`)

- **Instant Cold Start**: `initLocalPersistence()` hydrates offline state from IndexedDB immediately on boot.
- **Debounced Snapshot Sync**: Writes mark affected `dirtyRows` and coalesce uploads to `SyncHostAdapters.snapshot.pushSnapshot` using `DEFAULT_CRDT_DEBOUNCE_MS = 1500ms` and `DEFAULT_CRDT_MAX_WAIT_MS = 5000ms`.
- **Concurrency Guard**: HTTP `409 stale_epoch / stale_revision` responses invoke `onStaleRevision` so stale snapshots never overwrite newer authoritative state.
