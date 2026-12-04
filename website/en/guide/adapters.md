# Host Adapters & Backend Contract

`prometheus-sync` decouples synchronization mechanics from domain business logic through `SyncHostAdapters` (8 pluggable ports). Inject only the ports you customize—everything else falls back to built-in in-memory / TOFU defaults.

---

## 1. Overview of All 8 Host Ports

| Port | Key Methods / Fields | Default Fallback | Production Recommendation |
| :--- | :--- | :--- | :--- |
| **`identity`** | `getIdentity`, `getAuthToken`, `getHandshakeTicket`, `verifyTicket`, `verifyToken`, `authenticateCredentials` | Reads `localStorage[storageKeys.authUser]`; ticket verification fails | Connect your JWT session and WebRTC handshake ticket API |
| **`snapshot`** | `fetchSnapshot(roomId)`, `pushSnapshot(roomId, payload, options)` | Relative `GET/PUT /api/events/{eventId}/crdt-state` | **Strongly recommended** to align routes, auth headers, and 409 handling |
| **`platform`** | `isMobileDevice`, `isStaticCloudHost`, `getNetworkInfo`, `registerBeforeLogoutHook` | `isMobileDevice() => false` | Accurately report mobile devices and flush CRDT state before logout |
| **`trust`** | `getOrCreateDeviceIdentity`, `evaluatePeerKeyTrust`, `savePeerTrustRecord` | In-memory TOFU (resets on reload) | Persist trust records in IndexedDB to avoid repeated SAS prompts |
| **`notifications`** | `onDirectMessageReceived` | No-op | Hook into your global toast / inbox UI |
| **`records`** | `persistSyncedRecords` | No-op | Optional Host-side DB persistence for legacy `SYNC_DATA` batches |
| **`webrtc`** | `blockedSignalingTypes`, `customMessageHandlers` | Blocks core control frames | Register custom DataChannel plugins and block them from MQTT |
| **`crdt`** | `excludedDiffTables` | Excludes `['member_identities']` | List system tables that should only sync via snapshots, not diffs |

---

## 2. Minimal Backend Contract

For pure client-side offline collaboration (public MQTT + IndexedDB), **zero backend code is required**. For production deployments with authentication, anti-tampering, cold database backup, and zero-internet LAN sync, implement **3 lightweight endpoints**:

### 2.1 LAN WebSocket Signaling Relay
- **Endpoint**: `WS /ws/signal/{room}`
- **Behavior**: Stateless text frame broadcast—forward any incoming text frame to all other active connections in the same `{room}`.
- **Security**: The backend does **not** need to parse or verify the inner envelope; `SignalingChannel` already enforces PBKDF2 + HMAC-SHA256 signatures and `NonceLruCache`.

### 2.2 WebRTC Handshake Ticket Issue & Verify
- **Issue**: Verify user session and room membership, then mint a short-lived JWT (e.g., 180s TTL) binding `userId`, `roomId`, and `sha256Hex(ecdhPublicKey)`.
- **Verify**: Validate the JWT and match the peer's `ecdhPublicKey` fingerprint and room scope, returning `{ valid: true, userId, username, eventId }` or `{ valid: false, error }`.

### 2.3 CRDT Snapshot Read/Write (Optimistic Concurrency)
- **`fetchSnapshot` (`GET`)**: Return `{ exists, eventId, hostEpoch, snapshotRevision, snapshot, updatedAt }`.
- **`pushSnapshot` (`PUT`)**: Accept `{ hostEpoch, snapshotRevision, snapshot, dirtyRows, fullProjection }`:
  - Check `hostEpoch` and `snapshotRevision`; if stale against persisted state, respond with **HTTP `409`** and `{ saved: false, stale: true, error: 'stale_epoch' | 'stale_revision', hostEpoch, snapshotRevision }`.
  - **Security Rule**: Enforce that only the authoritative room Host may advance `hostEpoch`, and sanitize read-only tables or third-party signed rows on the server.

---

## 3. Registering a Custom DataChannel Plugin

Extend the wire protocol without modifying `prometheus-sync` internals via `registerWebRtcMessageHandler`:

```ts
import { registerWebRtcMessageHandler, type WebRtcCustomMessageHandler } from 'prometheus-sync'

const whiteboardPlugin: WebRtcCustomMessageHandler = {
  id: 'whiteboard-strokes',
  canHandle: (type) => type === 'WB_STROKE_DELTA',
  handle: async (ctx, msg, senderId) => {
    if (ctx.isHostMode()) {
      await ctx.sendMessage(msg) // omit targetId to broadcast
    }
    ctx.callbacks.onCustomMessage?.(msg, senderId)
    return true
  }
}

registerWebRtcMessageHandler(whiteboardPlugin)
```
