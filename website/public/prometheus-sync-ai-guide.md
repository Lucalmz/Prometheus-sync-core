# Prometheus Sync (`prometheus-sync`) — AI Integration Guide

> **Baseline:** `prometheus-sync@0.3.1`
> **License:** MIT
> **Repository:** `https://github.com/Lucalmz/Prometheus-sync-core`
> **Runtime Dependencies:** `mqtt`, `tinybase`
> **Purpose:** Drop this single Markdown document into any AI coding assistant to give it verified, up-to-date integration context for `prometheus-sync`.

---

## 1. What Prometheus Sync Is (and Is Not)

**Prometheus Sync** is a pure TypeScript, framework-agnostic (zero Vue / React / Pinia / Redux coupling) offline-first P2P WebRTC + TinyBase `MergeableStore` CRDT + Calibrated Monotonic Clock synchronization kernel SDK.

It is engineered for **Host-Star collaborative topologies**: one stationary desktop/non-mobile node acts as the authoritative **Host**, and mobile/desktop peers establish a single DataChannel to the Host for incremental CRDT fan-out (`Client A -> Host -> Client B`).

### What the kernel handles
- **Dual-stack signaling (`SignalingChannel`)**: Public MQTT WSS failover (`emqx`, `hivemq`, `mosquitto`) plus optional same-origin LAN WebSocket (`/ws/signal/{room}`), PBKDF2-HMAC-SHA256 topic-v2 hashing (`deriveSignalingTopicHash`), fail-closed HMAC-SHA256 signed envelopes, mandatory `nonce`/`timestamp`, and `NonceLruCache` replay protection.
- **Host election & Epoch fencing**: Deterministic UTF-16 code-point arbitration via `compareHostAuthority`, monotonic `hostEpoch` fencing (bounded by `MAX_VALID_HOST_EPOCH` and `MAX_UNVERIFIED_EPOCH_JUMP` on both Host and Client), ECDSA P-256 signed control frames (including immediate `host_discovery` / `host_probe` / tie-break heartbeats), full-signature enforcement against `&hp=` pin-stripping, retained `epoch_beacon`, Sybil-deduplicated witness clocks, and clean `HOST_LEAVING` departure.
- **ECDH + SAS trust gate**: P-256 ECDH key exchange, strict local-only SAS verification (remote `sas_verified` cannot self-approve; `sas_challenge` cannot overwrite local fingerprints), pre-PC Offer decryption/trust evaluation, and direction-tagged anti-replay AES-256-GCM `VirtualDataChannel` fallback with zero-drop hot cutback to native SCTP.
- **Calibrated monotonic clock**: Advances on `performance.now()` anchored by 3-sample min-RTT host calibration and bounded offline sleep compensation (`0..12h`) so skewed wall clocks cannot break CRDT LWW ordering.
- **TinyBase CRDT sync & persistence**: `16 KiB` UTF-8-safe chunking, inbound `hlcGuard` future-skew rejection, IndexedDB cold hydration, and debounced HTTP snapshots (`409 stale_epoch / stale_revision` aware).
- **Dual-lane backpressure (`DataChannelSender`)**: High-priority control lane (`PING`, `PONG`, `CLOCK_SYNC_*`, `FORCE_CLOCK_RESYNC`) preempts normal CRDT chunk traffic.

### Non-goals (owned by the host application)
- **No UI components or state stores**: Host projects TinyBase tables into React/Vue/Svelte/Pinia/etc.
- **No domain table schema**: SDK never assumes table names or column structures.
- **No business RBAC or record signing**: Per-record ECDSA verification, read-only table sanitization, and user auth live in the host app and backend.
- **Not full-mesh**: Mobile devices must return `true` from `platform.isMobileDevice()` so they do not compete to become Host.
- **Browser Web API assumptions**: Expects `RTCPeerConnection`, `crypto.subtle` (pure-JS SHA-256/HMAC/PBKDF2 fallbacks exist for insecure HTTP origins), `IndexedDB`, `localStorage`, and `performance.now()`.

---

## 2. Installation & Package Entrypoints

```bash
npm install prometheus-sync mqtt tinybase
```

All entrypoints ship ESM `.js` bundles and full `.d.ts` declarations:

| Import Path | Primary Purpose |
| :--- | :--- |
| `prometheus-sync` | Barrel export of all public APIs and types |
| `prometheus-sync/sync` | `configureSyncNamespace`, `configureSyncHostAdapters`, `useSyncRoomRuntime`, wire protocol types |
| `prometheus-sync/webrtc` | `createWebRtcService`, `SignalingChannel`, host election, `epochStore`, ICE/TURN, `VirtualDataChannel`, `setupSelfHealing` |
| `prometheus-sync/crdt` | `getOrCreateEventCrdt`, `migrateEventCrdtId`, `createCrdtPersistenceController`, `createWebRtcCrdtSynchronizerHub`, chunker, `hlcGuard` |
| `prometheus-sync/clock` | `CalibratedMonotonicClock`, `createClockSyncDriver`, `computeRobustWitnessMedian`, anchor helpers |
| `prometheus-sync/transport` | `DataChannelSender`, `BackpressureTimeoutError`, `SenderAbortedError` |
| `prometheus-sync/utils` | Crypto/HMAC/ECDH/ECDSA primitives, `NonceLruCache`, `safeJsonParse`, diagnostics logger |

---

## 3. Mandatory Startup Sequence

Always execute steps 1 and 2 once at application boot **before** creating any CRDT handle or WebRTC room.

### Step 1: Isolate your namespace
For backward wire compatibility, `DEFAULT_SYNC_NAMESPACE_CONFIG.namespace` defaults to `'scoutingpro27'`. **Always call `configureSyncNamespace(...)` in every new app** so public MQTT topics, crypto salts, DataChannel labels, and browser storage keys never collide.

```ts
import { configureSyncNamespace } from 'prometheus-sync/sync'

configureSyncNamespace('my-app-sync')
```

Derived fields generated automatically for `'my-app-sync'`:
- `clientIdPrefix`: `'my-app-sync'`
- `topicPrefix`: `'my-app-sync/signal'`
- `topicHashSuffix`: `'-my-app-sync'`
- `pbkdf2Salt`: `'my-app-sync'`
- `hkdfSalt`: `'my-app-sync-signaling'`
- `ecdhFallbackSeedPrefix`: `'my-app-sync-ecdh-fallback'`
- `dataChannelLabel`: `'my-app-sync-data'`
- `virtualDataChannelLabel`: `'my-app-sync-data-virtual'`
- `storageKeys`: `verifiedSasPrefix`, `epochPrefix`, `customBroker`, `activeBroker`, `disableTurn`, `deviceIdentity`, `crdtIdbPrefix`, `clockAnchorPrefix`, `authUser`

Other helpers: `createSyncNamespaceConfig(input?)`, `getSyncNamespaceConfig()`, `resetSyncNamespaceConfig()`.

### Step 2: Inject Host Adapters (8 Ports)
Call `configureSyncHostAdapters(partial)`. Omitted ports fall back to built-in in-memory / TOFU defaults.

```ts
import { configureSyncHostAdapters } from 'prometheus-sync/sync'

configureSyncHostAdapters({
  identity: {
    getIdentity: () => ({ userId: 'u-1', username: 'Alice', token: 'jwt-token' }),
    getAuthToken: () => 'jwt-token',
    getHandshakeTicket: async (roomCode, ecdhPublicKey) => null,
    verifyTicket: async (ticket, roomCode, ecdhPublicKey) => ({ valid: true }),
    verifyToken: async (token) => ({ valid: true, userId: 'u-1', username: 'Alice' })
  },
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: (hook) => () => {}
  },
  snapshot: {
    fetchSnapshot: async (roomId) => null,
    pushSnapshot: async (roomId, payload, options) => ({
      saved: true,
      hostEpoch: payload.hostEpoch,
      snapshotRevision: payload.snapshotRevision
    })
  }
})
```

All 8 ports in `SyncHostAdapters`:
1. **`identity` (`SyncIdentityAdapter`)**: `getIdentity()`, `getAuthToken()`, `getHandshakeTicket(roomCode, ecdhPublicKey)`, `verifyTicket(ticket, roomCode, ecdhPublicKey)`, `verifyToken(token)`, optional `authenticateCredentials(username, password)`.
2. **`snapshot` (`SyncSnapshotAdapter`)**: optional `fetchSnapshot(roomId)`, optional `pushSnapshot(roomId, payload, options?: { keepalive?: boolean })`. Default fallback hits relative `/api/events/${eventId}/crdt-state`.
3. **`platform` (`SyncPlatformAdapter`)**: `isMobileDevice()`, `isStaticCloudHost()`, optional `getNetworkInfo()`, `registerBeforeLogoutHook(hook) => unsubscribe`.
4. **`trust` (`SyncTrustAdapter`)**: `getOrCreateDeviceIdentity()`, `evaluatePeerKeyTrust(params)`, `savePeerTrustRecord(record)`. Returns `TRUSTED_MATCH`, `TOFU_FIRST_SEEN`, `KEY_ROTATION_ALERT`, or `MULTI_USER_DEVICE_SWITCH`.
5. **`notifications` (`SyncNotificationsAdapter`)**: optional `onDirectMessageReceived(msg)`.
6. **`records` (`SyncRecordsAdapter`)**: optional `persistSyncedRecords(records)` for legacy `SYNC_DATA` batches.
7. **`webrtc` (`SyncWebRtcAdapter`)**: optional `blockedSignalingTypes?: readonly string[]`, optional `customMessageHandlers?: WebRtcCustomMessageHandler[]`.
8. **`crdt` (`SyncCrdtAdapter`)**: optional `excludedDiffTables?: readonly string[]` (default `['member_identities']`).

Plugin registration helpers: `registerWebRtcMessageHandler(handler) => unregister`, `unregisterWebRtcMessageHandler(id)`, `getWebRtcMessageHandlers()`, `clearWebRtcMessageHandlerStates()`.

### Step 3: Create CRDT Handle & Wire Room Runtime

```ts
import {
  getOrCreateEventCrdt,
  useSyncRoomRuntime,
  type WebRtcService
} from 'prometheus-sync'

let currentRtc: WebRtcService | null = null
let crdtTrigger: ((peerId?: string) => Promise<boolean>) | null = null

const crdt = getOrCreateEventCrdt('room-101', {
  inviteCode: 'ABC123',
  enableIndexedDb: true,
  enableHttp: false
})
await crdt.hydrateFromH2()

crdt.store.addTableListener('items', () => {
  const table = crdt.store.getTable('items')
  // Project into React/Vue/Svelte state
})

const runtime = useSyncRoomRuntime({
  getRoomId: () => 'room-101',
  getRoomMetadata: () => ({ id: 'room-101', name: 'Field Room', inviteCode: 'ABC123', hostId: 'u-1' }),
  getIdentity: () => ({ userId: 'u-1', username: 'Alice', token: 'jwt' }),
  canActAsHost: () => !/Android|iPhone|iPad/i.test(navigator.userAgent),
  isRoomHost: () => true,
  isSessionConflictActive: () => false,
  isStandbyHost: () => false,
  getConnectionStatus: () => currentRtc?.getStatus() ?? 'offline',
  getCurrentRtcService: () => currentRtc,
  setCurrentRtcService: (rtc) => { currentRtc = rtc },
  setCrdtSyncTrigger: (fn) => { crdtTrigger = fn },
  events: {
    onSasVerificationRequired: (peer, fingerprint) => {
      // Display 6-digit fingerprint and call currentRtc?.confirmSas(peer.peerId) or rejectSas(...)
    },
    onCrdtFutureClockSkew: ({ senderPeerId }) => {
      console.warn('Future HLC rejected from', senderPeerId)
    }
  }
})

await runtime.attachCrdtHandle(crdt)
await runtime.setupRoom()
```

---

## 4. Verified API Reference Summary

### `prometheus-sync/sync`
- `useSyncRoomRuntime(options: SyncRoomRuntimeOptions): SyncRoomRuntime`
  - Methods: `setupRoom()`, `cleanupRoom()`, `handleBeforeUnload()`, `attachCrdtHandle(handle)`, `detachCrdtHandle()`, `migrateCrdtRoomId(oldId, newId, inviteCode, rehydrate)`, `handleStatusTransition(status, oldStatus)`, `handleConflictResolved()`, `triggerClientSyncPipeline()`, `getLastSyncPipelineTriggeredAt()`, `promoteWitnessMetadataIfNeeded(witness)`, `getActiveCrdtRoomId()`, `getCrdtHub()`, `getRtcService()`.
  - Hooks: `getExtraRtcCallbacks`, `sanitizeIncomingCrdtMessage`, `onCrdtFutureClockSkew`, `onCrdtPeerSyncSettled`.
- Core types:
  - `ConnectionStatus`: `'offline' | 'connecting' | 'waiting' | 'connected' | 'unstable' | 'degraded' | 'long_offline'`
  - `TransportType`: `'ipv6_p2p' | 'lan_p2p' | 'nat_p2p' | 'relay' | 'unknown'`
  - `SyncRoomMetadata`: `{ id, name, inviteCode, hostId, customTurnConfig?, hasCustomTurn? }`
  - `ALLOWED_SIGNAL_TYPES`: `offer`, `answer`, `candidate`, `host_hello`, `client_hello`, `host_probe`, `host_heartbeat`, `host_takeover`, `HOST_LEAVING`, `key_exchange`, `sas_challenge`, `sas_verified`, `sas_rejected`, `sas_retry`, `host_discovery`, `epoch_witness`, `epoch_superseded` (plus `epoch_beacon`).

### `prometheus-sync/webrtc`
- `createWebRtcService<TMeta, TRecord, TMessage>(callbacks): WebRtcService`
  - Lifecycle: `host(inviteCode, metadata?, hostUsername?, hostUserId?, preferredBroker?)`, `join(inviteCode, username?, userId?, preferredBroker?)`, `setEventMetadata(meta)`, `reconnectNow(forceFreshSignaling?)`, `disconnect()`.
  - Election: `takeoverHost()`, `isStandbyHost()`, `getCurrentHostSessionId()`, `getHostEpoch?.()`.
  - Security: `confirmSas(peerId?)`, `rejectSas(peerId?, reason?)`, `retrySas(peerId?)`, `getSasState(peerId?)`, `getSasFingerprint(peerId?)`, `isQuarantinedPeer?.(peerId)`.
  - Messaging: `sendMessage(msg, targetId?)`, `sendDirectMessage(msg)`, `pushRecords(records, targetId?)`, `ackRecords(recordIds, targetId?, stampedRecords?, rejectedRecordIds?)`, `requestSync(...)`.
  - Clock & diagnostics: `getCalibratedClock?.()`, `requestClockSync?.(forceReanchor?)`, `sendForceClockResync?.(targetId, reason?)`, `pingPeer?.(timeoutMs?)`, `getStatus()`, `getTransportInfo()`, `getScoutTransportInfo?.(userId)`, `getDataChannel()`, `isHostMode()`.
- Signaling & brokers: `SignalingChannel`, `BUILTIN_BROKERS` (`emqx`, `hivemq`, `mosquitto`), `resolveBrokerUrl(targetOrId?)`.
- Election & witness: `compareHostAuthority(a, b)`, `createHostElectionController(deps)`, `MAX_UNVERIFIED_EPOCH_JUMP`, `discoverRoomWitness(params)` (supports `expectedHostKeyFingerprint` and returns `signalingReachable`, `beaconOnly`, `hostSignatureVerified`, `hostKeyFingerprint`, `hostKeyMatchesPin`; requires signed Host frames to match pin).
- Epoch store: `MAX_VALID_HOST_EPOCH`, `getEpochWitnessRecord`, `getHighestSeenEpoch`, `saveEpochWitnessRecord`, `migrateEpochWitnessCode`, `extractRoomExtraMetadata`, `isPlaceholderEventId`, `isPlaceholderHostUserId`.
- Connectivity & self-healing: `setCustomTurnConfig`, `getCustomTurnConfig`, `getEffectiveTurnServers`, `buildIceConfiguration`, `shouldAllowTurnForAttempt`, `shouldForceRelayForAttempt`, `probePublicConnectivity`, `warmUpDoHStunIpv6`, `waitForDoHStunIpv6Bounded`, `probeLocalInterfaceIpv6`, `getCachedPhysicalAddresses`, `TURN_FALLBACK_ATTEMPT = 3`, `CONNECTION_TIMING`, `SILENT_UPGRADE`, `setupSelfHealing(options)`.
- Virtual tunnel: `VirtualDataChannel` (supports `direction: 'c2h' | 'h2c'`, `seq` sliding-window & IV replay protection via `validateIncomingFrame`), `tryDecryptVirtualFrame`.

### `prometheus-sync/crdt`
- `getOrCreateEventCrdt(eventId, opts?: CreateEventCrdtOptions): EventCrdtHandle`
  - Handle exposes: `{ eventId, inviteCode?, deviceId, store, clock, persistence, flushNow(opts?), hydrateFromH2(), setInviteCode(code), destroy() }`.
  - Options: `{ inviteCode?, deviceId?, getHostEpoch?, debounceMs?, maxWaitMs?, transport?, enableHttp?, enableIndexedDb? }`.
- Registry helpers: `getExistingEventCrdt`, `migrateEventCrdtId`, `setCrdtTransportActive`, `isCrdtTransportActive`, `flushAllCrdtToH2`, `disposeEventCrdt`, `setCrdtDeviceId`, `getCrdtDeviceId`.
- Persistence: `createCrdtPersistenceController(opts)`, `fetchCrdtState(eventId)`, `saveCrdtState(eventId, payload, options?)`, `defaultCrdtHttpTransport`.
  - Defaults: `DEFAULT_CRDT_DEBOUNCE_MS = 1500`, `DEFAULT_CRDT_MAX_WAIT_MS = 5000`.
- Hub & standalone: `createWebRtcCrdtSynchronizerHub(opts)`, `createStandaloneCrdtStore(...)`.
- Chunking & HLC guard:
  - `CRDT_MAX_FRAME_BYTES = 16384` (16 KiB), `CRDT_CHUNK_DATA_CHARS = 12288` (12 KiB), `MAX_CRDT_CHUNKS_PER_MSG = 512`, `MAX_CRDT_PENDING_MESSAGES = 64`, `MAX_CRDT_TOTAL_BYTES = 16777216`
  - `measureUtf8Bytes`, `encodeCrdtSyncFrames`, `createCrdtChunkReassembler(ttlMs = 30_000)` (`peerScope`-isolated reassembly with strict integer bounds)
  - `scanStampNode`, `scanMergeableContent`, `scanSyncMessageBody`, `extractMaxHlcPtFromSnapshot`

### `prometheus-sync/clock`
- `CalibratedMonotonicClock`
- Constants: `MAX_CLOCK_SKEW_MS = 300_000` (5 min), `WITNESS_CLUSTER_WINDOW_MS = 300_000` (5 min), `MAX_OFFLINE_WALL_COMPENSATION_MS = 43_200_000` (12 h), `MAX_SINGLE_WITNESS_JUMP_MS = 2_592_000_000` (30 d).
- Functions: `getCalibratedClockForEvent(eventId, env?)`, `releaseCalibratedClock(eventId)`, `clearAllCalibratedClocks()`, `migrateClockAnchor(oldEventId, newEventId)`, `computeRobustWitnessMedian(witnessPts, referenceNowMs)`, `createClockSyncDriver(opts)`.

### `prometheus-sync/transport`
- `DataChannelSender(dc, onCongestion?)`
  - Methods: `enqueueSend(payload, options?: { priority?: 'high' | 'normal' })`, `enqueueSendQuiet(payload, label?, options?)`, `abort(reason?)`, `getChannel()`, `getQueueLength()`, `isAborted()`.
  - Watermarks: `BUFFER_HIGH_WATERMARK = 32768`, `BUFFER_LOW_WATERMARK = 16384`, `MAX_PAYLOAD_SIZE = 65536`, `MAX_BACKPRESSURE_TIMEOUT = 5000`.
- Errors: `BackpressureTimeoutError`, `SenderAbortedError`.

### `prometheus-sync/utils`
- Crypto & replay: `NonceLruCache`, `globalNonceCache`, `generateNonce`, `hasSubtleCrypto`, `sha256Hex`, `deriveHmacKey`, `deriveSignalingTopicHash` (Wire Protocol v2 PBKDF2-HMAC topic derivation), `signSignalingPayload`, `verifySignalingPayload` (fail-closed), `pureJsSha256Bytes`, `pureJsSha256`, `pureJsHmacSha256Bytes`, `pureJsPbkdf2Sha256`.
- ECDH / AES-GCM / SAS: `generateEcdhKeyPair`, `exportEcdhPublicKey`, `importEcdhPublicKey`, `deriveSharedAesKey`, `encryptSignalingData`, `decryptSignalingData`, `computeSecurityFingerprint`.
- ECDSA & Host authority signing: `generateEcdsaKeyPair`, `exportEcdsaPublicKey`, `importEcdsaPublicKey`, `signDataEcdsa`, `verifyDataEcdsa`, `computeHostKeyFingerprint`, `buildHostAuthorityCanonicalPayload`, `signHostAuthorityPayload`, `verifyHostAuthorityPayload`.
- Logging & JSON: `createLogger(tag)`, `setDiagnosticsEnabled(enabled)`, `setDiagnosticsAppName(name)`, `diagnosticLogs`, `clearDiagnosticLogs()`, `exportDiagnosticReport(extraContext?)`, `safeJsonParse<T>(raw, guard?)`.

---

## 5. Optional Host Backend Contract (3 Endpoints)

Pure client-side offline collaboration requires **zero backend code**. For production auth, anti-tampering, cold backup, and zero-internet LAN rooms, implement these 3 lightweight endpoints:

1. **LAN WebSocket Signaling Relay (`WS /ws/signal/{room}`)**: Stateless text frame broadcast to every other active client in `{room}`. The server does not decrypt or parse envelopes.
2. **Handshake Ticket Issue & Verify**: Issue a short-lived signed ticket binding `userId`, `roomId`, and `sha256Hex(ecdhPublicKey)`. Verify peer tickets inside `identity.verifyTicket`.
3. **CRDT Snapshot Store (`GET / PUT`)**: Persist TinyBase `[tablesStamp, valuesStamp]` with `hostEpoch` and `snapshotRevision`. Reject stale writes with HTTP `409` and `{ saved: false, stale: true, error: 'stale_epoch' | 'stale_revision', hostEpoch, snapshotRevision }`.

---

## 6. Common LLM Integration Mistakes to Avoid

1. **Forgetting `configureSyncNamespace(...)`**: Leaving the default `'scoutingpro27'` namespace causes topic collisions and shared storage keys with existing apps.
2. **Allowing phones/tablets to become Host**: Always return `true` from `platform.isMobileDevice()` on mobile devices; backgrounded tabs drop the room.
3. **Sending unchunked CRDT payloads over DataChannel**: Always use `encodeCrdtSyncFrames` / `createWebRtcCrdtSynchronizerHub` instead of bypassing `MAX_PAYLOAD_SIZE` (`64 KiB`).
4. **Ignoring `onSasVerificationRequired`**: Peers in `PENDING_VERIFICATION` are intentionally quarantined; surface the 6-digit SAS code and call `confirmSas(peerId)` or `rejectSas(peerId)`.
5. **Assuming the SDK enforces business permissions**: Put record-level ECDSA validation and read-only table rules inside `sanitizeIncomingCrdtMessage` and your host backend.
6. **Using wrong symbol names**: Use `encodeCrdtSyncFrames` (not `splitPayloadIntoChunks`), `createHostElectionController` (not `createHostElection`), `createWebRtcCrdtSynchronizerHub` (not `createWebRtcCrdtSynchronizer`), and `DataChannelSender.enqueueSend(payload, { priority: 'high' })` (not `sendHighPriority`).
