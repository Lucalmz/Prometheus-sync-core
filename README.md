# prometheus-sync

**Prometheus Sync (普罗米修斯)** — 独立、零框架依赖（无 Vue / Pinia）的 P2P WebRTC + TinyBase CRDT + 单调校准时钟同步内核 SDK。

> **项目定位**：面向“单权威主机 + 多移动/桌面终端”离线优先协作场景的**通用同步内核**，负责双栈信令、主备选举、ECDH+SAS 门禁、穿透兜底与 CRDT 同步，不包含 UI 组件、业务表 Schema 或服务端实现。完整定位边界与全量接口参考请查阅 **[`API.md`](API.md)**。

## 特性

- **双栈混合信令 (`SignalingChannel`)**：支持公网 MQTT Failover（EMQX / HiveMQ / Mosquitto）与局域网 WebSocket（`/ws/signal/{room}`）双发、PBKDF2 衍生 HMAC 主题哈希（Wire Protocol v2 `deriveSignalingTopicHash`）、全载荷 fail-closed HMAC-SHA256 验签、`NonceLruCache` 防重放及保留任期信标（`epoch_beacon`）。
- **主备选举与 Epoch Fencing (`hostElection` / `epochStore`)**：基于确定性 UTF-16 码点序 `compareHostAuthority` 的全序主机仲裁、ECDSA P-256 控制面非对称签名与二维码公钥指纹钉扎（`&hp=`）、异源 `hostUserId` / `authoritativeEventId` 拒收栅栏、`MAX_UNVERIFIED_EPOCH_JUMP` 单步跳变护盾（防 `1e9` 封顶踢人 DoS）、`MAX_VALID_HOST_EPOCH` 纪元上下界围栏、防低纪元元数据覆写、`migrateEpochWitnessCode` 旧码迁移、跨设备接管任期递增与 `HOST_LEAVING` 优雅退场。
- **ECDH + SAS 信任门禁与虚拟隧道 (`sasManager` / `virtualDataChannel`)**：P-256 ECDH 密钥交换、严格本地确认的 SAS 指纹队列门禁（禁止远端 `sas_verified` 自批准与 `sas_challenge` 指纹篡改）、带方向标签（`c2h`/`h2c`）与 IV/序号滑动窗口防重放的 AES-256-GCM 虚拟 DataChannel 兜底与无感热切回。
- **ICE 优先级优化与自适应心跳 (`iceCandidateOptimizer` / `connectivity` / `clientHeartbeat`)**：IPv6/直连优先、代理出口降权、对称 NAT 端口预测、分段 TURN 升级及防重入、唯一时间戳的 RTT 自适应心跳恢复。
- **TinyBase CRDT 同步与安全护栏 (`crdtStore` / `crdtChunker` / `hlcGuard`)**：16 KiB UTF-8 真实字节安全分片与按 `peerScope` 隔离的乱序重组、`MAX_CLOCK_SKEW_MS` HLC 未来偏移拦截、IndexedDB + HTTP 防抖持久化控制器。
- **Ports & Adapters 宿主解耦 (`SyncHostAdapters` / `SyncNamespaceConfig` / `useSyncRoomRuntime`)**：通过配置命名空间和宿主适配器即可嵌入任意 Web / 桌面 / Node 测试环境。

## 安装

```bash
npm install prometheus-sync mqtt tinybase
```

## 快速上手

```ts
import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  useSyncRoomRuntime,
  getOrCreateEventCrdt
} from 'prometheus-sync'

// 1. 配置隔离命名空间（Topic 前缀、PBKDF2 Salt、存储键前缀等）
configureSyncNamespace('my-app-sync')

// 2. 注入宿主适配器（身份认证、平台探测、设备信任、持久化快照等）
configureSyncHostAdapters({
  identity: {
    getIdentity: () => ({ userId: 'u1', username: 'Alice', token: 'jwt' }),
    getAuthToken: () => 'jwt',
    getHandshakeTicket: async (roomCode, ecdhPublicKey) => null,
    verifyTicket: async () => ({ valid: true, userId: 'u2', username: 'Bob' }),
    verifyToken: async () => ({ valid: true, userId: 'u1', username: 'Alice' })
  }
})

// 3. 创建或挂载房间运行时与 CRDT 状态库
const handle = getOrCreateEventCrdt('room-1')
```

## 开发与校验

```bash
npm run type-check
npm test
npm run build
npm pack --dry-run
```

## 本地联调（npm link）

```bash
# 在 Prometheus-sync 目录
npm run build
npm link

# 在宿主前端目录（例如 ScoutingPro27/frontend）
npm link prometheus-sync
```

## 发布到 npm Registry

### 方式一：本地手动发版（需 npm 账号 + 2FA）

```bash
npm login
npm version patch   # 或 minor / major
npm publish --access public
```

### 方式二：GitHub Actions CI 自动发版（支持 npm OIDC Trusted Publishing 或 `NPM_TOKEN`）

仓库已包含 [`.github/workflows/publish.yml`](.github/workflows/publish.yml)：推送 `v*` 标签（例如 `git tag v0.3.1 && git push --tags`）或在 Actions 页面手动触发时，会自动执行 `npm run type-check`、`npm test`、`npm run build` 并发布到 npm Registry。

