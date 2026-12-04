# Layered Architecture & Boundaries

## 1. Four-Layer Architecture

`prometheus-sync` strictly follows **Ports & Adapters (Hexagonal Architecture)** and unidirectional dependency rules—lower layers never depend on domain logic or UI frameworks:

<PrometheusHeroVisual />

| Layer | Responsibility Boundary | Source Directory |
| :--- | :--- | :--- |
| **Host Layer (External)** | UI components, store bindings, domain schemas, backend endpoints | Host project (e.g., `ScoutingPro27/services/scoutingSync/`) |
| **L4 · Runtime & Ports** | Namespace isolation, `SyncHostAdapters` injection, room & CRDT lifecycle | `src/sync/` |
| **L3 · State & Clock** | TinyBase `MergeableStore`, IndexedDB + debounced HTTP persistence, calibrated clock, HLC guard | `src/crdt/`, `src/clock/` |
| **L2 · Transport & Security** | Peer manager, ECDH + SAS trust gate, dual-lane backpressure queue, AES-GCM virtual tunnel | `src/webrtc/peerManager.ts`, `src/transport/` |
| **L1 · Signaling & Arbitration** | MQTT failover + LAN WS dual-stack signaling, Epoch fencing, `compareHostAuthority` | `src/webrtc/signaling.ts`, `hostElection.ts`, `epochStore.ts` |

---

## 2. Core Design Tradeoffs

1. **Why Host-Star Topology instead of Full Mesh?**
   - In tournament environments, one stationary desktop/laptop is dramatically more stable than 6–12 phones trying to maintain a full mesh. Under Host-Star, each mobile device keeps **1** DataChannel open, reducing battery drain and NAT traversal failures.
   - TinyBase `CustomSynchronizer` fan-out (`Client A -> Host -> Client B`) guarantees zero echo loops by construction.
2. **Why Are Mobile Devices Forbidden from Acting as Host?**
   - Mobile browsers aggressively suspend timers and WebRTC sockets when backgrounded or screen-locked. `platform.isMobileDevice()` restricts Host candidacy to desktop/stationary nodes.
3. **Why Keep `VirtualDataChannel`?**
   - Campus, venue, and corporate Wi-Fi frequently block UDP without providing usable TURN relays. Falling back seamlessly to an AES-256-GCM encrypted tunnel over signaling keeps teams operational, then `startDrain(5000, 1000)` upgrades silently back to native SCTP once UDP recovers.
4. **Why Enforce `SyncNamespaceConfig`?**
   - Prevents separate apps built on `prometheus-sync` from accidentally cross-talking on shared public MQTT brokers or colliding on `localStorage`/`IndexedDB` keys.
