# Dual-Stack Signaling, Host Election & Trust Gates

## 1. Dual-Stack Encrypted Signaling (`SignalingChannel`)

1. **Public MQTT Failover + LAN WebSocket Dual-Send**:
   - Built-in public WSS broker failover list: `emqx` (`wss://broker.emqx.io:8084/mqtt`) → `hivemq` (`wss://broker.hivemq.com:8884/mqtt`) → `mosquitto` (`wss://test.mosquitto.org:8081/mqtt`).
   - In LAN or offline-capable setups (`lan`), a same-origin `/ws/signal/{room}` WebSocket bridge runs alongside MQTT for 180ms SUBACK fallback and zero-internet local rooms.
2. **Envelope Signing & Replay Protection**:
   - Topics derive from `sha256Hex(room + topicHashSuffix)` and signaling keys derive from PBKDF2-SHA256 (100,000 iterations).
   - Every signaling envelope carries `sender`, `timestamp`, `nonce`, and an HMAC-SHA256 `signature`, verified against `NonceLruCache(5000, ±15min)`.
   - **Isolation**: `ALLOWED_SIGNAL_TYPES` whitelists valid signaling frame types, paired with `SyncHostAdapters.webrtc.blockedSignalingTypes` to prevent business packets from leaking onto MQTT.

---

## 2. Host Election & Epoch Fencing (`hostElection` / `epochStore`)

<ProtocolSimulator />

- **Startup Probe Window**: Desktop candidates wait through a `1500ms` probe window (`host_probe` + `host_discovery`) and inspect MQTT retained `epoch_beacon` frames alongside local `epochStore` records.
- **Total-Order Comparator (`compareHostAuthority`)**:
  1. Higher `hostEpoch` wins;
  2. On tie, lexicographically smaller `hostSessionId` wins;
  3. On tie, lexicographically smaller `deviceId` wins.
- **Graceful Departure (`HOST_LEAVING`)**: An intentionally exiting Host broadcasts `HOST_LEAVING` so clients transition cleanly and invoke `onActiveHostLeft` immediately instead of waiting for heartbeat timeouts.

---

## 3. ECDH + SAS Trust Gate

- During peer setup, nodes exchange P-256 ECDH public keys and verify optional backend tickets (`getHandshakeTicket` / `verifyTicket`).
- Unrecognized peers or unexpected key rotations enter `PENDING_VERIFICATION`:
  - **Strict Isolation**: Inbound and outbound business payloads are quarantined inside `messageDispatcher` and `offlineQueue` without firing business callbacks or leaking local data.
  - Once users compare the 6-digit SAS fingerprint and call `confirmSas(peerId)`, queued frames flush immediately; `rejectSas(peerId)` drops the peer at once.

---

## 4. Adaptive Heartbeat & Self-Healing (`clientHeartbeat` / `selfHealing`)

- **Adaptive Ping Timeout**: Native DataChannel timeouts scale dynamically with observed RTT: `clamp(round(rttMs * 4 + 1200), 1800, 4500)` ms (`3500ms` for virtual tunnels).
- **Drain Protection Against False Disconnects**: While bulk snapshots are actively draining (`bufferedAmount` or queue depth dropping via `madeDrainProgress`), missed pings cap at `HEARTBEAT_DEGRADE_MISSES (2)` instead of tripping the `heartbeat_timeout (8)` reconnect fuse.
- **Gentle Self-Healing (`selfHealing.ts`)**: Browser `online` and `visibilitychange` events are guarded by `THROTTLE_MS = 1200` and `RESUME_DEBOUNCE_MS = 500` to avoid tearing down healthy P2P sessions during brief background switches.
