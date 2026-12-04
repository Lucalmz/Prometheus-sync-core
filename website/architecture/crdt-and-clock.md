# CRDT 分片、背压流控与时钟校准

## 1. 双车道队列与 16 KiB 分片策略

WebRTC SCTP 单消息体积过高或缓冲区长期阻塞，会直接导致心跳超时假断连或通道崩溃。`prometheus-sync` 从传输层与 CRDT 编码层同时治理该问题：

<DualLaneVisualizer />

- **分片参数 (`crdtChunker.ts`)**：
  - `CRDT_MAX_FRAME_BYTES = 16 KiB`（单帧协议上限）
  - `CRDT_CHUNK_DATA_CHARS = 12 KiB`（按 UTF-8 字节安全切分且避免拆断 Unicode 代理对）
  - `createCrdtChunkReassembler(ttlMs = 30_000)`：支持乱序到达分片重组与 30 秒过期垃圾回收。
- **双车道流控 (`DataChannelSender`)**：
  - `highQueue` 专供 `PING`、`PONG`、`CLOCK_SYNC_REQ`、`CLOCK_SYNC_RES`、`FORCE_CLOCK_RESYNC` 抢占出队；
  - `queue` 承载业务消息与 12 KiB CRDT 分片；
  - 高低水位线：`BUFFER_HIGH_WATERMARK = 32 KiB`、`BUFFER_LOW_WATERMARK = 16 KiB`、`MAX_PAYLOAD_SIZE = 64 KiB`、`MAX_BACKPRESSURE_TIMEOUT = 5000ms`。

---

## 2. 单调校准时钟 (`CalibratedMonotonicClock`)

TinyBase `MergeableStore` 的单元格冲突裁决依赖 HLC（Hybrid Logical Clock）。在赛场场景下，经常出现某台离线平板系统时间被手动改错或主板电池掉电归零的问题——如果直接信任 `Date.now()`，一个系统时间快了 1 天的设备写入的记录会“永久锁定”后续其他设备的合法更新。

`CalibratedMonotonicClock` 的解决思路：
1. **单调递增基线**：进入会话锚定后，时间推进依赖单调时钟 `performance.now()` 的差值，不受运行期系统时间回拨或跳变影响。
2. **多轮 RTT 校准驱动 (`createClockSyncDriver`)**：Client 连上 Host 后发送 `CLOCK_SYNC_REQ` 并以最小 RTT 样本估算时钟偏移，锚定持久化至 `clockAnchorPrefix`。
3. **跨设备中位数防呆 (`computeRobustWitnessMedian`)**：支持参考同房间多设备 HLC 见证窗口（`WITNESS_CLUSTER_WINDOW_MS = 5 分钟`）与上限护栏（`MAX_OFFLINE_WALL_COMPENSATION_MS = 12 小时`、`MAX_SINGLE_WITNESS_JUMP_MS = 30 天`）。

---

## 3. 入站 HLC 偏移拦截 (`hlcGuard.ts`)

在真正将远端 `CRDT_SYNC_MSG` 应用到本地 `MergeableStore` 之前，`webrtcCrdtSynchronizer.ts` 会调用 `scanSyncMessageBody` 对整棵 Stamp 树扫描：
- 若检测到入站物理时间戳超前本地校准时钟超过 `MAX_CLOCK_SKEW_MS (300_000 ms / 5 分钟)`：
  - 直接拒收并丢弃该帧（阻止未来时间戳污染本机与星型广播）；
  - 触发 `onFutureClockSkew` 回调，由 Host 侧下发 `FORCE_CLOCK_RESYNC` 要求对端重新校准时钟。

---

## 4. IndexedDB + HTTP 防抖持久化 (`crdtPersistence.ts`)

- **冷启秒开**：应用启动通过 `initLocalPersistence()` 立即从 IndexedDB 恢复离线本地状态；
- **防抖合并远端落盘**：本地或远端写入 `MergeableStore` 后，控制器自动追踪受影响表与行 ID（`dirtyRows`），按 `DEFAULT_CRDT_DEBOUNCE_MS = 1500ms` 与 `DEFAULT_CRDT_MAX_WAIT_MS = 5000ms` 合并推送到 `SyncHostAdapters.snapshot.pushSnapshot`。
- **并发冲突保护**：服务端返回 `409 stale_epoch / stale_revision` 时触发 `onStaleRevision`，防止旧数据覆盖新版本快照。
