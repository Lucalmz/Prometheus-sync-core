# `prometheus-sync` 接口与架构文档 (`API.md`)

> **版本基线**：`prometheus-sync@0.3.1`  
> **仓库地址**：`https://github.com/Lucalmz/Prometheus-sync-core`

---

## 0. 项目定位与架构边界（Positioning & Non-Goals）

### 0.1 它是什么
**Prometheus Sync（普罗米修斯）** 是一个**纯 TypeScript、零 UI/状态管理框架依赖**（不依赖 Vue / React / Pinia / Redux）的前端 P2P + CRDT 离线优先同步内核 SDK，面向 **“单权威主机 + 多移动/桌面终端”的星型协作场景**（例如赛事现场侦察 Scouting、局域网/弱网现场采集、活动协同面板等）。

它负责解决同步链路中最复杂、最易出错的底层问题：
1. **双栈混合信令**：公网 MQTT Failover（EMQX / HiveMQ / Mosquitto）+ 局域网 WebSocket（`/ws/signal/{room}`）双发，带 PBKDF2 + HMAC-SHA256 防篡改信封与 `NonceLruCache` 防重放。
2. **确定性主备选举与 Epoch Fencing**：基于 `compareHostAuthority` 的全序主机仲裁、跨设备接管递增 `hostEpoch`、保留信标 `epoch_beacon` 防旧主复活回滚，以及 `HOST_LEAVING` 优雅退场。
3. **端到端安全门禁与穿透兜底**：P-256 ECDH 密钥交换 + SAS 指纹人工核验门禁；ICE 优先级优化（IPv6/直连优先、代理出口降权、对称 NAT 端口预测）；UDP 不可达时自动降级到 AES-256-GCM 加密的 `VirtualDataChannel` 并支持热切回。
4. **单调校准时钟（Calibrated Clock）**：基于 `performance.now()` 单调增量 + Host RTT 校准，防止端侧系统时间漂移破坏 CRDT LWW（Last-Write-Wins）顺序。
5. **TinyBase `MergeableStore` CRDT 同步与持久化协调**：16 KiB 安全分片传输、入站 HLC 超前偏移拦截（`hlcGuard`）、IndexedDB 离线冷启 + 防抖 HTTP 快照同步（支持 `409 stale_epoch / stale_revision`）。
6. **双车道背压流控**：高优先级控制帧（心跳、时钟校准）抢占大块业务分片，防止慢网或大包阻塞心跳导致误断连。

### 0.2 它刻意不负责什么（Non-Goals）
Prometheus Sync 是**通用同步内核**，不是完整应用，也不包含特定领域业务逻辑：
- **不包含 UI 组件与状态管理 Store**：不绑定任何前端框架，也不管理弹窗、Toast、表单状态。
- **不定义业务表 Schema**：不管你用 TinyBase 存几张表、叫什么表名、有什么字段；宿主需自行读写 `MergeableStore` 并投影到自身前端状态。
- **不内置业务数据鉴权与签名规则**：记录级 ECDSA 签名验证、非 Host 只读表清洗、账号系统、业务逻辑防作弊等均由宿主应用与宿主后端承担。
- **不是无中心全网 Mesh 网络**：拓扑设计为 **Host-Star（主节点星型）**——仅桌面/非移动端可担任活跃 Host，其余终端与 Host 建立连接并由 Host 扇出增量。
- **运行环境前提**：默认依赖浏览器 Web API（`RTCPeerConnection`、`crypto.subtle`、`IndexedDB`、`localStorage`、`performance.now()`），适用于 Web / PWA / Electron / JCEF / Capacitor；纯 Node.js 或 React Native 环境需自行注入/Polyfill 对应全局 API。

### 0.3 宿主应用需要自己补齐什么
宿主应用接入 `prometheus-sync` 只需提供 3 块薄层胶水：
1. 调用 `configureSyncNamespace(...)` 隔离本应用的通信命名空间与存储键。
2. 调用 `configureSyncHostAdapters(...)` 接入宿主身份认证、平台探测、设备信任与快照传输。
3. 基于 `useSyncRoomRuntime(...)` 与 `getOrCreateEventCrdt(...)` 把 TinyBase `MergeableStore` 绑定到你自己的业务表 Schema 与前端 Store。

---

## 1. 模块导出入口（Package Entrypoints）

`package.json` 提供全量主入口及 6 个细粒度子路径导出（均附带完整 ESM `.js` 与 `.d.ts` 类型声明）：

| 导入路径 | 对应源码 | 适用场景 |
| :--- | :--- | :--- |
| `prometheus-sync` | `src/index.ts` | 一次性导入全部公开 API 与类型 |
| `prometheus-sync/sync` | `src/sync/index.ts` | 命名空间配置、宿主适配器、线协议类型、`useSyncRoomRuntime` |
| `prometheus-sync/webrtc` | `src/webrtc/index.ts` | `createWebRtcService`、`SignalingChannel`、主备选举、ICE/TURN 与自愈 |
| `prometheus-sync/crdt` | `src/crdt/index.ts` | TinyBase `MergeableStore` 管理、持久化控制器、WebRTC CRDT Hub、分片与 HLC 护栏 |
| `prometheus-sync/clock` | `src/clock/index.ts` | `CalibratedMonotonicClock`、时钟锚点管理与校准驱动 |
| `prometheus-sync/transport` | `src/transport/index.ts` | `DataChannelSender` 双车道背压队列与异常类 |
| `prometheus-sync/utils` | `src/utils/index.ts` | 加解密与签名原语、诊断日志收集器、`safeJsonParse` |

运行时直接依赖：`mqtt`、`tinybase`。

---

## 2. 命名空间与宿主装配（`prometheus-sync/sync`）

### 2.1 命名空间配置（`namespaceConfig.ts`）

不同应用共享公共 MQTT Broker 或运行于同源调试环境时，**必须配置独立命名空间**，避免 Topic 串房、密钥盐冲突或 `localStorage` / `IndexedDB` 键相互覆盖。

```ts
export interface SyncNamespaceStorageKeys {
  verifiedSasPrefix: string
  epochPrefix: string
  customBroker: string
  activeBroker: string
  disableTurn: string
  deviceIdentity: string
  crdtIdbPrefix: string
  clockAnchorPrefix: string
  authUser: string
}

export interface SyncNamespaceConfig {
  namespace: string
  clientIdPrefix: string
  topicPrefix: string
  topicHashSuffix: string
  pbkdf2Salt: string
  hkdfSalt: string
  ecdhFallbackSeedPrefix: string
  dataChannelLabel: string
  virtualDataChannelLabel: string
  storageKeys: SyncNamespaceStorageKeys
}
```

- `configureSyncNamespace(input: string | PartialSyncNamespaceConfig): SyncNamespaceConfig`：应用启动期调用。传入字符串（如 `'my-app'`）会自动基于该前缀派生全部字段（`${ns}/signal`、`-${ns}`、`${ns}_crdt_` 等）；也可通过对象局部覆盖任意键。
- `createSyncNamespaceConfig(input?: string | PartialSyncNamespaceConfig): SyncNamespaceConfig`：构造规范化配置对象而不修改全局状态。
- `getSyncNamespaceConfig(): SyncNamespaceConfig`：读取当前激活的命名空间配置。
- `resetSyncNamespaceConfig(): SyncNamespaceConfig`：重置为 `DEFAULT_SYNC_NAMESPACE_CONFIG`（默认 `'scoutingpro27'`，主要供测试清理及历史兼容）。

---

### 2.2 宿主适配器（Ports & Adapters，`adapters.ts`）

内核通过 8 个端口接口与宿主解耦，启动时调用 `configureSyncHostAdapters(partial)` 按需增量注入（未提供的端口自动回退至内核内置的内存 / TOFU 默认实现）：

```ts
export interface SyncHostAdapters {
  identity: SyncIdentityAdapter
  snapshot: SyncSnapshotAdapter
  platform: SyncPlatformAdapter
  trust: SyncTrustAdapter
  notifications: SyncNotificationsAdapter
  records: SyncRecordsAdapter
  webrtc: SyncWebRtcAdapter
  crdt: SyncCrdtAdapter
}
```

#### 各端口接口明细

1. **`identity: SyncIdentityAdapter`**（身份与握手票据）
   - `getIdentity(): SyncIdentityInfo | null`：返回 `{ userId?, username?, token? }`。
   - `getAuthToken(): string | null`：返回当前鉴权 Bearer Token。
   - `getHandshakeTicket(roomCode, ecdhPublicKey): Promise<{ ticket: string; expiresIn?: number } | null>`：向宿主后端申请绑定自身 `ecdhPublicKey` 指纹的短期握手票据；返回 `null` 时按无服务端票据的离线/纯 P2P 模式处理。
   - `verifyTicket(ticket, roomCode, ecdhPublicKey): Promise<{ valid: boolean; userId?: string; username?: string; eventId?: string; error?: string }>`：校验对端票据。
   - `verifyToken(token): Promise<{ valid: boolean; userId?: string; username?: string }>`：校验用户登录态 Token。
   - `authenticateCredentials?(username, password): Promise<{ id: string; username: string; token?: string }>`：可选，供账号合并或凭证校验流程调用。

2. **`snapshot: SyncSnapshotAdapter`**（CRDT 服务端快照通道）
   - `fetchSnapshot?(roomId: string): Promise<CrdtLoadStateResponse | null>`
   - `pushSnapshot?(roomId: string, payload: CrdtSaveStateRequest, options?: { keepalive?: boolean }): Promise<CrdtSaveStateResponse>`
   - *默认行为*：若不注入，内核的 `defaultCrdtHttpTransport` 会使用 `fetch` 请求相对路径 `/api/events/${eventId}/crdt-state`；**新产品强烈建议显式注入这两个方法以对接自有 API 路径与鉴权头**。

3. **`platform: SyncPlatformAdapter`**（运行平台与生命周期钩子）
   - `isMobileDevice(): boolean`：返回 `true` 时内核强制禁止该设备竞选 Host。
   - `isStaticCloudHost(): boolean`：标识是否为纯静态托管（PWA）模式（无本地后端，跳过部分本地 API 请求）。
   - `getNetworkInfo?(): Promise<SyncNetworkInfo | null>`：可选，提供宿主探测到的局域网 IPv4 / IPv6 地址（`primaryIp`, `allIps`, `primaryIpv6`, `allIpv6s`），用于辅助构建桌面端信令与直连信息。
   - `registerBeforeLogoutHook(hook: () => Promise<void> | void): () => void`：注册登出前清理回调（内核用来在切换账号/登出前自动 `flush` CRDT 脏数据并销毁 Handle），返回取消注册函数。

4. **`trust: SyncTrustAdapter`**（设备长期密钥与 TOFU 信任库）
   - `getOrCreateDeviceIdentity(): Promise<SyncDeviceIdentity>`：提供/持久化本机 `deviceId` 与 ECDH/ECDSA 密钥对。
   - `evaluatePeerKeyTrust(params): Promise<SyncTrustEvaluationResult>`：评估对端公钥信任状态，返回 `TRUSTED_MATCH`、`TOFU_FIRST_SEEN`、`KEY_ROTATION_ALERT` 或 `MULTI_USER_DEVICE_SWITCH`。
   - `savePeerTrustRecord(record: SyncPeerTrustRecord): Promise<void>`：持久化已信任设备记录。

5. **`notifications: SyncNotificationsAdapter`**
   - `onDirectMessageReceived?(msg: SyncDirectMessage): void`：全局点对点直发消息通知钩子。

6. **`records: SyncRecordsAdapter`**
   - `persistSyncedRecords?(records: SyncRecordPayload[]): Promise<void>`：兼容传统 `SYNC_DATA` 批同步管道时，Host 侧落库回调。

7. **`webrtc: SyncWebRtcAdapter`**
   - `blockedSignalingTypes?: readonly string[]`：禁止通过公网/局域网信令频道转发的消息类型黑名单（防止业务包误入信令通道）。
   - `customMessageHandlers?: WebRtcCustomMessageHandler[]`：静态注册的自定义 DataChannel 消息处理器列表。

8. **`crdt: SyncCrdtAdapter`**
   - `excludedDiffTables?: readonly string[]`：不参与 TinyBase `CustomSynchronizer` 自动双向 Diff 同步的表名列表（默认 `['member_identities']`）。

#### 适配器管理与插件 API
- `configureSyncHostAdapters(partial: PartialSyncHostAdapters): SyncHostAdapters`
- `getSyncHostAdapters(): SyncHostAdapters`
- `createDefaultSyncHostAdapters(): SyncHostAdapters`
- `resetSyncHostAdapters(): SyncHostAdapters`
- `registerWebRtcMessageHandler(handler: WebRtcCustomMessageHandler): () => void`：动态注册自定义 DataChannel 插件（例如大文件/照片分片收发），返回注销函数。
- `unregisterWebRtcMessageHandler(id: string): void`
- `getWebRtcMessageHandlers(): WebRtcCustomMessageHandler[]`
- `clearWebRtcMessageHandlerStates(): void`

---

### 2.3 房间运行时总控（`useSyncRoomRuntime.ts`）

`useSyncRoomRuntime<TMeta, TRecord, TMessage>(options: SyncRoomRuntimeOptions)` 将 WebRTC 服务实例化、CRDT Synchronizer Hub、断网瞬时恢复防重同步、Witness 元数据升格与房间 ID 迁移整合为单一运行时控制器。

#### 关键配置项 (`SyncRoomRuntimeOptions`)
- **状态读取器**：`getRoomId`、`getRoomMetadata`、`getIdentity`、`canActAsHost`、`isRoomHost`、`isSessionConflictActive`、`isStandbyHost`、`getConnectionStatus`、`getCurrentRtcService` / `setCurrentRtcService`、`setCrdtSyncTrigger`
- **CRDT 安全与扩展钩子**：
  - `getExtraRtcCallbacks?()`：透传业务级传统同步或自定义回调给 `WebRtcService`。
  - `sanitizeIncomingCrdtMessage?({ handle, senderPeerId, msg, pullContext, rtc, metadata })`：入站 CRDT 消息到达 `MergeableStore` 前的拦截/清洗函数（返回 `null` 即整帧丢弃）。
  - `onCrdtFutureClockSkew?({ handle, senderPeerId, scan, rtc })`：检测到对端发送了超出 `MAX_CLOCK_SKEW_MS` 的未来时间戳时的回调。
  - `onCrdtPeerSyncSettled?({ handle, peerId, rtc })`：某对端 CRDT 初始/增量同步收敛完成时触发。
- **生命周期事件 (`events?: SyncRoomRuntimeEvents<TMeta>`)**：
  - `onAuthRequired`、`onStatusChange`、`onStandbyChange`、`onHostPromoted`、`onHostDemoted`、`onActiveHostLeft`、`onHostDisconnected`
  - `onTransportInfoChanged`、`onPeerTransportInfoChanged`、`onPeerConnected`、`onPeerDisconnected`
  - `onSasVerificationRequired`、`onSasVerified`、`onSasRejected`、`onIceStalled`
  - `onSessionConflict`、`onTakeoverPrompt`、`onTakeoverSuccess`、`onSessionKicked`
  - `onRoomMetadataReceived`、`onWitnessDiscovered`、`onConnected`、`onTransientRecoveryProjection`、`onTransientRecovery`、`onClientSyncPipelineTriggered`、`onHostConnected`、`onServiceReady`、`onRoomCleanedUp`

#### 返回接口 (`SyncRoomRuntime`)
- `setupRoom(): Promise<void>`：根据当前角色启动 Host 或 Client 会话并绑定事件。
- `cleanupRoom(): void`：销毁当前房间 WebRTC 连接并卸载 CRDT Hub。
- `handleBeforeUnload(): void`：页面关闭前优雅退场。
- `attachCrdtHandle(handle: EventCrdtHandle): Promise<void>`：绑定当前房间的 TinyBase CRDT Handle（与 WebRTC 在线 Peer 建立同步）。
- `detachCrdtHandle(): Promise<void>`
- `migrateCrdtRoomId(oldId, newId, inviteCode, rehydrate): Promise<void>`：占位房间 ID（如 `EVT-XXXXXX`）晋升为服务端权威 UUID 时无缝迁移 CRDT Hub。
- `handleStatusTransition(status, oldStatus): Promise<void>`：处理 `degraded` / `unstable` → `connected` 等瞬时恢复（保持已打开的 CRDT 通道不触发冗余全量请求）。
- `handleConflictResolved(): Promise<void>`
- `triggerClientSyncPipeline(): Promise<void>`
- `promoteWitnessMetadataIfNeeded(witness: EventEpochWitnessRecord): Promise<void>`
- `getActiveCrdtRoomId(): string`、`getCrdtHub(): WebRtcCrdtSynchronizerHub | null`、`getRtcService(): WebRtcService | null`

---

### 2.4 核心线协议类型（`protocol.ts`）

- **`ConnectionStatus`**：`'offline' | 'connecting' | 'waiting' | 'connected' | 'unstable' | 'degraded' | 'long_offline'`
- **`TransportType`**：`'ipv6_p2p' | 'lan_p2p' | 'nat_p2p' | 'relay' | 'unknown'`
- **`ConnectionTransportInfo`**：描述底层 ICE 候选对、本地/远端类型、地址、协议、RTT（`rttMs`）、安全指纹与是否为虚拟隧道（`isVirtualTunnel`）。
- **`SyncRoomMetadata`**：`{ id, name, inviteCode, hostId, customTurnConfig?, hasCustomTurn? }`（可通过泛型 `<TMeta extends SyncRoomMetadata>` 扩展自定义房间元数据）。
- **`ALLOWED_SIGNAL_TYPES`**：信令频道白名单，包含 `offer`、`answer`、`candidate`、`host_hello`、`client_hello`、`host_probe`、`host_heartbeat`、`host_takeover`、`HOST_LEAVING`、`key_exchange`、`sas_challenge`、`sas_verified`、`sas_rejected`、`sas_retry`、`host_discovery`、`epoch_witness`、`epoch_superseded`（另允许 `epoch_beacon`）。
- **`SignedSignalEnvelope` & `EpochBeaconPayload`**：签名信令信封及 MQTT Retained 任期信标结构。
- **`SyncWireMessage<TCustom, TMeta, TRecord>`**：DataChannel 业务与控制帧联合类型，包括：
  - 控制与 CRDT 帧：`CRDT_SYNC_MSG`、`CRDT_SYNC_CHUNK`、`CLOCK_SYNC_REQ`、`CLOCK_SYNC_RES`、`FORCE_CLOCK_RESYNC`、`PING`、`PONG`
  - 会话与身份控制帧：`EVENT_METADATA`、`IDENTITY_MIGRATION`、`ACK_MIGRATION`、`SESSION_CONFLICT`、`TAKEOVER_REQUEST`、`TAKEOVER_PROMPT`、`TAKEOVER_DECISION`、`SESSION_KICKED`、`TAKEOVER_SUCCESS`、`MERGE_ACCOUNT_REQUEST`、`MERGE_ACCOUNT_RESPONSE`
  - 直发与批同步帧：`DIRECT_MESSAGE`、`REQUEST_SYNC`、`SYNC_DATA`、`ACK_SYNC`
  - 宿主扩展帧：`TCustom extends SyncCustomMessage`（`{ type: string; authCode?: string }`）

---

## 3. P2P 传输、信令与安全引擎（`prometheus-sync/webrtc`）

### 3.1 `createWebRtcService<TMeta, TRecord, TMessage>(callbacks)`
创建独立的 WebRTC 会话实例，返回 `WebRtcService`：
- **建房/进房与断开**：`host(inviteCode, metadata?, hostUsername?, hostUserId?, preferredBroker?)`、`join(inviteCode, username?, userId?, preferredBroker?)`、`setEventMetadata(meta)`、`disconnect()`、`reconnectNow(forceFreshSignaling?)`
- **主备接管**：`takeoverHost()`、`isStandbyHost()`、`getCurrentHostSessionId()`、`getHostEpoch?.()`
- **SAS 安全门禁**：`confirmSas(peerId?)`、`rejectSas(peerId?, reason?)`、`retrySas(peerId?)`、`getSasState(peerId?)`（`'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED'`）、`getSasFingerprint(peerId?)`、`isQuarantinedPeer?.(peerId)`
- **消息收发**：`sendMessage(msg, targetId?)`、`sendDirectMessage(msg)`、`pushRecords(records, targetId?)`、`ackRecords(recordIds, targetId?, stampedRecords?, rejectedRecordIds?)`、`requestSync(...)`
- **会话迁移/合并**：`requestTakeover(username, userId?)`、`sendTakeoverDecision(username, permit)`、`sendIdentityMigration(...)`、`requestAccountMerge(...)`
- **时钟与诊断**：`getCalibratedClock?.()`、`requestClockSync?.(forceReanchor?)`、`sendForceClockResync?.(targetId, reason?)`、`pingPeer?.(timeoutMs?)`、`getStatus()`、`getTransportInfo()`、`getScoutTransportInfo?.(userId)`、`getDataChannel()`、`isHostMode()`、`updateCallbacks?.(callbacks)`

### 3.2 信令、主备选举与网络辅助 API
- **`SignalingChannel` / `BUILTIN_BROKERS` / `resolveBrokerUrl`**：双栈（MQTT + 局域网 WS）签名信令传输通道实现（v0.2.0 起默认采用 PBKDF2-HMAC 衍生的 Wire Protocol v2 主题哈希 `deriveSignalingTopicHash`，并严格执行 fail-closed HMAC 验签与强制 `nonce`/`timestamp` 校验）。
- **`compareHostAuthority(a, b)` & `createHostElectionController(deps)`**：确定性 UTF-16 码点序主备仲裁算法与选举状态机（含探测期与运行期纪元围栏及见证节点去重）。
- **`discoverRoomWitness(params)`**：结合信标与实时探测发现房间权威 Host 与最新 Epoch（按 `deviceId || sender` 对 `witnessMaxHlcPts` 去重）。
- **`epochStore` 工具集**：`MAX_VALID_HOST_EPOCH`（`1_000_000_000`）、`getEpochWitnessRecord`、`getHighestSeenEpoch`、`saveEpochWitnessRecord`、`extractRoomExtraMetadata`、`isPlaceholderEventId`、`isPlaceholderHostUserId`（拒绝低纪元覆写元数据与异常纪元，并限制 `extra` 键值规模）。
- **`connectivity` 网络工具**：
  - `setCustomTurnConfig(config)` / `getCustomTurnConfig()` / `getEffectiveTurnServers()`
  - `buildIceConfiguration(...)`、`shouldAllowTurnForAttempt(attempt)`、`shouldForceRelayForAttempt(attempt)`
  - `probePublicConnectivity(...)`、`warmUpDoHStunIpv6()`、`waitForDoHStunIpv6Bounded(...)`、`probeLocalInterfaceIpv6()`、`getCachedPhysicalAddresses()`
  - `CONNECTION_TIMING`、`SILENT_UPGRADE`、`TURN_FALLBACK_ATTEMPT`
- **`setupSelfHealing(options)`**：监听浏览器 `online` 与 `visibilitychange`，带防抖节流触发温和恢复或重连。
- **`OfflineMessageManager`** & **`sdpUtil`** & **`messageDispatcher`**。

---

## 4. CRDT 状态管理与同步（`prometheus-sync/crdt`）

### 4.1 房间 CRDT 注册表（`crdtStore.ts`）
- `getOrCreateEventCrdt(eventId, opts?: CreateEventCrdtOptions): EventCrdtHandle`：按房间懒加载或复用唯一的 TinyBase `MergeableStore`、校准时钟和持久化控制器（`debounceMs` 默认 `1500`，`maxWaitMs` 默认 `5000`，支持单独开关 `enableHttp` / `enableIndexedDb` 或传入自定义 `transport`）。
- `getExistingEventCrdt(eventId): EventCrdtHandle | undefined`
- `migrateEventCrdtId(oldEventId, newEventId, opts?): Promise<EventCrdtHandle | undefined>`：迁移占位房间 ID 至权威 ID，同步迁移时钟锚点与 IndexedDB/Store 状态。
- `setCrdtTransportActive(eventId, active)` / `isCrdtTransportActive(eventId)`：标记 P2P CRDT 传输通道是否处于活跃可用态。
- `flushAllCrdtToH2(flushOpts?)` / `disposeEventCrdt(eventId)` / `setCrdtDeviceId(deviceId)` / `getCrdtDeviceId()`。

### 4.2 持久化控制器（`crdtPersistence.ts` & `crdtApi.ts`）
- `createCrdtPersistenceController(opts: CrdtPersistenceOptions): CrdtPersistenceController`：协调 IndexedDB 本地缓存与远端 HTTP 快照（防抖合并写入、维护脏行索引 `dirtyRows`、处理 `409 stale_epoch / stale_revision` 并触发 `onStaleRevision`）。
- `fetchCrdtState(eventId)` / `saveCrdtState(eventId, payload, options?)` / `defaultCrdtHttpTransport`：默认 HTTP 传输器（优先委托给 `SyncHostAdapters.snapshot`）。

### 4.3 WebRTC CRDT 同步器与分片/HLC 护栏
- `createWebRtcCrdtSynchronizerHub(opts: WebRtcCrdtHubOptions): WebRtcCrdtSynchronizerHub`：为星型拓扑中每个已连接 Peer 创建独立的 TinyBase `CustomSynchronizer`，自动完成 `Client1 -> Host -> Client2` 增量扇出、防回环、入站清洗回调（`sanitizeIncomingMessage`）与 HLC 检查。
- `createStandaloneCrdtStore(...)`：创建使用自定义时间源的独立 TinyBase `MergeableStore`。
- `crdtChunker.ts`：`CRDT_MAX_FRAME_BYTES`（`16 KiB`）、`CRDT_CHUNK_DATA_CHARS`（`12 KiB`）、`MAX_CRDT_CHUNKS_PER_MSG`（`512`）、`MAX_CRDT_PENDING_MESSAGES`（`64`）、`MAX_CRDT_TOTAL_BYTES`（`16 MiB`）、`MAX_CRDT_CHUNK_DATA_CHARS`（`256 KiB`）、`measureUtf8Bytes`、`encodeCrdtSyncFrames`、`createCrdtChunkReassembler(ttlMs = 30_000)`（支持 `peerScope` 隔离、整数边界校验与重组后 `eventId` 复验）。
- `hlcGuard.ts`：`scanStampNode`、`scanMergeableContent`、`scanSyncMessageBody`、`extractMaxHlcPtFromSnapshot`（扫描 TinyBase Stamp 中的物理时间，识别超过允许偏差的未来 HLC）。

---

## 5. 单调校准时钟（`prometheus-sync/clock`）

- **核心类 `CalibratedMonotonicClock`**（`calibratedClock.ts`）：
  - 结合本地单调时钟 `performance.now()`、本地锚点持久化与远端样本 `applyCalibrationSample(...)`，避免系统时间跳变导致 CRDT 时间戳错乱。
  - 关键阈值常量：`MAX_CLOCK_SKEW_MS = 300_000`（5 分钟）、`WITNESS_CLUSTER_WINDOW_MS = 300_000`（5 分钟）、`MAX_OFFLINE_WALL_COMPENSATION_MS = 12 * 3600 * 1000`（12 小时）、`MAX_SINGLE_WITNESS_JUMP_MS = 30 * 24 * 3600 * 1000`（30 天）。
- **注册表与辅助函数**：
  - `getCalibratedClockForEvent(eventId, env?)`、`releaseCalibratedClock(eventId)`、`clearAllCalibratedClocks()`、`migrateClockAnchor(oldEventId, newEventId)`、`computeRobustWitnessMedian(...)`
- **协议驱动 (`clockSyncProtocol.ts`)**：
  - `createClockSyncDriver(opts: ClockSyncDriverOptions)`：执行多轮 `CLOCK_SYNC_REQ`/`CLOCK_SYNC_RES` RTT 采样并取最优样本应用到本地校准时钟。

---

## 6. 传输背压与基础工具（`prometheus-sync/transport` & `prometheus-sync/utils`）

### 6.1 `DataChannelSender`（`transport/dataChannelSender.ts`）
- 维护 `high` 与 `normal` 双车道队列；对 `RTCDataChannel.bufferedAmount` 进行水位线背压等待（超时抛出 `BackpressureTimeoutError`，连接销毁抛出 `SenderAbortedError`）。
- 保证心跳与时钟校准包不会被分片大数据流饿死。

### 6.2 `crypto.ts`、`logger.ts`、`json.ts`
- **防重放与随机数**：`NonceLruCache`、`globalNonceCache`、`generateNonce`
- **对称/签名/哈希（支持无 `SubtleCrypto` HTTP 环境自动回退纯 JS 实现）**：
  - `sha256Hex`、`deriveHmacKey`、`deriveSignalingTopicHash`（Wire Protocol v2 PBKDF2-HMAC 主题哈希）、`signSignalingPayload`、`verifySignalingPayload`（fail-closed）
  - `pureJsSha256Bytes`、`pureJsSha256`、`pureJsHmacSha256Bytes`、`pureJsPbkdf2Sha256`
- **ECDH & AES-GCM & SAS**：`generateEcdhKeyPair`、`exportEcdhPublicKey`、`importEcdhPublicKey`、`deriveSharedAesKey`、`encryptSignalingData`（强制 CSPRNG 随机 IV，禁止全零回退）、`decryptSignalingData`、`computeSecurityFingerprint`（远端 `sas_verified` 不得自批准本地 `PENDING_VERIFICATION`，`sas_challenge` 禁止覆写本地指纹）
- **ECDSA**：`generateEcdsaKeyPair`、`exportEcdsaPublicKey`、`importEcdsaPublicKey`、`signDataEcdsa`、`verifyDataEcdsa`
- **Host 控制面非对称签名与防劫持 (`v0.3.0`)**：
  - `computeHostKeyFingerprint(signingPubKey)`（SHA-256 前 16 位小写 hex，纯 JS 同步可用，适合二维码 `&hp=` 指纹钉扎）
  - `buildHostAuthorityCanonicalPayload(payload)`、`signHostAuthorityPayload(privateKey, payload)`、`verifyHostAuthorityPayload(signingPubKey, payload, signature)`
  - `SignalingChannel` 对携带 `hostSignature` / `hostSigningPubKey` / `hostKeyFingerprint` 的 `epoch_beacon`、`host_hello`、`host_heartbeat`、`host_takeover`、`epoch_superseded` 强制校验一致性和 ECDSA 签名（失败直接丢弃）
  - `hostElection` 新增 `MAX_UNVERIFIED_EPOCH_JUMP = 1000` 单步跳变护盾与异源 `hostUserId` / `authoritativeEventId` 拒收栅栏，防止偷窥邀请码的攻击者一包 `hostEpoch = 1e9` 踢下线真 Host
  - `discoverRoomWitness` 支持可选 `expectedHostKeyFingerprint` 并返回 `signalingReachable`、`beaconOnly`、`hostSignatureVerified`、`hostKeyFingerprint`、`hostKeyMatchesPin`
  - `epochStore` 新增 `hostKeyFingerprint` 持久化与 `migrateEpochWitnessCode(oldCode, newCode)` 迁移工具
- **诊断日志 (`logger.ts`)**：`createLogger(tag)`、`setDiagnosticsEnabled(enabled)`、`setDiagnosticsAppName(name)`、`diagnosticLogs`、`clearDiagnosticLogs()`、`exportDiagnosticReport(extraContext?)`
- **安全解析 (`json.ts`)**：`safeJsonParse<T>(raw, guard?)`

---

## 7. 宿主后端最小对端契约（可选）

如果宿主希望提供**服务端备份、防篡改票据校验与局域网离线信令**（纯离线 PWA 模式可跳过）：

| 对端能力 | 说明 | 对应适配器 / 默认行为 |
| :--- | :--- | :--- |
| **局域网 WS 信令中继** | `WS /ws/signal/{room}`：按 `{room}` 广播文本帧给同房间除发送方外的所有在线客户端（纯转发，无需解析密文） | `SignalingChannel` 自动伴随挂载 |
| **WebRTC 握手票据签发/校验** | 签发绑定 `userId`、`roomId` 与 `sha256(ecdhPublicKey)` 的短期签名票据并验证 | `identity.getHandshakeTicket` / `identity.verifyTicket` |
| **CRDT 状态快照读写** | 持久化 `MergeableStore` 快照 `[tablesStamp, valuesStamp]`，校验 `hostEpoch` 与 `snapshotRevision` 并在过期时返回 `409 stale_epoch / stale_revision` | `snapshot.fetchSnapshot` / `snapshot.pushSnapshot`（默认回退 `/api/events/{eventId}/crdt-state`） |

---

## 8. 新项目接入最小闭环示例

```ts
import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt,
  useSyncRoomRuntime
} from 'prometheus-sync'

// 1. 隔离命名空间（必须与 ScoutingPro27 等已有应用区分）
configureSyncNamespace('acme-field-sync')

// 2. 接入宿主适配器
configureSyncHostAdapters({
  identity: {
    getIdentity: () => ({ userId: 'u-1', username: 'Alice', token: 'jwt-token' }),
    getAuthToken: () => 'jwt-token',
    getHandshakeTicket: async () => null, // 若有后端则请求握手票据
    verifyTicket: async () => ({ valid: true }),
    verifyToken: async () => ({ valid: true, userId: 'u-1', username: 'Alice' })
  },
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: () => () => {}
  },
  snapshot: {
    fetchSnapshot: async (roomId) => {
      const res = await fetch(`/api/rooms/${roomId}/crdt`)
      return res.ok ? res.json() : null
    },
    pushSnapshot: async (roomId, payload, opts) => {
      const res = await fetch(`/api/rooms/${roomId}/crdt`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: opts?.keepalive
      })
      return res.json()
    }
  }
})

// 3. 创建 CRDT Handle 并监听业务表变更，再挂载到 Room Runtime
const crdt = getOrCreateEventCrdt('room-uuid-1', { inviteCode: 'ABC123' })
await crdt.hydrateFromH2()

crdt.store.addTableListener('records', () => {
  // 将 TinyBase 表投影到你自己的 React/Vue/Pinia Store
})
```
