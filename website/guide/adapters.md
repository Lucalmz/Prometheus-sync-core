# 宿主适配器与后端契约

`prometheus-sync` 通过 `SyncHostAdapters`（8 个端口接口）实现核心同步逻辑与业务系统的彻底解耦。你可以只注入关心的端口，其余自动使用内核内置的内存/TOFU 默认实现。

---

## 1. 8 大宿主端口全览

| 端口 | 关键方法 / 字段 | 默认回退行为 | 生产接入建议 |
| :--- | :--- | :--- | :--- |
| **`identity`** | `getIdentity`, `getAuthToken`, `getHandshakeTicket`, `verifyTicket`, `verifyToken`, `authenticateCredentials` | 从 `localStorage[storageKeys.authUser]` 读取身份；票据校验默认返回失败 | 接入你自己的 JWT 登录态与 WebRTC 握手票据接口 |
| **`snapshot`** | `fetchSnapshot(roomId)`, `pushSnapshot(roomId, payload, options)` | 回退到相对路径 `GET/PUT /api/events/{eventId}/crdt-state` | **强烈建议显式实现**，以对接自有后端路径和错误处理 |
| **`platform`** | `isMobileDevice`, `isStaticCloudHost`, `getNetworkInfo`, `registerBeforeLogoutHook` | `isMobileDevice() => false` | 必须准确返回移动端标识，并接通账号登出前自动 `flush` 清理 |
| **`trust`** | `getOrCreateDeviceIdentity`, `evaluatePeerKeyTrust`, `savePeerTrustRecord` | 进程内内存 TOFU（刷新页面后重置） | 建议持久化到 IndexedDB，防止刷新后重复弹窗核对 SAS |
| **`notifications`** | `onDirectMessageReceived` | 无操作 | 接入全局消息收件箱 / Toast |
| **`records`** | `persistSyncedRecords` | 无操作 | 若保留传统 `SYNC_DATA` 批同步管道，用于 Host 侧写库 |
| **`webrtc`** | `blockedSignalingTypes`, `customMessageHandlers` | 拦截基础控制帧 | 注入自定义 DataChannel 插件（如照片/附件分片）并加入黑名单 |
| **`crdt`** | `excludedDiffTables` | 默认排除 `['member_identities']` | 将需要仅通过快照同步、不走增量 Diff 的系统表放入排除列表 |

---

## 2. 宿主后端需要提供什么（最小对端契约）

如果只是验证纯前端离线协作（只依赖公共 MQTT + IndexedDB），**后端可以为 0**；如果要上线到生产级（有账号权限、防伪造、中央数据库冷备与局域网零公网同步），后端只需要补齐 **3 个轻量化能力**：

### 2.1 局域网 WebSocket 信令中继
- **端点**：`WS /ws/signal/{room}`
- **职责**：纯无状态文本帧广播——收到某连接发来的文本帧后，原样广播给同一 `{room}` 内除发送方外的其他在线连接。
- **特点**：后端**不需要**解析或验证内部加密信封格式（端侧 `SignalingChannel` 自带 HMAC-SHA256 与 `NonceLruCache` 防篡改防重放）。

### 2.2 WebRTC 握手票据签发与验签
- **签发**：校验用户登录态与房间成员权限后，将 `userId`、`roomId`、`sha256Hex(ecdhPublicKey)` 绑定签发短期 JWT（例如 180 秒 TTL）。
- **校验**：解析票据并比对对端传来的 `ecdhPublicKey` 指纹与当前房间归属，返回 `{ valid: true, userId, username, eventId }` 或 `{ valid: false, error }`。

### 2.3 CRDT 状态快照读写（含并发版本保护）
- **`fetchSnapshot` (`GET`)**：返回 `{ exists, eventId, hostEpoch, snapshotRevision, snapshot, updatedAt }`。
- **`pushSnapshot` (`PUT`)**：接收 `{ hostEpoch, snapshotRevision, snapshot, dirtyRows, fullProjection }`：
  - 必须校验 `hostEpoch` 与 `snapshotRevision`，若落后于服务端已持久化版本，返回 **HTTP `409`** 与 `{ saved: false, stale: true, error: 'stale_epoch' | 'stale_revision', hostEpoch, snapshotRevision }`。
  - **关键安全约束**：建议校验“仅房间真实 Host 允许抬升 `hostEpoch`”，并对普通成员提交的只读表或他人的签名行做服务端净洗（可参考 `ScoutingPro27` 后端 `CrdtProjectionService` 设计）。

---

## 3. 注册自定义 DataChannel 插件

不需要修改 `prometheus-sync` 源码，即可通过 `registerWebRtcMessageHandler` 扩展任意新业务帧（如大照片分片、实时战术画板指令）：

```ts
import { registerWebRtcMessageHandler, type WebRtcCustomMessageHandler } from 'prometheus-sync'

const whiteboardPlugin: WebRtcCustomMessageHandler = {
  id: 'whiteboard-strokes',
  canHandle: (type) => type === 'WB_STROKE_DELTA',
  handle: async (ctx, msg, senderId) => {
    // Host 收到某端画笔增量后可广播给其他客户端
    if (ctx.isHostMode()) {
      await ctx.sendMessage(msg) // targetId 留空即广播
    }
    ctx.callbacks.onCustomMessage?.(msg, senderId)
    return true
  }
}

registerWebRtcMessageHandler(whiteboardPlugin)
```
