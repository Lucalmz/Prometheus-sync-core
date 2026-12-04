# 从零构建一个 Scouting / 现场采集应用

如果你打算用 `prometheus-sync` 从零打造一个全新的赛事侦察（Scouting）或现场协同 App，下面的分层建议与工时评估可以直接拿来做排期参考。

---

## 1. 内核已经为你省下了什么？

如果不使用独立内核，从零手写一套能在真实赛场热点、VPN 与手机切后台场景下稳定工作的 P2P + CRDT 同步引擎，通常需要 **4～6 周** 高风险底层研发与真机排障（覆盖 STUN/TURN、Symmetric NAT、防火墙降级隧道、时钟漂移导致 LWW 失效、SCTP 拥塞假死与主备脑裂）。

`prometheus-sync` 已将这些能力封装完毕，你的工程聚焦在 **宿主胶水 + 业务模型 + 用户界面** 即可。

---

## 2. 推荐的新项目分层架构

```text
my-scouting-app/
├── frontend/
│   ├── src/
│   │   ├── sync/                 # 宿主同步接入层（参照 ScoutingPro27/services/scoutingSync）
│   │   │   ├── setupSync.ts      # 调用 configureSyncNamespace + configureSyncHostAdapters
│   │   │   ├── crdtSchema.ts     # 定义你自己的 TinyBase 表结构（如 match_records, pit_records）
│   │   │   ├── storeBridge.ts    # TinyBase <-> React/Vue Store 双向投影
│   │   │   └── roomRuntime.ts    # 封装 useSyncRoomRuntime 绑定 UI 状态
│   │   ├── stores/               # 前端业务状态管理
│   │   └── views/                # 登录、扫码进房、SAS 确认弹窗、侦察表单、榜单分析
└── backend/                      # 可选（若纯 PWA 离线模式可省略）
    ├── auth & rooms              # JWT 登录、创建/加入房间
    ├── ws/signal/{room}          # 几十行代码的 WebSocket 房间消息转发
    ├── webrtc/ticket             # 握手票据签发与指纹校验
    └── crdt-state                # 快照存储 + 409 stale_epoch/revision 校验
```

---

## 3. 分档位工作量评估（按 1 名全栈开发者）

### 档位 A：能上赛场“收集 + 汇总 + 导出”的可用 MVP（约 **1.5～2 周 / 8～12 人天**）
- **最小后端（2～3 天）**：账号登录、房间邀请码管理、`WS /ws/signal/{room}` 转发、票据接口与 JSON 快照接口（纯离线 PWA 模式可省至 0 天）。
- **业务同步接入层（2～3 天）**：定义 2～3 张 TinyBase 核心表 + 实现 `SyncHostAdapters` + 编写 `storeBridge` 与 `useSyncRoomRuntime` 绑定。
- **核心界面（4～6 天）**：登录/扫码加入、连接与 SAS 核验弹窗、1 套赛季固定表单、本地记录列表与 CSV 导出。

### 档位 B：达到 `ScoutingPro27` 同级“防作弊、可自定义、全分析”产品（再加 **3～5 周**）
- **服务端强一致投影与权限隔离（4～6 天）**：Host 独占表防护、记录级 ECDSA 防伪造验签、快照投影进关系数据库表。
- **自定义字段与公式引擎（5～7 天）**：表单构建器、安全公式解析与依赖环检测。
- **官方数据对接与战术分析（4～6 天）**：对接 TBA / FTC Events 拉取官方赛程与队伍列表，计算 OPR / EPA 与联队模拟。
- **弱网多机联调与 E2E（4～6 天）**：桌面 Host + 多台移动设备在热点、弱网、照片分片下的自动化 E2E 验证。
