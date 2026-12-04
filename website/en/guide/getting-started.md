# Getting Started & Installation

## 1. Installation

`prometheus-sync` only depends on `mqtt` and `tinybase` at runtime and never locks you into any UI or state management library:

```bash
npm install prometheus-sync mqtt tinybase
```

Import from the root entrypoint or granular subpaths (all shipped with full ESM `.js` bundles and TypeScript `.d.ts` declarations):

| Entrypoint | Use Case |
| :--- | :--- |
| `prometheus-sync` | Unified root export for all APIs and types |
| `prometheus-sync/sync` | `configureSyncNamespace`, `configureSyncHostAdapters`, `useSyncRoomRuntime`, wire protocol types |
| `prometheus-sync/webrtc` | `createWebRtcService`, `SignalingChannel`, host election, ICE/TURN, and self-healing |
| `prometheus-sync/crdt` | `getOrCreateEventCrdt`, persistence controller, WebRTC CRDT Hub, chunker, and HLC guard |
| `prometheus-sync/clock` | `CalibratedMonotonicClock`, clock anchor store, and RTT sync driver |
| `prometheus-sync/transport` | `DataChannelSender` dual-lane backpressure priority queue |
| `prometheus-sync/utils` | Crypto/signing primitives, diagnostic log collector, `safeJsonParse` |

---

## 2. Step 1: Isolate Your Namespace (Required)

For backward wire compatibility, `DEFAULT_SYNC_NAMESPACE_CONFIG` defaults to `'scoutingpro27'`. **Always call `configureSyncNamespace(...)` during app startup in new projects:**

```ts
import { configureSyncNamespace } from 'prometheus-sync/sync'

configureSyncNamespace('my-app-sync')
```

Passing `'my-app-sync'` automatically isolates all derived resources so apps never collide on public MQTT brokers or overwrite local storage:
- MQTT signaling topic prefix: `my-app-sync/signal`
- Room hash & crypto salts: `topicHashSuffix: '-my-app-sync'`, `pbkdf2Salt: 'my-app-sync'`, `hkdfSalt: 'my-app-sync-signaling'`
- DataChannel labels: `my-app-sync-data` / `my-app-sync-data-virtual`
- Persistence key prefixes: `my-app-sync_crdt_` (IndexedDB), `my-app-sync_clock_anchor_`, `my-app-sync_verified_sas_`, etc.

---

## 3. Step 2: Inject Host Adapters & Create a CRDT Handle

```ts
import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt
} from 'prometheus-sync'

configureSyncNamespace('my-app-sync')

configureSyncHostAdapters({
  platform: {
    // Prevent mobile phones/tablets from competing to become Host
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: () => () => {}
  }
})

// Create or reuse a room CRDT Handle (TinyBase MergeableStore + calibrated clock + persistence)
const handle = getOrCreateEventCrdt('room-101', {
  inviteCode: 'RM101A',
  enableIndexedDb: true,
  enableHttp: false // Enable with a snapshot adapter if using server-side snapshots
})

await handle.hydrateFromH2()
```

---

## 4. Step 3: Mount Room Runtime & Subscribe to Store Changes

In production apps, wire `useSyncRoomRuntime` to coordinate the WebRTC session lifecycle with the CRDT Synchronizer Hub, and project TinyBase `MergeableStore` table changes into your React / Vue / Svelte state:

<QuickstartWorkbench />

---

## 5. Production Integration Checklist

- **Did you exclude mobile devices from Host election?** Ensure `platform.isMobileDevice()` returns `true` on phones/tablets so backgrounding never drops the entire room.
- **Did you add domain message types to `blockedSignalingTypes`?** Prevent large application JSON frames from leaking onto the public MQTT signaling channel.
- **Did you handle `PENDING_VERIFICATION` UI?** Render the 6-digit SAS code in `onSasVerificationRequired` and call `rtc.confirmSas(peerId)` or `rtc.rejectSas(peerId)`.
- **Next steps**: Explore the [Full API Reference](/en/api) and [Host Adapters & Backend Contract](/en/guide/adapters).
