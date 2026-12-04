# Building a Scouting / Field App from Scratch

If you are building a tournament scouting or offline field-collaboration app on top of `prometheus-sync`, use this layered layout and schedule breakdown as your blueprint.

---

## 1. What the Kernel Saves You

Writing a field-hardened P2P + CRDT sync engine from scratch—covering STUN/TURN, symmetric NATs, UDP-blocked virtual tunnels, tablet clock-skew protection, SCTP backpressure starvation, and Host split-brain fencing—typically takes **4–6 weeks** of high-risk low-level engineering.

`prometheus-sync` encapsulates all of that so your team focuses purely on **host glue + domain schema + product UI**.

---

## 2. Recommended Project Structure

```text
my-scouting-app/
├── frontend/
│   ├── src/
│   │   ├── sync/                 # Host sync adapter layer
│   │   │   ├── setupSync.ts      # configureSyncNamespace + configureSyncHostAdapters
│   │   │   ├── crdtSchema.ts     # Your TinyBase tables (e.g. match_records, pit_records)
│   │   │   ├── storeBridge.ts    # Bidirectional TinyBase <-> React/Vue store bridge
│   │   │   └── roomRuntime.ts    # Wraps useSyncRoomRuntime for UI reactive state
│   │   ├── stores/               # Frontend domain state
│   │   └── views/                # Login, QR room join, SAS verification modal, forms
└── backend/                      # Optional (omit for pure offline PWA mode)
    ├── auth & rooms              # JWT login & invite-code room management
    ├── ws/signal/{room}          # Lightweight WebSocket room text relay
    ├── webrtc/ticket             # Handshake ticket mint & verify
    └── crdt-state                # Snapshot persistence + 409 stale_epoch/revision guard
```

---

## 3. Effort Estimation (1 Full-Stack Engineer)

### Tier A: Field-Ready MVP ("Collect + Merge + Export" in ~**1.5–2 Weeks / 8–12 Person-Days**)
- **Minimal Backend (2–3 days)**: User auth, room invite codes, `WS /ws/signal/{room}` relay, ticket API, and JSON snapshot endpoint (0 days for pure offline PWA).
- **Sync Adapter Layer (2–3 days)**: Define 2–3 core TinyBase tables, wire `SyncHostAdapters`, and connect `storeBridge` + `useSyncRoomRuntime`.
- **Core UI (4–6 days)**: Login / QR join flow, connection & SAS verification modal, seasonal scouting form, local list, and CSV export.

### Tier B: Production Suite Comparable to `ScoutingPro27` (+**3–5 Weeks**)
- **Authoritative Server Projection & Permissions (4–6 days)**: Host-only tables, ECDSA record signature verification, relational DB projections.
- **Dynamic Form & Formula Engine (5–7 days)**: Custom field builder, safe expression parser, cycle detection.
- **Official API Sync & Analytics (4–6 days)**: Match schedule / team roster import (TBA / FTC Events), OPR / EPA metrics, alliance simulation.
- **Weak-Network Multi-Device E2E (4–6 days)**: Desktop Host + multiple mobile peers under hotspot throttling, packet loss, and asset chunking.
