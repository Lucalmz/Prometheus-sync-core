# `prometheus-sync` API & Architecture Reference

> **Baseline Version**: `prometheus-sync@0.1.1`  
> **Repository**: [`Lucalmz/Prometheus-sync-core`](https://github.com/Lucalmz/Prometheus-sync-core) · **Full Chinese Spec**: [`API.md`](https://github.com/Lucalmz/Prometheus-sync-core/blob/main/API.md)

---

## 0. Positioning & Non-Goals

### What It Is
**Prometheus Sync** is a **pure TypeScript, framework-agnostic** (zero Vue / React / Pinia / Redux coupling) offline-first P2P + CRDT synchronization kernel SDK tailored for **Host-Star collaborative topologies** (e.g., tournament scouting, field data collection, LAN/weak-network workspaces):

1. **Dual-Stack Signaling**: Public MQTT failover (`EMQX` / `HiveMQ` / `Mosquitto`) + LAN WebSocket (`/ws/signal/{room}`) with PBKDF2 + HMAC-SHA256 envelopes and `NonceLruCache`.
2. **Deterministic Election & Epoch Fencing**: `compareHostAuthority` total-order arbitration, monotonic `hostEpoch` fencing, retained `epoch_beacon`, and `HOST_LEAVING` clean departure.
3. **Zero-Trust Gate & Virtual Tunnel**: P-256 ECDH + SAS manual verification gate, ICE candidate optimization, and AES-256-GCM `VirtualDataChannel` fallback with `startDrain` hot cutback.
4. **Calibrated Monotonic Clock**: `performance.now()` monotonic progression + Host RTT sync so skewed device wall clocks never break CRDT LWW ordering.
5. **TinyBase `MergeableStore` CRDT + Persistence**: 16 KiB safe chunking, inbound `hlcGuard`, IndexedDB hydration, and debounced HTTP snapshots (`409 stale_epoch / stale_revision` aware).
6. **Dual-Lane Backpressure**: `DataChannelSender` ensures high-priority control frames preempt bulk CRDT payload chunks.

### Non-Goals (Left to Host)
- **No UI Components or State Stores**: Never dictates Vue, React, Pinia, or CSS frameworks.
- **No Domain Table Schemas**: Host owns TinyBase table/column definitions and projections.
- **No Business Signing or RBAC**: Record-level ECDSA signing, read-only table sanitization, and backend auth live in the host app.
- **Host-Star (Not Full Mesh)**: Only stationary/desktop devices run as active Host; mobile peers connect in star topology.

---

## 1. Package Entrypoints

| Entrypoint | Primary Exports |
| :--- | :--- |
| `prometheus-sync` | Unified barrel export of all modules & types |
| `prometheus-sync/sync` | `configureSyncNamespace`, `getSyncNamespaceConfig`, `configureSyncHostAdapters`, `useSyncRoomRuntime`, `DEFAULT_SYNC_NAMESPACE_CONFIG` |
| `prometheus-sync/webrtc` | `createWebRtcService`, `SignalingChannel`, `compareHostAuthority`, `createHostElection`, `createEpochStore`, `createVirtualDataChannel`, `registerWebRtcMessageHandler` |
| `prometheus-sync/crdt` | `getOrCreateEventCrdt`, `disposeEventCrdt`, `createCrdtPersistenceController`, `createWebRtcCrdtSynchronizer`, `splitPayloadIntoChunks`, `createCrdtChunkReassembler`, `scanSyncMessageBody` |
| `prometheus-sync/clock` | `CalibratedMonotonicClock`, `createClockSyncDriver`, `computeRobustWitnessMedian` |
| `prometheus-sync/transport` | `DataChannelSender` |
| `prometheus-sync/utils` | Crypto/HMAC helpers, `NonceLruCache`, `safeJsonParse`, diagnostics collector |

---

## 2. Core Configuration APIs (`prometheus-sync/sync`)

### `configureSyncNamespace(namespaceOrConfig)`
Must be called at startup before creating CRDT handles or WebRTC rooms so MQTT topics, DataChannel labels, crypto salts, and IndexedDB/localStorage keys are isolated:

```ts
import { configureSyncNamespace } from 'prometheus-sync/sync'

configureSyncNamespace('my-app-sync')
// or pass explicit overrides:
configureSyncNamespace({
  namespace: 'my-app-sync',
  topicPrefix: 'my-app-sync/signal',
  dataChannelLabel: 'my-app-sync-data'
})
```

### `configureSyncHostAdapters(adapters)`
Injects any subset of the 8 host ports (`identity`, `snapshot`, `platform`, `trust`, `notifications`, `records`, `webrtc`, `crdt`):

```ts
import { configureSyncHostAdapters } from 'prometheus-sync/sync'

configureSyncHostAdapters({
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: () => () => {}
  }
})
```

### `useSyncRoomRuntime(options)`
Framework-agnostic controller managing room join, WebRTC peer setup, SAS verification hooks, clock calibration, and TinyBase `MergeableStore` CRDT synchronization lifecycle (`start()`, `stop()`, `getState()`, `subscribe()`).

---

## 3. CRDT & Clock APIs (`prometheus-sync/crdt`, `prometheus-sync/clock`)

- `getOrCreateEventCrdt(roomId, options)`: Returns a cached or new handle exposing `{ store, clock, persistence, hydrateFromH2(), dispose() }`.
- `splitPayloadIntoChunks(payload, options)` / `createCrdtChunkReassembler(ttlMs)`: Splits serialized CRDT frames safely under `16 KiB` (`12 KiB` UTF-8 chunks) and reassembles out-of-order deliveries.
- `scanSyncMessageBody(body, calibratedNow, maxSkewMs)`: Guards against inbound HLC physical timestamps exceeding `MAX_CLOCK_SKEW_MS` (`300_000` ms).
- `CalibratedMonotonicClock`: Exposes `now()`, `anchor(hostTimeMs, rttMs)`, and `getCalibrationStatus()`.

---

## 4. Transport & WebRTC APIs (`prometheus-sync/transport`, `prometheus-sync/webrtc`)

- `DataChannelSender`: Dual-lane sender (`sendHighPriority(msg)` / `send(msg)`) enforcing `BUFFER_HIGH_WATERMARK = 32 KiB`, `BUFFER_LOW_WATERMARK = 16 KiB`, and `MAX_BACKPRESSURE_TIMEOUT = 5000ms`.
- `registerWebRtcMessageHandler(handler)` / `unregister`: Registers custom DataChannel message plugins without modifying SDK source.
- `compareHostAuthority(a, b)`: Total-order comparator (`hostEpoch` desc → `hostSessionId` asc → `deviceId` asc).

For complete TypeScript interface signatures and error codes, inspect the bundled `.d.ts` declarations or [API.md](https://github.com/Lucalmz/Prometheus-sync-core/blob/main/API.md).
