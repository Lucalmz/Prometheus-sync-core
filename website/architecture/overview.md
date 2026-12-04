# 分层架构与边界设计

## 1. 四层架构设计

`prometheus-sync` 严格采用 **Ports & Adapters（六边形架构）** 与分层依赖原则，所有下层模块绝不反向依赖上层业务逻辑或具体 UI 框架：

<PrometheusHeroVisual />

| 层级 | 职责边界 | 核心源码目录 |
| :--- | :--- | :--- |
| **宿主层（外部）** | UI 组件、Store 状态映射、业务 Schema 与后端 API 实现 | 宿主项目（如 `ScoutingPro27/services/scoutingSync/`） |
| **L4 · 协调运行时** | 命名空间隔离、`SyncHostAdapters` 注入、统一驱动房间与 CRDT 生命周期 | `src/sync/` |
| **L3 · 状态与时间** | TinyBase `MergeableStore`、IndexedDB + HTTP 防抖持久化、单调校准时钟、HLC 护栏 | `src/crdt/`、`src/clock/` |
| **L2 · 传输与安全** | Peer 管理、ECDH + SAS 信任门禁、双车道背压队列、AES-GCM 虚拟隧道 | `src/webrtc/peerManager.ts`、`src/transport/` |
| **L1 · 信令与仲裁** | MQTT Failover + LAN WS 双栈加密信令、Epoch Fencing、`compareHostAuthority` | `src/webrtc/signaling.ts`、`hostElection.ts`、`epochStore.ts` |

---

## 2. 核心设计取舍（Design Tradeoffs）

1. **为什么采用 Host-Star 拓扑而非全网 Mesh？**
   - 在真实赛场环境中，一台桌面端（队长或数据台电脑）往往比 6～12 台手机同时互连更稳定；星型结构下手机端只需维持 **1 条** DataChannel 连接，极大降低移动设备电耗与 NAT 打洞失败率。
   - 借助 TinyBase `CustomSynchronizer` 的星型扇出模型，`Client A -> Host -> Client B` 的增量传播天然无回环（Zero Echo Loops）。
2. **为什么移动端强禁担任 Host？**
   - 手机浏览器切换后台或熄屏后系统会挂起 JS 定时器与 WebRTC 套接字。内核通过 `platform.isMobileDevice()` 强制将 Host 竞选权限制在桌面端/固定节点。
3. **为什么保留虚拟 DataChannel（`VirtualDataChannel`）？**
   - 校园网、赛场公共 Wi-Fi 或企业防火墙常封锁 UDP 端口且未配置有效 TURN。内核宁可在通道降级时走信令隧道加密传输（AES-256-GCM），保证业务不中断，待后台静默探测恢复原生直连后再用 `startDrain(5000, 1000)` 无感热切回。
4. **为什么同时提供 `API.md` 边界与 `SyncNamespaceConfig`？**
   - 避免后续宿主复用或自己再建 App 时，因共用了公共 MQTT Broker 而意外互收对方信令，或覆盖本地同名 `localStorage`/`IndexedDB` 存储。
