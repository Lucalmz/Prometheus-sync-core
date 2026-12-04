# 双栈信令、主备选举与安全门禁

## 1. 双栈加密信令 (`SignalingChannel`)

1. **公网 MQTT Failover + 局域网 WebSocket 双发**：
   - 内置公共 WSS Broker 容灾列表：`emqx` (`wss://broker.emqx.io:8084/mqtt`) → `hivemq` (`wss://broker.hivemq.com:8884/mqtt`) → `mosquitto` (`wss://test.mosquitto.org:8081/mqtt`)。
   - 在局域网可用或纯离线模式（`lan`）下，伴随挂载同源 `/ws/signal/{room}` WebSocket 桥，实现 180ms SUBACK 兜底与断外网仍可局域网组网。
2. **信令签名与防重放**：
   - Topic 派生自 `sha256Hex(room + topicHashSuffix)`；信令密钥通过 PBKDF2-SHA256（100,000 次迭代）派生。
   - 每条普通信令注入 `sender`、`timestamp`、`nonce` 与 HMAC-SHA256 `signature`；接收端经 `NonceLruCache(5000, ±15min)` 拦截重放攻击。
   - **安全隔离**：`ALLOWED_SIGNAL_TYPES` 显式白名单限制可通过信令频道的消息类型，并结合 `SyncHostAdapters.webrtc.blockedSignalingTypes` 阻断业务包泄露。

---

## 2. 主备选举与 Epoch Fencing (`hostElection` / `epochStore`)

<ProtocolSimulator />

- **启动探测窗**：桌面候选主机进入房间时先等待 `1500ms` 探测窗（`host_probe` + `host_discovery`），并读取 MQTT Retained 保留信标 `epoch_beacon` 与本地 `epochStore` 见证记录。
- **全序比较器 (`compareHostAuthority`)**：
  1. 首先比较 `hostEpoch`（数值更大者胜）；
  2. 平局时比较 `hostSessionId` 字典序（更小者先占胜）；
  3. 仍平局则比较 `deviceId` 字典序（更小者胜）。
- **优雅退场 (`HOST_LEAVING`)**：Host 主动退出或刷新页面时广播 `HOST_LEAVING`，使在线 Client 立即进入干净离线态并触发 `onActiveHostLeft`，避免盲等心跳超时。

---

## 3. ECDH + SAS 信任门禁

- 双方连接建立时先通过信令通道交换 P-256 ECDH 公钥，若有后端则同步校验证书票据（`getHandshakeTicket` / `verifyTicket`）。
- 首次相遇或公钥轮换异常的对端进入 `PENDING_VERIFICATION` 状态：
  - **严格门禁**：所有入站/出站业务帧全部在 `messageDispatcher` 与 `offlineQueue` 层被挂起隔离，不触发任何业务回调，也不会外泄本地数据。
  - 用户核对 6 位 SAS 指纹并调用 `confirmSas(peerId)` 后立即解锁并刷出排队帧；调用 `rejectSas` 则立刻切断连接。

---

## 4. 自适应心跳与网络自愈 (`clientHeartbeat` / `selfHealing`)

- **自适应 Ping 超时**：原生通道单次心跳超时根据观测到的 RTT 动态缩放：`clamp(round(rttMs * 4 + 1200), 1800, 4500)` ms（虚拟隧道使用 `3500ms`）。
- **排水保护防假断**：如果 `DataChannel` 在大包传输期间正发生前向排空（`bufferedAmount` 或队列长度持续下降 `madeDrainProgress`），连续未回包计数封顶于 `HEARTBEAT_DEGRADE_MISSES (2)`，防止误触发 `heartbeat_timeout (8)` 重建。
- **温和自愈 (`selfHealing.ts`)**：浏览器 `online` / `visibilitychange` 事件受 `THROTTLE_MS = 1200` 与 `RESUME_DEBOUNCE_MS = 500` 保护，避免切后台瞬间把已建立的 P2P 房间暴力拆毁。
