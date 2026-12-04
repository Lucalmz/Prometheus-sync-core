# 快速上手与安装

## 1. 安装

`prometheus-sync` 仅以 `mqtt` 和 `tinybase` 作为运行时依赖，不绑定任何 UI 或状态管理库：

```bash
npm install prometheus-sync mqtt tinybase
```

支持主入口统一导入或按模块子路径导入（均附带完整 TypeScript `.d.ts` 类型声明）：

| 导入路径 | 适用场景 |
| :--- | :--- |
| `prometheus-sync` | 主入口统一导入全部 API 与类型 |
| `prometheus-sync/sync` | `configureSyncNamespace`、`configureSyncHostAdapters`、`useSyncRoomRuntime`、线协议类型 |
| `prometheus-sync/webrtc` | `createWebRtcService`、`SignalingChannel`、主备选举、ICE/TURN 与自愈 |
| `prometheus-sync/crdt` | `getOrCreateEventCrdt`、持久化控制器、WebRTC CRDT Hub、分片与 HLC 护栏 |
| `prometheus-sync/clock` | `CalibratedMonotonicClock`、时钟锚点管理与 RTT 校准驱动 |
| `prometheus-sync/transport` | `DataChannelSender` 双车道背压队列 |
| `prometheus-sync/utils` | 加解密/签名原语、诊断日志收集器、`safeJsonParse` |

---

## 2. 第一步：配置独立命名空间（必做）

为保持与早期版本的线协议兼容，`DEFAULT_SYNC_NAMESPACE_CONFIG` 默认使用 `'scoutingpro27'` 前缀。**新建应用务必在启动期调用 `configureSyncNamespace(...)`**：

```ts
import { configureSyncNamespace } from 'prometheus-sync/sync'

configureSyncNamespace('my-app-sync')
```

传入 `'my-app-sync'` 后，内核会自动派生并隔离以下全部资源，避免不同应用在公共 MQTT Broker 上串房或覆盖本地持久化数据：
- MQTT 信令 Topic 前缀：`my-app-sync/signal`
- 房间哈希与密钥盐：`topicHashSuffix: '-my-app-sync'`、`pbkdf2Salt: 'my-app-sync'`、`hkdfSalt: 'my-app-sync-signaling'`
- DataChannel 标签：`my-app-sync-data` / `my-app-sync-data-virtual`
- 持久化键前缀：`my-app-sync_crdt_`（IndexedDB）、`my-app-sync_clock_anchor_`、`my-app-sync_verified_sas_` 等

---

## 3. 第二步：注入宿主适配器与创建 CRDT 实例

```ts
import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt
} from 'prometheus-sync'

configureSyncNamespace('my-app-sync')

configureSyncHostAdapters({
  platform: {
    // 移动端严禁参与 Host 选举
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: () => () => {}
  }
})

// 创建或复用房间 CRDT Handle（内置 TinyBase MergeableStore + 校准时钟 + 持久化）
const handle = getOrCreateEventCrdt('room-101', {
  inviteCode: 'RM101A',
  enableIndexedDb: true,
  enableHttp: false // 若需服务端快照持久化，配置 snapshot 适配器并设为 true
})

await handle.hydrateFromH2()
```

---

## 4. 第三步：挂载房间运行时与业务表监听

实际产品中建议使用 `useSyncRoomRuntime` 将 WebRTC 会话生命周期与 CRDT Synchronizer Hub 串联，同时监听 TinyBase `MergeableStore` 的表变更事件投影到你的 UI 状态（React / Vue / Svelte Store）：

<QuickstartWorkbench />

---

## 5. 常见集成检查清单

- **是否禁止了移动端当 Host？** 确保 `platform.isMobileDevice()` 在手机/平板端返回 `true`，防止移动端切后台导致整个房间掉线。
- **是否将业务消息加入了 `blockedSignalingTypes`？** 避免大体积业务 JSON 意外走公网 MQTT 信令通道。
- **是否处理了 `PENDING_VERIFICATION` UI？** 在 `onSasVerificationRequired` 回调里弹窗展示 6 位 SAS 指纹，并让用户点击调用 `rtc.confirmSas(peerId)` 或 `rtc.rejectSas(peerId)`。
- **完整符号清单**：请继续查阅 [完整 API 参考](/api) 与 [宿主适配器与后端契约](/guide/adapters)。
