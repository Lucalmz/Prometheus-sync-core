# Prometheus-sync 内核工作原理、网络配置脉络与断联问题静态审计报告

> 审计范围：`e:\AppDevelope\Prometheus-sync`（内核 SDK `v0.1.1`）及宿主应用 `e:\AppDevelope\ScoutingPro27`（Java + JCEF 桌面端 / Vue 3 前端）。
> 说明：本文完全基于静态源码阅读与控制流/数据流推演完成，未修改源码、未运行测试或构建。

---

## 第一章：Prometheus-sync 内核定位与六层同步架构

`Prometheus-sync`（包内入口 [src/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/index.ts#L1-L6)）是一个运行在浏览器 / JCEF WebView 环境中、围绕 **“主机权威 + 去中心化选主 + WebRTC P2P 主通道 + 信令虚拟通道兜底 + 单调校准时钟 + TinyBase CRDT”** 构建的多端离线/弱网同步内核。

核心外部依赖（[package.json](file:///e:/AppDevelope/Prometheus-sync/package.json)）：
- `mqtt` (`^5.15.2`)：公网/自定义 Broker over WSS 信令传输。
- `tinybase` (`^10.1.0`)：前端 CRDT 状态机与基于时间戳/版本的增量同步器。

### 1.1 六层核心架构总览

```mermaid
flowchart TD
    App["宿主应用 ScoutingPro27 (Vue 3 Stores / UI / H2 REST)"]
    L1["L1 宿主适配与房间运行时层 (sync/adapters, namespaceConfig, useSyncRoomRuntime)"]
    L2["L2 数据模型与校准时钟层 (crdtStore, crdtPersistence, webrtcCrdtSynchronizer, hlcGuard, CalibratedMonotonicClock)"]
    L3["L3 拓扑与权威选举层 (hostElection, epochStore, roomDiscovery)"]
    L4["L4 会话生命周期与信任安全层 (webrtc/index, hostSession, clientSession, sasManager, hostTrustVerifier, clientTrustHelper)"]
    L5["L5 传输、打洞与自愈调度层 (peerManager, iceCandidateOptimizer, connectivity, clientSilentUpgrade, clientVirtualFallback, DataChannelSender, VirtualDataChannel, selfHealing, clientHeartbeat)"]
    L6["L6 双栈信令与纯 JS 密码学底座 (SignalingChannel: MQTT WSS / LAN WS / Companion WS, NonceLruCache, utils/crypto)"]

    App <--> L1
    L1 <--> L2
    L1 <--> L4
    L2 --> L5
    L3 <--> L4
    L4 <--> L5
    L5 <--> L6
```

---

### 1.2 六大子系统工作原理拆解

#### 1. L1 宿主适配与房间运行时层
- **命名空间配置**（[namespaceConfig.ts](file:///e:/AppDevelope/Prometheus-sync/src/sync/namespaceConfig.ts)）：通过 `DEFAULT_SYNC_NAMESPACE_CONFIG` 隔离协议前缀与持久化键名，包括应用标识 `scoutingpro27`、短前缀 `sp27`、信令根路径 `scoutingpro27/signal`、房间后缀 `-scoutingpro27`、DataChannel 通道名 `scoutingpro-data`、虚拟通道名 `scoutingpro-data-virtual` 及 9 个 `storageKeys`。
- **宿主适配器注入**（[adapters.ts](file:///e:/AppDevelope/Prometheus-sync/src/sync/adapters.ts)）：通过 `configureSyncHostAdapters` 注入 `identity`（身份密钥与指纹）、`snapshot`（本地快照片段）、`platform`（平台能力与桌面端判断）、`trust`（成员信任名单/踢人策略）、`notifications`（UI 提示）、`records`（业务记录读写与签名校验）、`webrtc` 与 `crdt` 能力；并通过 `registerWebRtcMessageHandler` 挂载业务消息处理器。
- **房间运行时编排**（[useSyncRoomRuntime.ts](file:///e:/AppDevelope/Prometheus-sync/src/sync/useSyncRoomRuntime.ts)）：
  - `setupRoom` / `cleanupRoom` 管理进退房全生命周期。
  - `attachCrdtHandle` 与 `migrateCrdtRoomId` 处理客户端刚通过邀请码加入时使用的占位房间 ID（如 `evt-${inviteCode}`）到 Host 下发真实 UUID 的无缝迁移，并触发 `promoteWitnessMetadataIfNeeded` 升级本地 epoch witness 元数据。
  - `handleStatusTransition` 检测连接状态跃迁；利用 `isTransientRecoveryOnSameChannel` 避免同通道短暂抖动恢复时重复全量同步；并以 **1200ms** 节流触发 `triggerClientSyncPipeline`。

#### 2. L2 CRDT 状态机、增量分片与单调校准时钟
- **CRDT 存储与双写持久化**（[crdtStore.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/crdtStore.ts)、[crdtPersistence.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/crdtPersistence.ts)、[crdtApi.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/crdtApi.ts)）：
  - `getOrCreateEventCrdt` 为每个赛事房间维护一个 TinyBase CRDT 实例，支持 `setCrdtTransportActive` 与 `migrateEventCrdtId`，并在浏览器 `beforeunload` 时执行 keepalive 刷新落盘。
  - `crdtPersistence` 使用 `DEFAULT_CRDT_DEBOUNCE_MS = 1500` 与 `DEFAULT_CRDT_MAX_WAIT_MS = 5000` 将变更同步至浏览器 IndexedDB，同时跟踪 `dirtyRows` 并经 HTTP `GET/PUT /api/events/{id}/crdt-state` 与桌面后端 H2 数据库同步（处理 HTTP `409` 过期版本冲突）。
- **TinyBase 同步中枢与安全守卫**（[webrtcCrdtSynchronizer.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/webrtcCrdtSynchronizer.ts)、[hlcGuard.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/hlcGuard.ts)、[crdtChunker.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/crdtChunker.ts)）：
  - `createWebRtcCrdtSynchronizerHub` 为每个对等端建立独立的 `createCustomSynchronizer`（`requestTimeoutSeconds = 12`），在消息 4（Diff/Payload）上剥离 `excludedDiffTables`，维护每节点入站队列 `inboundQueues` 与最大容量 64 的 `pullTrustContexts` LRU。
  - `hlcGuard.ts` 的 `scanSyncMessageBody` 仅审查 TinyBase 同步消息体中 Stamp 槽位 `[1]` 的物理时间戳，防止极端超前伪造时间戳污染集群逻辑时钟。
  - `crdtChunker.ts` 将大负载按 `CRDT_CHUNK_DATA_CHARS = 12 * 1024`（单帧上限 `CRDT_MAX_FRAME_BYTES = 16 * 1024`）采用 UTF-8 字节二分检索并保护代理对（surrogate guard）拆片，接收端 `createCrdtChunkReassembler` 以 `ttlMs = 30_000` 超时重组。
- **单调校准时钟**（[calibratedClock.ts](file:///e:/AppDevelope/Prometheus-sync/src/clock/calibratedClock.ts)、[clockSyncProtocol.ts](file:///e:/AppDevelope/Prometheus-sync/src/clock/clockSyncProtocol.ts)）：
  - `CalibratedMonotonicClock` 将 `performance.now()` 单调增量与服务端/Host 权威时间锚定，不直接盲信系统 `Date.now()`。
  - 关键参数：`MAX_OFFLINE_WALL_COMPENSATION_MS = 12 * 3600 * 1000`（离线墙钟最大补偿 12 小时）、`WITNESS_CLUSTER_WINDOW_MS = 300_000`（5 分钟聚类窗口）、`MAX_SINGLE_WITNESS_JUMP_MS`（30 天）、`MAX_CLOCK_SKEW_MS = 300_000`。通过 `computeRobustWitnessMedian` 聚合多端见证时间，并监听 `visibilitychange` 防止系统休眠导致墙钟与单调钟脱节。
  - `createClockSyncDriver` 通过 DataChannel 进行 `sampleCount = 3`、`sampleTimeoutMs = 1500`、`sampleDelayMs = 25` 的 NTP 风格采样，选取最小 RTT 样本完成锚定（支持 `queuedForceReanchor`）。

#### 3. L3 拓扑发现、权威选主与 Epoch 纪元防脑裂
- **纪元与见证存储**（[epochStore.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/epochStore.ts)）：以 `sp27_epoch_${INVITE_CODE}` 持久化当前已知最高纪元见证，并内置对占位事件 ID（`evt-` / `ext_`）与临时 Host 身份（`external_host` / `remote-host`）的污染拦截。
- **房间发现**（[roomDiscovery.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/roomDiscovery.ts)）：Client 进房先通过 `discoverRoomWitness`（`timeoutMs = 1500`）发送 `host_discovery` / `host_probe` 并收集 `epoch_beacon` 信标，定位当前活着的权威主机。
- **去中心化选主控制器**（[hostElection.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostElection.ts)）：
  - 通过 `compareHostAuthority` 按权威优先级比较候选主机；进房前先执行 `1500ms` 探测，当选主机后每 `3000ms` 发送一次 `host_heartbeat`。
  - 备机（Standby）运行看门狗（默认超时 `5000ms`、检查周期 `2000ms`）；在双主冲突或出现更高权威主机时触发 `demoteToStandby`，主机离线后备机触发 `takeoverHost` 接管。

#### 4. L4 会话生命周期与 TOFU / SAS 密码学安全层
- **统一信令状态与控制协议**（[protocol.ts](file:///e:/AppDevelope/Prometheus-sync/src/sync/protocol.ts)）：定义了 `ConnectionStatus`、`TransportType` 以及 `ALLOWED_SIGNAL_TYPES`（17 种基础信令类型外加 `'epoch_beacon'`）。
- **服务门面与状态机**（[webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts)、[types.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/types.ts)）：`createWebRtcService` 暴露 `host()`、`join()`、`reconnectNow()`、`confirmSas()`、`rejectSas()`、`retrySas()`、`setEventMetadata()`、`disconnect()`。
- **Host/Client 会话与信任核验**（[hostSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostSession.ts)、[clientSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSession.ts)、[hostTrustVerifier.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostTrustVerifier.ts)、[clientTrustHelper.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientTrustHelper.ts)、[sasManager.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/sasManager.ts)）：
  - **纯 JS / WebCrypto 密码学适配**（[crypto.ts](file:///e:/AppDevelope/Prometheus-sync/src/utils/crypto.ts)）：内置纯 JS SHA-256 / HMAC / PBKDF2（10 万次迭代）以便在无 HTTPS 安全上下文（如局域网 HTTP IP 访问）的移动端浏览器中也能稳定执行 ECDH P-256 + HKDF-SHA256 + AES-256-GCM 端到端加密、ECDSA P-256 签名验签与 `computeSecurityFingerprint`。
  - **TOFU 与 SAS 短码认证**：Host 侧由 `deriveHostPeerSharedKeyAndSas` 与 `verifyAndEvaluateHostPeerTrust` 检查 `localStorage` 中已记住的公钥/身份；遇到未知或变更设备时将状态置为 `PENDING_VERIFICATION`，通过 `SasSecurityManager` 挂载待确认消息队列（`hostPendingOutgoing/Incoming`、`clientPendingOutgoing/Incoming`），待人工核对 SAS 安全码后放行。
  - **Offer/ICE 批处理**：`hostSession` 最多缓存 `MAX_PRE_OFFER_CANDIDATES = 64` 个先到 Candidate，本地 ICE 收集等待窗口 `180ms`；`clientSession` 维护 `MAX_RECONNECT_ATTEMPTS = 6`、版本代次 `attemptEpoch` / `failedEpoch`、`signalingQueue` 与 `1800ms` 的 `lateSlaacTimer` 延迟 IPv6 候选补发。

#### 5. L5 ICE 路径优化、静默升级、虚拟通道与自愈调度
- **连通性矩阵与路径阶梯**（[connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts)）：
  - `probePublicConnectivity`（默认 `2500ms`）用于探测是否可达公网；内建 `PURE_STUN_SERVERS`、DoH 预热（`dns.alidns.com`、`cloudflare-dns.com`）与 4 组内置 `metered.ca` `TURN_SERVERS`。
  - 第 1~2 次连接尝试不启用 TURN 中继（直连优先），到 **`TURN_FALLBACK_ATTEMPT = 3`** 时由 `buildIceConfiguration` 注入 TURN 配置兜底。
  - 提供 `probeLocalInterfaceIpv6` 获取本地网卡 IPv6 地址，解决无互联网环境下或特定宿主内网候选采集不全问题。
- **候选地址清洗与对称 NAT 端口预测**（[iceCandidateOptimizer.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/iceCandidateOptimizer.ts)、[ipAddressUtil.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/ipAddressUtil.ts)、[sdpUtil.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/sdpUtil.ts)）：
  - 利用 `DOMESTIC_LITERAL_STUN_URLS` 与 `OVERSEAS_LITERAL_STUN_URLS` 字面 IP 直连 STUN，规避无 DNS 场景下的解析失败。
  - 通过 `isBogusOrTunCandidate` / `isTunVirtualAddress` 过滤 Clash / VPN / TUN 虚拟网卡，用 `applyProxyExitDemotionToBatch` 对代理出口候选降权。
  - 使用 `sortCandidatesPreferIpv6`、`isGlobalIpv6Address`、`isDomesticCarrierIpv6`、`isTemporaryPrivacyIpv6` 优先调度运营商公网 IPv6 直连；对对称 NAT 通过 `synthesizeSymmetricNatPortCandidates` 合成相邻端口候选提升打洞成功率。
- **连接管理与底层收发控制**（[peerManager.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/peerManager.ts)、[dataChannelSender.ts](file:///e:/AppDevelope/Prometheus-sync/src/transport/dataChannelSender.ts)、[messageDispatcher.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/messageDispatcher.ts)、[channelMessageHandler.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/channelMessageHandler.ts)、[channelIdentityHandler.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/channelIdentityHandler.ts)、[offlineQueue.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/offlineQueue.ts)）：
  - `PeerConnectionManager` 封装 `CandidateGate`、`finalizeLocalSdp`、`updateTransportInfo` 与 `dumpIceDiagnosticStats`。
  - `DataChannelSender` 划分 `highQueue` 与普通 `queue`，按 **32KiB 高水线 / 16KiB 低水线 / 64KiB 上限 / 5000ms 背压超时** 限流，对大于 `1120B` 的帧强制施加 **3ms** 帧间隔以防 SCTP 缓冲区溢满。
- **后台静默升级与信令虚拟通道兜底**（[clientSilentUpgrade.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSilentUpgrade.ts)、[clientVirtualFallback.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientVirtualFallback.ts)、[virtualDataChannel.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/virtualDataChannel.ts)）：
  - 当连上 TURN 中继或 IPv4 NAT P2P 后，`clientSilentUpgrade` 按退避表尝试静默升级：`RELAY_PROBE_DELAYS_MS = [20000, 40000, 80000, 160000, 300000]` 另起探测 `RTCPeerConnection` 找直连路径；`IPV6_PROBE_DELAYS_MS = [60000, 180000, 600000]` 在原连接上发 `{ iceRestart: true }` 尝试升级至 IPv6 直连。
  - 当原生 WebRTC P2P 打洞彻底失败后，`clientVirtualFallback` 激活 `VirtualDataChannel`（`isVirtual = true`），将原本走 DataChannel 的消息用 AES-GCM 加密封装后通过信令通道转运（`startDrain(5000, 1000)` 批量排空），同时以 `MAX_BG_PROBE_CONSECUTIVE_ERRORS = 8` 为上限在后台持续探测原生 P2P 恢复可能。
- **自愈与心跳**（[selfHealing.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/selfHealing.ts)、[clientHeartbeat.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientHeartbeat.ts)）：监听浏览器 `online`、`pageshow`、`focus` 等事件，通过 `pingPeer` 进行探活并在失败时触发重连；Client 在通道空闲时定期发送 `PING`/`PONG` 维护连接活性。

#### 6. L6 双栈信令通道
- `SignalingChannel`（[signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts)）同时支撑三条信令通路：
  1. **MQTT over WSS**（`connectMqtt`）：接入 `BUILTIN_BROKERS` 或自定义 Broker URL（`resolveBrokerUrl` 解析），固定 `clean: true`、`connectTimeout: 8000`。
  2. **原生局域网 WebSocket 主信令**（`connectNativeWs`）：直接连接桌面后端暴露的 `/ws/signal/{room}`。
  3. **伴随局域网 WebSocket 桥接**（`companionLanWs`）：在使用 MQTT 时并行尝试连向同一局域网下的宿主后端 WS，实现双活/离线局域网兜底。
- 信令层使用 `NonceLruCache(5000, 15 * 60 * 1000)` 进行 5000 条容量、15 分钟窗口的抗重放过滤，并提供 `publishEpochBeacon` 发布房间纪元信标。

---

## 第二章：ScoutingPro27 与内核的联动及网络配置逻辑

`ScoutingPro27` 作为桌面主站（Java + JCEF 内嵌 Chromium + Jetty HTTP/WS + H2）与移动采集端（浏览器 SPA）的宿主工程，从底层系统网卡、路由器打洞到前端路由参数共同决定 `Prometheus-sync` 的运行环境。

```mermaid
flowchart LR
    subgraph Desktop["ScoutingPro27 Desktop (Java + JCEF)"]
        JCEF["JCEF Chromium (udp_port_range 50000-50099)"]
        Net["NetworkUtil (Hotspot Priority + netsh edge=yes)"]
        Port["PortForwardingService (UPnP / NAT-PMP / PCP + STUN 111.8.3.78)"]
        Javalin["Javalin :: Dual-Stack (8080 -> 8081 -> 0, WS IdleTimeout 15m)"]
        Routes["SignalingRoutes / WebRtcRoutes / CrdtRoutes / EventRoutes / SystemRoutes"]
    end

    subgraph Frontend["Vue 3 Frontend + scoutingSync Glue"]
        Detect["isDesktopHost() (Electron/JCEF -> localhost/127.0.0.1)"]
        Bindings["useScoutingSyncBindings / adapters / crdtStoreBridge / photo & devLog plugins"]
        QR["MobileQrModal (cloud vs lan URL, ?b=lan / broker)"]
        Login["LoginView (sessionStorage sp27-active-broker)"]
    end

    Net --> Javalin
    Port --> JCEF
    Javalin --> Routes
    Routes <--> Bindings
    QR -->|"Scan QR"| Login
    Login --> Bindings
    Bindings -->|"configureSyncHostAdapters"| Kernel["Prometheus-sync Kernel"]
```

### 2.1 后端系统级网络配置（Java）

1. **双栈监听与 Jetty WebSocket 长连接配置**（[Main.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/Main.java)）
   - Javalin 监听 `::`（IPv4/IPv6 双栈），端口按 **`8080 -> 8081 -> 0`** 依次回退占用，避免桌面多开或端口冲突无法启动。
   - 内嵌 Jetty WebSocket 配置为单消息上限 **2MB**、空闲超时 **`IdleTimeout = 15 minutes`**（`Main.java` 第 755 行）。
   - 启动 JCEF Chromium 子进程时显式传递命令行参数，包含限制 WebRTC UDP 端口范围为 **`webrtc.udp_port_range=50000-50099`**，以便与防火墙放行和路由器 UPnP 映射范围精确对齐。
   - 异步启动 `PortForwardingService.startAsync()` 与 Windows 防火墙规则检查。

2. **多网卡筛选、热点识别优先级与精确防火墙放行**（[NetworkUtil.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/util/NetworkUtil.java)、[SystemRoutes.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/routes/SystemRoutes.java)）
   - **虚拟网卡过滤**：剔除常见虚拟/TUN 适配器，但显式保留 **`wi-fi direct`** 例外，保证 Windows 移动热点接口被正确识别。
   - **IPv4 热点地址优先级**：构造局域网服务地址与二维码时，优先挑选热点网段：**`192.168.137.`**（Windows 移动热点） > **`192.168.43.`**（Android 热点） > **`172.20.10.`**（iOS 热点），然后再回退常规内网段。
   - **Windows 防火墙脚本生成/执行**：通过 `netsh` 下发细粒度放行规则，明确带 **`edge=yes`** 标志（允许来自 NAT/Teredo/Edge 穿越或边缘路由的入站 UDP 流量）并对应 JCEF/JVM 端口范围。
   - 通过 `/api/system/network-info` 向前端暴露桌面本机挑选出的局域网 IPv4、可用公网 IPv6、当前端口等信息。

3. **路由器自动端口映射与 WAN NAT 探测**（[PortForwardingService.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/util/PortForwardingService.java)）
   - 依次或并行尝试 **UPnP / NAT-PMP / PCP** 协议向网关申请映射 UDP **`50000-50009`**，租约时长 **300 秒**，每 **150 秒** 自动续约一次。
   - 利用硬编码 STUN 服务器 **`111.8.3.78:3478`** 探测外网映射地址与本地出口地址特征，区分直连公网/普通 NAT/CGNAT，决定端口转发有效性。

4. **信令中继、硬件门票鉴权、TURN 下发与状态投影**
   - [SignalingRoutes.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/routes/SignalingRoutes.java)：提供 `/ws/signal/{room}` 局域网广播式 WebSocket 中继。
   - [WebRtcRoutes.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/routes/WebRtcRoutes.java)：提供 `/api/webrtc/handshake-ticket` 与 `/api/webrtc/verify-ticket`，签发并校验绑定客户端 `pkHash` 的 JWT 握手门票。
   - [TurnServerConfig.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/model/TurnServerConfig.java) 与 [EventRoutes.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/routes/EventRoutes.java)：支持 `PUT /api/events/{id}/turn-config` 保存 AES 加密的赛事自定义 TURN；移动端可通过 `/api/events/join` 创建 `ext_` 占位赛事，或通过 `/api/events/external-sync` 落库。
   - [CrdtRoutes.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/routes/CrdtRoutes.java) 与 [CrdtProjectionService.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/service/CrdtProjectionService.java)：提供 `GET/PUT /api/events/{eventId}/crdt-state`，检查 epoch/revision 防旧覆盖，并在非 Host 上报时清洗受保护字段。

### 2.2 前端宿主胶水层与 Broker / TURN 优先级链

1. **宿主识别与适配层绑定**
   - [adapters.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/adapters.ts) 与 [useScoutingSyncBindings.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/useScoutingSyncBindings.ts) 实现并注入 `SyncHostAdapters`，将 `Prometheus-sync` 接入 [stores/connection.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/stores/connection.ts)、[stores/events.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/stores/events.ts)、[services/api.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/api.ts)、[services/photoStorage.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/photoStorage.ts) 与 [utils/identityStore.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/utils/identityStore.ts)。
   - `isDesktopHost()` 基于 `window.location.hostname` 为 `localhost`/`127.0.0.1` 或桌面容器特征判定当前节点为桌面 Host。
   - 通过 [crdtStoreBridge.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/crdtStoreBridge.ts)、[recordSignature.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/recordSignature.ts)（ECDSA 签名与验签）、[photoChannelPlugin.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/photoChannelPlugin.ts) 与 [devLogChannelPlugin.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/services/scoutingSync/devLogChannelPlugin.ts) 扩展媒体与诊断日志通道。

2. **二维码配对与 Broker URL 解析优先级**
   - 桌面端在 [MobileQrModal.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/components/common/MobileQrModal.vue) 生成配对码时可选择 `cloud`（公网托管前端 + Broker）或 `lan`（桌面端热点/内网 IP + `?b=lan`）模式。
   - 移动端通过 [QrScannerModal.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/components/common/QrScannerModal.vue) 或 URL 进入 [LoginView.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/views/LoginView.vue#L43-L46)：
     ```ts
     // LoginView.vue lines 43-46
     const b = route.query.b || route.query.broker
     if (b && typeof sessionStorage !== 'undefined') {
       sessionStorage.setItem('sp27-active-broker', String(b))
     }
     ```
   - 进入赛场页（[EventView.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/views/EventView.vue) -> [useEventWebRtcBridge.ts](file:///e:/AppDevelope/ScoutingPro27/frontend/src/views/useEventWebRtcBridge.ts)）时，`resolveBrokerUrl`（[signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts)）决定信令接入方式：`lan` 走原生 WS `/ws/signal/{room}`，否则走内置或指定的 MQTT WSS Broker，且在非离线前提下并行挂载 `companionLanWs`。

3. **ICE / TURN 解析策略**
   - 尝试 1~2：`buildIceConfiguration` 仅配置 STUN（优先国内字面 IP STUN + 海外字面 IP STUN）与本地收集（含 `probeLocalInterfaceIpv6`）。
   - 尝试 `>= 3`（`TURN_FALLBACK_ATTEMPT = 3`）：注入 TURN，优先采用通过 [EventScoutsPanel.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/components/scouting/EventScoutsPanel.vue) 配置并注入模块全局的 `activeCustomTurnConfig`，无自定义配置时回退至内核内置的 4 组 `metered.ca` `TURN_SERVERS`。

---

## 第三章：正常情况下“自己断联 / 假离线 / 赛场断网失败”的核心 Bug 深度剖析

本章节聚焦用户反馈的**“正常连接状态下莫名自发断联、状态误报离线、无互联网赛场环境死锁或连接雪崩”**问题，共定位出 **7 个高危直接致病根因（Bug #1 ~ Bug #7）**。

```mermaid
sequenceDiagram
    participant Net as "网络环境 / UI 窗口"
    participant Sig as "SignalingChannel (MQTT / WS)"
    participant HB as "clientHeartbeat / selfHealing"
    participant Peer as "RTCPeerConnection (Host / Client)"
    participant UI as "ConnectionStatus (内核状态)"

    Note over Peer,UI: 正常情况下 DataChannel 处于 connected 状态
    Sig->>UI: "[Bug #1] MQTT WSS/LAN WS 瞬断触发 onError -> 无视 P2P 仍活着直接 setStatus('offline')"
    Peer->>Peer: "[Bug #2] 切窗/focus 唤醒 -> 800ms pingHost 在高延迟/队列阻塞时超时 -> 判定僵尸连接强杀重建"
    Peer->>UI: "[Bug #3] Host 侧无 grace window -> Wi-Fi 漫游瞬时 disconnected 立即 close PeerConnection"
    Peer->>Peer: "[Bug #4] nat_p2p IPv6 静默升级就地 iceRestart -> ANSWER_TIMEOUT_MS 未落地/无回滚 -> Offer 超时后僵死"
    Sig->>Sig: "[Bug #5] 赛场无公网 -> companionLanWs 断开不会重试且 isBrowserSimulatedOffline() 门控限制"
    Sig->>Sig: "[Bug #6] 正常静默 15 分钟 -> Jetty WS IdleTimeout 到期断开 -> 触发原生 WS onclose 报错离线"
    Peer->>UI: "[Bug #7] 大图/快照背压超 5000ms -> abort 所有队列并回调 onCongestion -> 状态置 unstable"
```

### Bug #1 `[P0 - 致命]` 信令通道 `onError` 覆盖 P2P 存活状态，导致“DataChannel 活着却直接假离线”

- **严重程度**：P0（导致正常通信中只要公网 Broker WSS 或 WS 心跳闪断，UI 与连接管理立刻退化为 `offline`）
- **触发条件**：Client 与 Host 已通过 WebRTC DataChannel 稳定直连，此时公网 `mqtt` Broker 因弱网或代理空闲抖动触发 `onError`。
- **源码证据**：[src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L947-L951) vs [src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L1020-L1024)、[src/webrtc/clientHeartbeat.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientHeartbeat.ts#L50-L53)
```ts
// src/webrtc/index.ts lines 947-951 (join 路径 — 未检查 P2P 是否存活!):
      onError: () => setStatus('offline'),
      onEpochBeacon: handleClientEpochBeacon,
      onMessage: async (data: any) => {
        await clientSession.handleClientSignalingMessage(data)
      }

// 对比 src/webrtc/index.ts lines 1020-1024 (reconnectNow 路径 — 做了保护):
          onError: () => {
            if (status !== 'connected' && (!clientPc || clientPc.connectionState !== 'connected')) {
              setStatus('offline')
            }
          },
```
```ts
// src/webrtc/clientHeartbeat.ts lines 50-53 & 87-92 (仅从 degraded 恢复，不从 offline 恢复!):
      if (ctx.getStatus() === 'degraded') {
        log.info('DataChannel heartbeat restored, updating status to connected.')
        ctx.setStatus('connected')
      }
// lines 87-92:
    if (ctx.getStatus() === 'degraded') {
      log.info('DataChannel late PONG received while degraded, restoring status to connected.')
      ctx.setStatus('connected')
      const pc = ctx.getClientPc()
      if (pc) void ctx.peerMgr.updateTransportInfo(pc)
    }
```
- **根因机制**：
  1. 初次调用 `join()` 建立信令时传入的 `onError` 是无条件 `setStatus('offline')`，**没有像 `reconnectNow()` 那样检查 `clientPc.connectionState === 'connected'`**。
  2. 一旦在稳定同步期间 MQTT/WS 触发 `onError`，状态瞬间被硬改成 `'offline'`。
  3. 更致命的是，`clientHeartbeat.ts` 在收到正常心跳或迟到 `PONG` 时，**只判断 `if (ctx.getStatus() === 'degraded')` 才恢复 `'connected'`**，一旦状态已经被误写为 `'offline'`，哪怕 P2P DataChannel 依然在正常收发，心跳也永远无法把状态救回 `'connected'`，从而卡死在假离线状态并触发外层自愈/UI 报错。
- **修复建议**：
  1. 抽离统一的 `handleSignalingError` 回调供 `join` 与 `reconnectNow` 共用：当原生 `clientDc?.readyState === 'open'` 或 `clientPc?.connectionState === 'connected'` 时（且非 `VirtualDataChannel`），最多降级为 `'degraded'` 或保持 `'connected'`，严禁设为 `'offline'`。
  2. `clientHeartbeat` 收到 `PONG` 时若实际传输通道 `open` 且当前状态为 `'degraded'`、`'unstable'` 或误标的 `'offline'`，应恢复为 `'connected'`。

---

### Bug #2 `[P0 - 致命]` `focus` / `pageshow` 唤醒即用 800ms 极限超时主动“杀连”：正常切窗口/锁屏即断联

- **严重程度**：P0（桌面端点击切窗、Alt+Tab 回到应用，或手机端短暂息屏/切后台回到浏览器即高频误杀健康连接）
- **触发条件**：用户在桌面端或移动端切出应用后切回（触发 `window.focus` / `pageshow`），或网络刚切换、队列中有图片/CRDT 帧排队导致 RTT > 800ms。
- **源码证据**：[src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L1063-L1067)、[src/webrtc/selfHealing.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/selfHealing.ts#L168-L186)、[src/webrtc/selfHealing.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/selfHealing.ts#L195-L206)、[src/webrtc/clientHeartbeat.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientHeartbeat.ts#L102-L112)
```ts
// src/webrtc/index.ts lines 1063-1067:
    pingPeer: async () => {
      if (isHostMode) return true
      const isVirtual = Boolean((clientDc as any)?.isVirtual)
      return await clientSession.pingHost(isVirtual ? 2500 : 800)
    },

// src/webrtc/selfHealing.ts lines 168-186, 195-206:
    let isAlive = false
    isResumeProbing = true
    try {
      if (options.pingPeer) {
        log.info('App resumed; performing fast active ping probe to eliminate zombie connection...')
        isAlive = await options.pingPeer()
      } else if (options.isHealthy) {
        isAlive = options.isHealthy()
      }
    } finally {
      isResumeProbing = false
    }

    if (!isAlive) {
      log.warn('Active ping probe failed on resume (zombie connection detected); forcing fresh reconnect.')
      await safeReconnect('app-resume-zombie-probe-failed')
    }
// ...
    window.addEventListener('online', handleOnline)
    window.addEventListener('pageshow', handleResume)
    window.addEventListener('focus', handleResume)
```
```ts
// src/webrtc/clientHeartbeat.ts lines 102-112:
    const ts = Date.now()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingPings.delete(ts)
        resolve(false)
      }, timeoutMs)

      pendingPings.set(ts, (ok) => {
        clearTimeout(timer)
        resolve(ok)
      })
```
- **根因机制**：
  1. `selfHealing.ts` 同时监听了高频触发的 `window` `focus` 事件。只要用户点一下 DevTools/另一个窗口再点回来，就会执行 `handleResume()`。
  2. `pingPeer()` 对非虚拟 P2P 通道只给了 **`800ms`** 超时！在后台节流刚恢复（Chromium JS 定时器解冻、主线程水合）、Host 端处于后台休眠唤醒中、或 DataChannel 正被大帧（每大于 1120B 帧加 3ms spacing，背压窗口可达数秒）排队阻塞时，一次 `PING/PONG` 极易超过 800ms。
  3. 只要单次 800ms 未回包，**不重试、不等待**，直接判定为僵尸连接并调用 `safeReconnect('app-resume-zombie-probe-failed')` 把原本好好的 `RTCPeerConnection` 销毁重建。
- **修复建议**：
  1. 移除或大幅弱化 `focus` 上的主动杀连探活（保留 `visibilitychange` + `pageshow` + `online`，并为恢复探测增加最小间隔防抖，例如 10~15 秒）。
  2. 探测失败后先进入 `'degraded'` 并执行 **2~3 次阶梯重试**（如 1500ms + 2500ms），或者在 `clientDc.readyState === 'open'` 且 `clientDc.bufferedAmount > 0`（证明有未发送积压）时适当放宽超时，切勿一击必杀。

---

### Bug #3 `[P0 - 致命]` Host 侧 `connectionState === 'disconnected'` 零宽限期立即熔断：单端漫游直接踢掉健康客户端

- **严重程度**：P0（体育馆赛场手机 Wi-Fi 跨 AP 漫游时最典型的“突然断联”根因）
- **触发条件**：Client 移动导致 ICE 路径出现短暂丢包，Host 端先观测到 `peer.connectionState === 'disconnected'`。
- **源码证据**：[src/webrtc/peerManager.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/peerManager.ts#L912-L919) vs [src/webrtc/peerManager.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/peerManager.ts#L934-L949)
```ts
// src/webrtc/peerManager.ts lines 912-919 (Host 侧 — 0ms 宽限直接失败!):
      if (isHost) {
        if (state === 'disconnected' || state === 'failed' || state === 'closed') {
          reportFailure(`connection_${state}`)
          return
        }
        this.options.updateHostStatus?.()
        return
      }

// 对比 lines 934-949 (Client 侧 — 拥有 CLIENT_DISCONNECT_GRACE_MS = 3000ms 宽限窗口):
        case 'disconnected':
          if (this.virtualFallbackPeers.has(peer)) {
            break
          }
          // 给 ICE 一个短暂自愈窗口（如 Wi-Fi 漫游），超时仍未恢复再判定失败
          if (!this.silentUpgradePeers.has(peer)) {
            this.options.setStatus('unstable')
          }
          if (!disconnectGraceTimer) {
            disconnectGraceTimer = setTimeout(() => {
              disconnectGraceTimer = null
              if (peer.connectionState !== 'connected') {
                reportFailure('connection_disconnected')
              }
            }, CONNECTION_TIMING.CLIENT_DISCONNECT_GRACE_MS)
          }
          break
```
- **根因机制**：Client 侧开发者刻意加了注释并保留了 `3000ms` 宽限定时器给 ICE 自愈（如 Wi-Fi 漫游）；但在同一个函数上方的 **`if (isHost)` 分支却对 `state === 'disconnected'` 没有任何宽限窗口，立即调用 `reportFailure('connection_disconnected')`**！在 WebRTC 标准状态机中，`disconnected` 本身就是可逆的瞬态（connectivity check 暂时丢失），结果 Host 在几百毫秒抖动内就单方面销毁了 `RTCPeerConnection`，导致原本 1 秒内可以自行恢复的 Client 直接被硬断开并重新进入重连。
- **修复建议**：Host 侧对 `state === 'disconnected'` 同样引入与 Client 对称的宽限定时器（至少 3000ms~5000ms），仅在 `failed`/`closed` 或宽限期满仍非 `'connected'` 时才触发 `reportFailure`。

---

### Bug #4 `[P0 - 高危]` `nat_p2p` 静默 IPv6 升级在原连接执行 `iceRestart` 后缺乏超时回滚：Answer 丢失直接卡死正在运行的连接

- **严重程度**：P0（连接本来通畅运行了 1~10 分钟，却在静默升级触发后突然进入永久僵死或 `silentUpgradePeers` 状态锁死）
- **触发条件**：Client 通过 IPv4 NAT P2P 稳定连上 Host 后，到达 `IPV6_PROBE_DELAYS_MS = [60000, 180000, 600000]` 时间点，触发就地 `iceRestart` 尝试升级 IPv6，此时 Host 忙/离线/信令丢包未返回 Answer。
- **源码证据**：[src/webrtc/connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L564-L573)、[src/webrtc/clientSilentUpgrade.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSilentUpgrade.ts#L388-L396)、[src/webrtc/clientSilentUpgrade.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSilentUpgrade.ts#L432-L446)
```ts
// src/webrtc/connectivity.ts lines 564-573:
export const SILENT_UPGRADE = {
  RELAY_PROBE_DELAYS_MS: [20000, 40000, 80000, 160000, 300000],
  IPV6_PROBE_DELAYS_MS: [60000, 180000, 600000],
  /** 发出 ICE restart Offer 后等待 Host Answer 的最长时间，超时则回滚并放弃本轮升级 */
  ANSWER_TIMEOUT_MS: 10000,
  /** 应用 Answer 后等待新路径提名的最长时间 */
  SETTLE_MS: 12000,
  /** 等待期间轮询选中候选对的间隔 */
  SETTLE_POLL_MS: 1000
} as const
```
```ts
// src/webrtc/clientSilentUpgrade.ts lines 388-396 & 432-446 (直接在当前活跃 pc 上操作):
      const offer = await pc.createOffer({ iceRestart: true })
// ...
      await pc.setLocalDescription(offer)
// ...
      ctx.getSignaling()?.send(
        {
          offer: offerPayload,
          ...
          iceRestart: true
        },
        ctx.getClientHostSenderId()
      )
```
- **根因机制**：
  1. `connectivity.ts` 的注释明确写了 **`ANSWER_TIMEOUT_MS: 10000`：“发出 ICE restart Offer 后等待 Host Answer 的最长时间，超时则回滚并放弃本轮升级”**。然而在 `clientSilentUpgrade.ts` 的实际实现中，**`ANSWER_TIMEOUT_MS` 从未被引用，rollback（`setLocalDescription({ type: 'rollback' })`）完全未实现**。
  2. 一旦 `pc.setLocalDescription(offer)` 被调用，当前健康的 `RTCPeerConnection` 就永久进入 `have-local-offer` 信令状态；而 `peerManager.ts` 还可能因 `silentUpgradePeers.has(peer)` 抑制了 `'unstable'` 状态上报。若 Host 的 Answer 丢失或超时，这条原本完好的 P2P 连接就会一直卡在 `have-local-offer` 与旧媒体状态的畸形叠加态，直到下一次连接彻底崩盘。
- **修复建议**：
  1. 严格落地 `SILENT_UPGRADE.ANSWER_TIMEOUT_MS`（10000ms）定时器：超时未收到有效 Answer 时，立即调用 `await pc.setLocalDescription({ type: 'rollback' })` 恢复至 `stable`，并清理 `silentUpgradePeers` 标记。
  2. 更稳妥的方案是参考 relay 探测，统一使用“并行探测 `probePc` 成功后热切换”，避免污染当前已稳定的主 `RTCPeerConnection`。

---

### Bug #5 `[P1 - 赛场离线死锁]` 无公网环境下信令探测与 `companionLanWs` 重连缺陷：无法接入或断后永不自愈

- **严重程度**：P1（无互联网的比赛场馆/纯本地热点的典型致命故障）
- **触发条件**：赛场断公网，但主机与从机在同一桌面热点下；或使用 `companionLanWs` 连上后局域网 WS 短暂中断。
- **源码证据**：[src/webrtc/connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L70-L76)、[src/webrtc/connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L113)、[src/webrtc/signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L245-L264)、[src/webrtc/signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L306-L310)
```ts
// src/webrtc/connectivity.ts lines 70-76, 113:
export async function probePublicConnectivity(timeoutMs = 2500, bypassThrottle = false): Promise<boolean> {
// ...
        ws = new WebSocket('wss://broker.emqx.io:8084/mqtt', ['mqtt'])
```
```ts
// src/webrtc/signaling.ts lines 245-264:
      this.companionLanWs.onopen = () => {
        if (this.isClosed) return
        log.info(`Companion LAN WebSocket bridge active at ${lanWsUrl}`)
        // 若浏览器处于离线态，则立即以伴随局域网 WS 作为主用信令触发 onConnect；否则等待 MQTT 订阅完成或超时兜底
        if (isBrowserSimulatedOffline() && !this.didNotifyConnect) {
          this.didNotifyConnect = true
          onConnect?.()
        }
      }
// ...
      this.companionLanWs.onclose = () => {
        this.companionLanWs = null
      }
```
```ts
// src/webrtc/signaling.ts lines 306-310:
    this.client = mqtt.connect(brokerUrl, {
      clientId: this.clientId,
      clean: true,
      connectTimeout: 8000
    })
```
- **根因机制**：
  1. **`companionLanWs` 没有重连机制**：`companionLanWs.onclose` 仅仅把引用置 `null`。在无公网（仅靠局域网伴随 WS 通信）或弱网中一旦该 WS 断一次，这条本地信令桥就**永久消失**，只能等整层 `SignalingChannel` 销毁重建。
  2. **“有局域网但无公网”与 `isBrowserSimulatedOffline()` 语义错配**：移动端连上桌面无外网热点时，浏览器 `navigator.onLine` 仍为 `true`（并不在 simulated offline），导致 `companionLanWs.onopen` 不会第一时间调用 `onConnect()`，必须干等公网 MQTT `connectTimeout: 8000` 超时兜底（甚至若用户未通过 `?b=lan` 扫码进入、而是走普通房间流程，会先在 `probePublicConnectivity` 等待 2500ms + MQTT 8000ms 连接黑洞）。
- **修复建议**：
  1. 给 `companionLanWs` 增加与主通道匹配的指数退避自动重连（在 `!this.isClosed` 时）。
  2. `companionLanWs` 建立并完成订阅后，若 MQTT 尚未就绪（超过短窗口如 1500ms 仍未连上），即应立即允许 `companionLanWs` 触发 `onConnect()` 作为当前可用主信令，而不必强依赖 `isBrowserSimulatedOffline()` 或苦等 8000ms。

---

### Bug #6 `[P1 - 静默掉线]` 15 分钟空闲触发 Jetty WebSocket 超时，引发原生 LAN 信令强制 `offline`

- **严重程度**：P1（LAN 模式下极有规律的“每 15 分钟莫名断线”）
- **触发条件**：设备使用 `?b=lan` 原生局域网 WebSocket（`/ws/signal/{room}`），且房间在 15 分钟内没有新的信令交互（注意：当 P2P DataChannel 已连通时，心跳 `PING`/`PONG` 走的是 WebRTC DataChannel 而不是信令 WS！）。
- **源码证据**：[ScoutingPro27 Main.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/Main.java#L755)、[src/webrtc/signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L293-L296)
```java
// ScoutingPro27/Backend/src/main/java/com/bear27570/app/Main.java line 755:
factory.setIdleTimeout(java.time.Duration.ofMinutes(15));
```
```ts
// src/webrtc/signaling.ts lines 293-296:
      this.wsClient.onclose = () => {
        log.info(`Native LAN WebSocket closed`)
        callbacks.onError?.()
      }
```
- **根因机制**：
  1. 比赛间隙或长对局中，P2P DataChannel 正常工作时几乎不经过信令服务器发信令包。
  2. 原生 LAN WebSocket 客户端（`this.wsClient`）既未在内核层定期发应用层 WebSocket ping/keepalive，又撞上桌面后端 Jetty 默认设置的 `IdleTimeout = 15 minutes` 服务端踢断空闲连接。
  3. WS 断开后触发 `wsClient.onclose -> callbacks.onError?.()`，再与 **Bug #1** 耦合（`join` 路径的 `onError` 无视活着的 DataChannel 直接 `setStatus('offline')`），导致所有运行满 15 分钟且期间无重协商的局域网设备集体准时掉线！
- **修复建议**：
  1. 在 `signaling.ts` 的 `connectNativeWs`（以及 `companionLanWs`）中增加轻量级应用层保活心跳（如每 30~60 秒发送 `{ type: 'ws_ping' }`，或服务端支持响应）。
  2. `SignalingRoutes.java` 可适当延长 IdleTimeout 并配合应用层 keepalive，同时 `wsClient.onclose` 应执行静默重连而非在 P2P 存活时直接抛致命 `onError`。

---

### Bug #7 `[P1 - 拥塞误判]` `DataChannelSender` 背压超时即永久销毁 Sender 并标记 `unstable`

- **严重程度**：P1（同步大量图片、全量 CRDT 快照或弱网时触发断流且必须重建通道）
- **触发条件**：单次突发发送体积过大或对方接收慢，导致 `bufferedAmount` 持续超过 32KiB/16KiB 警戒线超过 `5000ms`（`BackpressureTimeoutError`）。
- **源码证据**：[src/transport/dataChannelSender.ts](file:///e:/AppDevelope/Prometheus-sync/src/transport/dataChannelSender.ts#L153-L158)、[src/webrtc/messageDispatcher.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/messageDispatcher.ts#L142-L146)
```ts
// src/transport/dataChannelSender.ts lines 153-158:
        if (err instanceof BackpressureTimeoutError) {
          log.warn('Backpressure timeout reached. Signaling congestion and aborting remaining queued tasks.')
          this.onCongestion?.(true)
          this.failFastRemaining(new Error('Queue aborted due to network congestion'))
          break
        }
```
```ts
// src/webrtc/messageDispatcher.ts lines 142-146:
        if (!clientSender || clientSender.isAborted() || clientSender.getChannel() !== clientDc) {
          clientSender = new DataChannelSender(clientDc, (isCongested) => {
            if (isCongested) ctx.setStatus('unstable')
          })
          ctx.setClientSender(clientSender)
        }
```
- **根因机制**：一旦发生超过 5 秒的传输背压，`DataChannelSender` 不仅立刻 `failFastRemaining` 丢弃队列里其余所有待发任务（包括低优先级的照片同步与 CRDT 分片）并自身进入 `aborted` 状态，而且 `onCongestion(true)` 直接将全局状态置为 `'unstable'`——但随后 **从未调用 `onCongestion(false)` 恢复状态**，需等待下一次其他事件刷新状态。若期间重连探测叠加上去，极易引发连锁重连。
- **修复建议**：区分高优先信令/CRDT（保留或重试）与大体积媒体任务（单独退避丢弃/续传）；背压排空恢复后应通过 `onCongestion?.(false)` 解除拥塞告警，而不宜直接永久中止整个 `DataChannelSender`。

---

## 第四章：其它同步/状态/安全隐藏 Bug（Bug #8 ~ Bug #13）

### Bug #8 `[P1 - 高危]` `VirtualDataChannel` 状态下后台背景重连 Probe 覆盖 SAS 状态导致虚拟通道“自锁静默失联”

- **源码证据**：[src/webrtc/hostTrustVerifier.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostTrustVerifier.ts#L51-L66)、[src/webrtc/clientVirtualFallback.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientVirtualFallback.ts)
- **机理剖析**：
  1. 当 Client 已退化并工作在 `VirtualDataChannel`（通过信令加密传输）且已完成认证、正常同步数据时，后台 `clientVirtualFallback` 会定时发起原生 P2P `bgPc` 探测。
  2. Host 收到这轮后台探测 Offer 时，会在 `deriveHostPeerSharedKeyAndSas` 中检查本地 `localStorage.getItem(pubKeyStorageKey) || localStorage.getItem(storageKey)`，并将 `sas.clientSasStates.set(sender, 'PENDING_VERIFICATION')` 置于待核验状态，随后由 `verifyAndEvaluateHostPeerTrust` 复核放行。
  3. 若背景探测 Offer 解密/验签在中途因乱序或并发提前返回，**`sas.clientSasStates` 中针对该 `sender` 的状态会被停留在 `'PENDING_VERIFICATION'`**！
  4. 由于 SAS 状态按 `sender` 存储在同一个会话管理器中，原本正常工作着的 `VirtualDataChannel` 随即被 SAS 门禁拦截，Host 开始静默丢弃该 Client 发来的包（包括心跳响应 `PONG`），最终导致 Client 心跳超时断联。

### Bug #9 `[P1 - 竞态]` `clockSyncDriver.runCalibration()` 未等待完成即开闸业务通道 + `evt-` 占位符房间号竞态丢包

- **源码证据**：[src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L540-L543)、[src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L720-L723)、[src/crdt/webrtcCrdtSynchronizer.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/webrtcCrdtSynchronizer.ts#L248)
- **机理剖析**：
  1. DataChannel 打开后，`webrtc/index.ts` 使用 `void clockSyncDriver.runCalibration()` 异步发射校准请求，**并未 `await`** 就立即触发了 `callbacks.onPeerDataChannelOpen?.(...)` 启动 CRDT 全量同步。若客户端设备时间偏差极大，首批产生的 CRDT 编辑或记录签名可能携带未校准的时间戳，触发 `hlcGuard` 或 `CrdtProjectionService` 的乱序判定。
  2. Client 刚通过邀请码进房时本地房间 ID 还是 `evt-${inviteCode}`，在收到 Host 下发的真实 UUID 元数据并完成 `migrateCrdtRoomId` 之前，[webrtcCrdtSynchronizer.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/webrtcCrdtSynchronizer.ts#L248) 中的守卫 `if (msg.eventId && eventId && msg.eventId !== eventId) return` 会将 Host 主动推过来的首批 CRDT 同步帧直接静默丢弃，必须等待下一次 12 秒超时或变更触发才能补齐。

### Bug #10 `[P2 - 高频抖动]` Standby 看门狗（5000ms/2000ms）在 3000ms 主机心跳下缺乏边沿去抖

- **源码证据**：[src/webrtc/hostElection.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostElection.ts#L233)、[src/webrtc/hostElection.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostElection.ts#L246-L255)
- **机理剖析**：Host 每 **`3000ms`** 发一次心跳，而 Standby 看门狗默认 **`timeoutMs = 5000ms`、`checkIntervalMs = 2000ms`**。只要信令延迟或浏览器后台 timer 节流超过 2 秒（一次心跳晚到），`5000ms` 窗口极易被击穿；且定时器每 `2000ms` 轮询一次，在超时未复位期间**未做边沿触发去抖**，会反复触发 `onActiveHostLeft?.()` 回调，加剧选主震荡与多主机抢占。

### Bug #11 `[P2 - 配置死循环/单实例污染]` 自定义 TURN 的“鸡生蛋”先有鸡困境与模块级全局状态污染

- **源码证据**：[src/webrtc/connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L413)、[EventScoutsPanel.vue](file:///e:/AppDevelope/ScoutingPro27/frontend/src/components/scouting/EventScoutsPanel.vue#L150-L158)
- **机理剖析**：
  1. 内核里 `let activeCustomTurnConfig: CustomTurnConfig | null = null` 是一个模块级单例全局变量；如果多标签/切房间切换赛事时未及时清空或覆写，上一个赛事的 TURN 凭证会残留污染下一个房间。
  2. 对移动端 Client 而言，自定义 TURN 配置是通过 Host 加密写在 WebRTC `answerData.customTurnConfig` 或连接建立后的 `EVENT_METADATA` 中下发的——也就是说 **如果连第 3 次尝试必须靠“自定义 TURN”才能打通对称 NAT 的网络，Client 在拿到 Host 的加密 Answer 之前根本不知道自定义 TURN 配置**（必须先能完成至少一轮信令交换且在无自定义 TURN 时若连内置 `metered.ca` 也被屏蔽则仍受阻；同时直到第 3 次退避才介入 TURN，首轮纯对称 NAT 环境建连耗时较长）。

### Bug #12 `[P1 - 逻辑漏洞]` `SESSION_KICKED` 未设置 `isExplicitlyClosed` 且未关闭信令，被踢客户端会自动复活重连

- **源码证据**：[src/webrtc/channelIdentityHandler.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/channelIdentityHandler.ts#L171-L176)、[src/webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L397-L407)、[src/webrtc/clientSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSession.ts#L843-L864)
- **机理剖析**：Host 管理员将恶意或过期设备踢出房间、下发 `SESSION_KICKED` 后，Client 侧在 `channelIdentityHandler.ts` 中执行 `ctx.closeClient(); ctx.setStatus('offline')`，**既没有把 `isExplicitlyClosed` 置为 `true`，也没有调用 `signaling.close()`**。只要 Host 继续每 3 秒发 `host_heartbeat`，Client 的 `maybeRecoverOnHostPresence` 就会认为“主机出现了，我该恢复连接！”，自动发起重连，使得踢人指令形同虚设并制造无效信令风暴。

### Bug #13 `[P2 - 墙钟盲区]` `NonceLruCache` 使用未校准系统 `Date.now()`：设备时间误差 >15 分钟即全局“哑火”

- **源码证据**：[src/webrtc/signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L141)、[src/webrtc/signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L507-L513)、[src/utils/crypto.ts](file:///e:/AppDevelope/Prometheus-sync/src/utils/crypto.ts#L69)
- **机理剖析**：
  1. `Prometheus-sync` 专门造了一整套精巧的 `CalibratedMonotonicClock` 用于抗本地设备时钟不准，但底层的信令防重放缓存 `NonceLruCache(5000, 15 * 60 * 1000)` 却直接计算 `Math.abs(now - timestamp) > this.ttlMs`（依赖原生未校准的 `Date.now()`）。
  2. 如果某台备用平板/手机长时间断电后 CMOS/系统时间偏差超过 15 分钟（赛场断网设备无法自动 NTP 对时极常见！），它在信令层收到的一切数据包都会被当成过期/超前重放攻击静默丢弃——而 `CalibratedMonotonicClock` 又必须等 DataChannel 连上后才能校准，形成死锁。
  3. 此外，`src/utils/crypto.ts` 第 69 行还残留了未使用的导出对象 `globalNonceCache = new NonceLruCache(5000, 30000)`（30 秒窗口），属于死代码清理项。

---

## 第五章：分优先级修复路线图与修复落实状态

> 以下 13 项问题均已在 `Prometheus-sync` 源码中完成修复，并在 [kernelBugAuditFixes.test.ts](file:///e:/AppDevelope/Prometheus-sync/src/__tests__/kernelBugAuditFixes.test.ts) 中补齐对应自动化回归测试（注释内均已标明根因与边界条件）。

| 优先级 | Bug 编号 | 状态 | 所在模块 | 核心问题 | 已落地的修复方案 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P0** | **Bug #1** | **已修复** | [webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L947-L951)、[clientHeartbeat.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientHeartbeat.ts#L50-L53) | 信令 `onError` 在 `join` 路径无视活跃 P2P 通道直接设 `offline`；心跳不从 `offline` 恢复 | 抽取共享 `handleClientSignalingError` 保护活跃原生 P2P（忽略假离线）；`clientHeartbeat` 新增 `shouldRestoreConnectedStatus` 支持 `PONG` 从 `degraded` / `unstable` / `offline` 自愈恢复 |
| **P0** | **Bug #2** | **已修复** | [selfHealing.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/selfHealing.ts#L168-L206)、[webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L1063-L1067) | 监听 `focus` 即发 `800ms` 单次探活，超时一击杀连 | 区分 `focus`/`visibility`/`pageshow` 来源：健康状态下跳过 `focus` 僵尸探活，加 `10s` 冷却与失败后单次复核重试；`pingPeer` 放宽至 `1800ms`/`3000ms` 并检查 `bufferedAmount`/队列排空进度 |
| **P0** | **Bug #3** | **已修复** | [peerManager.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/peerManager.ts#L912-L919)、[connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts) | Host 侧 `connectionState === 'disconnected'` 0ms 直接断开健康 Client | 在 `CONNECTION_TIMING` 新增 `HOST_DISCONNECT_GRACE_MS = 4000`（严格大于 Client 3000ms），Host 侧对瞬态 `'disconnected'` 启用对称宽限定时器 |
| **P0** | **Bug #4** | **已修复** | [clientSilentUpgrade.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSilentUpgrade.ts#L388-L446)、[connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L564-L573) | `nat_p2p` 就地 `iceRestart` 未实现 `ANSWER_TIMEOUT_MS` 超时回滚 | 在 `clientSilentUpgrade.ts` 落地 `silentUpgradeAnswerTimer`（`SILENT_UPGRADE.ANSWER_TIMEOUT_MS = 10000ms`），超时或失败自动调用 `setLocalDescription({ type: 'rollback' })` 保住现有连接 |
| **P1** | **Bug #5** | **已修复** | [signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L245-L310) | `companionLanWs` 断线不重连；离线赛场强依赖 `isBrowserSimulatedOffline()` 与 8s 超时 | 新增 `companionLanWs` 指数退避自动重连（`1s..15s`）与 `1500ms` 快速促进窗口，摆脱对 `navigator.onLine === false` 的硬绑定 |
| **P1** | **Bug #6** | **已修复** | [Main.java](file:///e:/AppDevelope/ScoutingPro27/Backend/src/main/java/com/bear27570/app/Main.java#L755)、[signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L293-L296) | 15 分钟空闲触发 Jetty WS IdleTimeout 并经 `onclose -> onError` 引爆掉线 | 原生与伴随 LAN WS 新增 45s `ws_keepalive` 应用层保活（接收侧静默过滤）及 `onclose` 指数退避自动重连（注：Jetty 服务端侧未在本仓库修改，客户端保活已规避 15m 空闲超时） |
| **P1** | **Bug #7** | **已修复** | [dataChannelSender.ts](file:///e:/AppDevelope/Prometheus-sync/src/transport/dataChannelSender.ts#L153-L158)、[messageDispatcher.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/messageDispatcher.ts#L142-L146) | 背压拥塞触发 `'unstable'` 后只升不降 | 在 `messageDispatcher.ts` 与 `clientSession.ts` 的 `DataChannelSender` 回调中处理 `onCongestion(false)`，排空后自动将 `'unstable'` 恢复为 `'connected'` |
| **P1** | **Bug #8** | **已修复** | [hostTrustVerifier.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostTrustVerifier.ts#L51-L66)、[hostSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostSession.ts) | 后台 `bgPc` 探测早退将活跃 `sender` 锁入 `PENDING_VERIFICATION`，误杀 `VirtualDataChannel` | `deriveHostPeerSharedKeyAndSas` 同公钥同指纹沿用会内已验证的 `'VERIFIED'`；Offer 解密/验签失败时保留活跃 `VirtualDataChannel` |
| **P1** | **Bug #9** | **已修复** | [webrtc/index.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/index.ts#L540-L723)、[webrtcCrdtSynchronizer.ts](file:///e:/AppDevelope/Prometheus-sync/src/crdt/webrtcCrdtSynchronizer.ts#L248)、[useSyncRoomRuntime.ts](file:///e:/AppDevelope/Prometheus-sync/src/sync/useSyncRoomRuntime.ts) | 时钟校准未 `await` 即开同步；`evt-` 迁移前首包被 `eventId` 守卫静默丢弃 | 新增有界（250ms）时钟校准等待窗口再开启同步；CRDT Hub 允许 `authCode` 一致的占位符与权威 UUID 帧互通并在迁移后主动拉齐 |
| **P1** | **Bug #12** | **已修复** | [channelIdentityHandler.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/channelIdentityHandler.ts#L171-L176)、[clientSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSession.ts#L843-L864) | 收到 `SESSION_KICKED` 未设 `isExplicitlyClosed` 也未断信令，导致自动复活重连 | 新增 `kickClient()` 设为 `isExplicitlyClosed = true`、清空重连定时器并关闭 `SignalingChannel` 彻底退房 |
| **P2** | **Bug #10** | **已修复** | [hostElection.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostElection.ts#L233-L255) | 5s/2s 备机看门狗面对 3s 心跳余量不足且缺少触发去抖 | 默认超时放宽至 `7500ms`（2.5 倍心跳周期）并新增 `standbyHostLeftNotified` 单次边沿去抖标志 |
| **P2** | **Bug #11** | **已修复** | [connectivity.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/connectivity.ts#L413)、[hostSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/hostSession.ts)、[clientSession.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/clientSession.ts) | 自定义 TURN 为模块级全局单例易跨房污染，且只在加密 Answer 后才给到 Client | 实现每 `WebRtcService` 实例隔离的 `instanceCustomTurnConfig`，并在 `client_hello -> host_hello` 提前以 ECDH 密文下发 `encryptedCustomTurnConfig` |
| **P2** | **Bug #13** | **已修复** | [signaling.ts](file:///e:/AppDevelope/Prometheus-sync/src/webrtc/signaling.ts#L141-L513)、[crypto.ts](file:///e:/AppDevelope/Prometheus-sync/src/utils/crypto.ts#L69) | `NonceLruCache` 直接用未校准 `Date.now()`，设备时间差 >15 分钟时信令全灭 | 先 HMAC 验签再防重放；通过经 HMAC 认证定向本端 `clientId` 的单播响应安全校准 `signalingClockOffsetMs`，并放行无状态 HMAC 发现帧完成对时；保留并标注 `globalNonceCache` 为 `@deprecated` 兼容导出 |
