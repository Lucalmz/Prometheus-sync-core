export interface DocPageZhOverlay {
  title: string
  lead: string
  sections?: Record<
    string,
    {
      heading?: string
      summary?: string
      params?: Record<string, string>
      returns?: string
      notes?: string[]
      table?: {
        headers?: string[]
        rows?: string[][]
      }
    }
  >
}

export const DOC_GROUP_LABELS_ZH: Record<string, string> = {
  start: '快速开始',
  sync: '同步与配置',
  webrtc: 'WebRTC 与信令',
  crdt: 'CRDT 与持久化',
  core: '时钟、传输与工具',
  backend: '后端契约'
}

export const DOC_PAGE_OVERLAYS_ZH: Record<string, DocPageZhOverlay> = {
  'ai-guide': {
    title: '概览与 AI 指南',
    lead: '复制或下载这份纯英文 Markdown 规范，直接粘贴给任意 AI 编程助手即可获得准确、零幻觉的 prometheus-sync 接入上下文。'
  },
  quickstart: {
    title: '快速开始',
    lead: '安装内核及其两个运行时依赖，隔离独立命名空间，仅注入需要覆写的宿主端口，并挂载 TinyBase CRDT 房间。',
    sections: {
      install: {
        heading: '安装运行时依赖',
        summary: 'prometheus-sync 运行时仅依赖 mqtt 与 tinybase，零 Vue、React、Pinia 或 Redux 耦合。'
      },
      'minimal-boot': {
        heading: '最小启动顺序',
        summary: '在调用 getOrCreateEventCrdt 或 useSyncRoomRuntime 之前，先于应用入口执行一次命名空间隔离与适配器注入。'
      },
      checklist: {
        heading: '上线前自检清单',
        summary: '部署到真实设备前请逐项确认以下四条约束。',
        notes: [
          '务必调用 configureSyncNamespace(...)，避免与历史默认命名空间 scoutingpro27 发生 MQTT Topic 或存储键冲突。',
          '手机与平板上的 platform.isMobileDevice() 必须返回 true，防止后台挂起导致活跃 Host 掉线。',
          '在 onSasVerificationRequired 回调中展示 6 位核验指纹，并绑定 confirmSas(peerId) 与 rejectSas(peerId)。',
          '将业务自定义消息类型加入 webrtc.blockedSignalingTypes，防止大包误入公网 MQTT 信令频道。'
        ]
      }
    }
  },
  entrypoints: {
    title: '包导出入口',
    lead: '既支持从根入口一次性引入全部 API，也可按子路径按需导入；所有入口均附带完整 ESM .js 与 TypeScript .d.ts 声明。',
    sections: {
      'subpath-exports': {
        heading: '可用子路径导出',
        summary: 'package.json 已声明 sideEffects: false，支持现代打包器干净 Tree-shaking。',
        table: {
          headers: ['导入路径', '对应源码', '主要导出'],
          rows: [
            ['prometheus-sync', 'src/index.ts', '聚合导出全部模块与类型声明'],
            ['prometheus-sync/sync', 'src/sync/index.ts', 'configureSyncNamespace、configureSyncHostAdapters、useSyncRoomRuntime、协议类型'],
            ['prometheus-sync/webrtc', 'src/webrtc/index.ts', 'createWebRtcService、SignalingChannel、compareHostAuthority、epochStore、ICE/TURN、VirtualDataChannel'],
            ['prometheus-sync/crdt', 'src/crdt/index.ts', 'getOrCreateEventCrdt、createCrdtPersistenceController、createWebRtcCrdtSynchronizerHub、分片与 HLC 守卫'],
            ['prometheus-sync/clock', 'src/clock/index.ts', 'CalibratedMonotonicClock、createClockSyncDriver、computeRobustWitnessMedian'],
            ['prometheus-sync/transport', 'src/transport/index.ts', 'DataChannelSender、BackpressureTimeoutError、SenderAbortedError'],
            ['prometheus-sync/utils', 'src/utils/index.ts', 'NonceLruCache、加解密/HMAC/ECDH/ECDSA 原语、safeJsonParse、日志收集器']
          ]
        }
      }
    }
  },
  architecture: {
    title: '架构与边界',
    lead: '四层单向依赖架构将信令、加密传输、CRDT 状态收敛与宿主业务逻辑彻底隔离。',
    sections: {
      layers: {
        heading: '四层架构栈',
        summary: '底层内核永不反向依赖 UI 框架、业务表 Schema 或服务端接口。',
        table: {
          headers: ['层级', '源码目录', '职责边界'],
          rows: [
            ['L4 · 运行时与端口', 'src/sync/', '命名空间隔离、SyncHostAdapters 注入、房间生命周期总控'],
            ['L3 · 状态与时钟', 'src/crdt/, src/clock/', 'TinyBase MergeableStore、IndexedDB + HTTP 快照、单调时钟与 HLC 守卫'],
            ['L2 · 传输与安全', 'src/webrtc/, src/transport/', '连接管理、ECDH+SAS 隔离门禁、双车道背压流控、AES-GCM 虚拟隧道'],
            ['L1 · 信令与仲裁', 'src/webrtc/signaling.ts, hostElection.ts, epochStore.ts', 'MQTT 容灾 + 局域网 WS 双发、HMAC 信封签名、Epoch Fencing']
          ]
        }
      },
      tradeoffs: {
        heading: '为何选择 Host-Star 而非全网 Mesh',
        summary: '在弱网赛场或现场 Wi-Fi 下，由单台稳定桌面主机承担星型扇出能显著降低移动端耗电与穿透失败率。',
        notes: [
          '每台移动终端仅需维护 1 条到 Host 的 DataChannel，而非 N-1 条 Mesh 连接。',
          'TinyBase CustomSynchronizer 自动完成 Client A → Host → Client B 增量扇出并天然防回环。',
          '当 UDP 被拦截且无 TURN 可用时，自动降级为信令层加密 VirtualDataChannel，直连恢复后静默热切回。'
        ]
      }
    }
  },
  namespace: {
    title: '命名空间配置',
    lead: '为共享同一公网 Broker 或同源调试环境的多个应用彻底隔离 MQTT Topic 前缀、加密盐、DataChannel 标签与本地存储键。',
    sections: {
      configureSyncNamespace: {
        summary: '设置当前激活的全局命名空间。传入字符串会自动派生全部 Topic、盐值、通道标签与存储键前缀。',
        params: {
          input: '命名空间标识字符串（如 "acme-sync"），或按需局部覆写任意字段与 storageKeys 的配置对象。'
        },
        returns: '规范化后的当前激活 SyncNamespaceConfig 对象。',
        notes: [
          'DEFAULT_SYNC_NAMESPACE_CONFIG 默认使用 "scoutingpro27" 以保持历史线协议兼容；新项目请务必显式覆写。'
        ]
      },
      SyncNamespaceConfig: {
        summary: 'configureSyncNamespace、createSyncNamespaceConfig 与 getSyncNamespaceConfig 返回的完整配置契约。',
        params: {
          namespace: '逻辑应用命名空间标识。',
          clientIdPrefix: '自动生成的 MQTT Client ID 前缀。',
          topicPrefix: 'MQTT 信令主题根路径（默认 "${ns}/signal"）。',
          topicHashSuffix: '参与 PBKDF2-HMAC-SHA256 topic-v2 主题派生（deriveSignalingTopicHash）的域后缀。',
          pbkdf2Salt: 'PBKDF2 派生信令 HMAC 密钥时使用的盐值。',
          hkdfSalt: 'HKDF 密钥派生盐值。',
          ecdhFallbackSeedPrefix: '缺乏 SubtleCrypto 时的回退种子前缀。',
          dataChannelLabel: '原生 RTCDataChannel 标签名。',
          virtualDataChannelLabel: '加密信令虚拟隧道通道标签名。',
          storageKeys: '包含 SAS 信任、Epoch、Broker 配置、设备身份、CRDT IndexedDB、时钟锚点与登录用户等 9 组存储键前缀。'
        }
      },
      'namespace-helpers': {
        heading: '辅助函数',
        summary: '纯函数构造器、全局读取器与测试环境重置工具。',
        notes: [
          'createSyncNamespaceConfig 构造规范化配置对象而不修改全局状态。',
          'resetSyncNamespaceConfig 将全局配置还原为 DEFAULT_SYNC_NAMESPACE_CONFIG，主要用于单元测试清理。'
        ]
      }
    }
  },
  adapters: {
    title: '宿主适配器（8 组端口）',
    lead: '通过 Ports & Adapters 六边形架构将同步内核与账号鉴权、后端 API、平台探测、设备信任库及自定义 DataChannel 插件解耦。',
    sections: {
      configureSyncHostAdapters: {
        summary: '增量合入 8 组宿主端口的任意子集；未提供的端口自动回退到内核内置内存 / TOFU 默认实现。',
        params: {
          identity: 'getIdentity、getAuthToken、getHandshakeTicket、verifyTicket、verifyToken 及可选 authenticateCredentials。',
          snapshot: '可选 fetchSnapshot(roomId) 与 pushSnapshot(roomId, payload, { keepalive })；默认请求 /api/events/{eventId}/crdt-state。',
          platform: 'isMobileDevice、isStaticCloudHost、可选 getNetworkInfo 及 registerBeforeLogoutHook(hook) => unsubscribe。',
          trust: 'getOrCreateDeviceIdentity、evaluatePeerKeyTrust、savePeerTrustRecord；默认 TOFU 记录仅驻留内存。',
          notifications: '可选 onDirectMessageReceived(msg) 全局点对点直发消息钩子。',
          records: '可选 persistSyncedRecords(records) 传统 SYNC_DATA 批同步落库钩子。',
          webrtc: 'blockedSignalingTypes 信令黑名单与静态 customMessageHandlers 插件列表。',
          crdt: 'excludedDiffTables 列表，排除不参与 TinyBase 自动双向 Diff 的表（默认 ["member_identities"]）。'
        },
        returns: '合并后的当前激活 SyncHostAdapters 注册表。'
      },
      'plugin-handlers': {
        summary: '无需改动内核源码即可动态挂载自定义 DataChannel 消息插件，返回注销函数。'
      },
      'adapter-helpers': {
        heading: '注册表管理工具',
        summary: '读取当前适配器、创建默认副本、测试间重置，或通过 clearWebRtcMessageHandlerStates() 清理插件内部状态。'
      }
    }
  },
  runtime: {
    title: '房间运行时',
    lead: '高层总控器，统一编排 WebRTC 生命周期、主备角色切换、SAS 门禁、CRDT Hub 挂载与弱网瞬时恢复。',
    sections: {
      useSyncRoomRuntime: {
        summary: '实例化零框架依赖的房间控制器，统一接管建房/销毁、房间 ID 晋升迁移与 CRDT 通道激活。',
        params: {
          getRoomId: '返回当前房间唯一标识。',
          getRoomMetadata: '返回房间元数据（含 inviteCode 与可选 customTurnConfig）。',
          getIdentity: '返回当前登录用户身份信息。',
          canActAsHost: '主机竞选资格门禁（务必排除移动端设备）。',
          sanitizeIncomingCrdtMessage: '可选入站清洗函数；返回 null 即整帧丢弃。',
          onCrdtFutureClockSkew: '对端发送超出 MAX_CLOCK_SKEW_MS 的未来 HLC 时触发。',
          onCrdtPeerSyncSettled: '某对端初始或增量 CRDT 同步收敛完成时触发。',
          events: '生命周期事件回调，涵盖 onStatusChange、onHostPromoted、onSasVerificationRequired、onIceStalled 与 onWitnessDiscovered 等。'
        },
        returns: '返回 SyncRoomRuntime，暴露 setupRoom、cleanupRoom、handleBeforeUnload、attachCrdtHandle、detachCrdtHandle、migrateCrdtRoomId、handleStatusTransition、handleConflictResolved、triggerClientSyncPipeline、promoteWitnessMetadataIfNeeded、getCrdtHub 与 getRtcService。'
      }
    }
  },
  protocol: {
    title: '线协议类型',
    lead: '覆盖连接状态、传输层级、信令信封、任期信标与 DataChannel 数据帧的完整联合类型定义。',
    sections: {
      ConnectionStatus: {
        summary: '描述会话健康状态以及当前活跃 ICE 候选对的传输路径分类。'
      },
      ALLOWED_SIGNAL_TYPES: {
        summary: '信令类型白名单，防止任意业务 JSON 流量涌入公共信令代理。',
        notes: [
          '允许类型：offer、answer、candidate、host_hello、client_hello、host_probe、host_heartbeat、host_takeover、HOST_LEAVING、key_exchange、sas_challenge、sas_verified、sas_rejected、sas_retry、host_discovery、epoch_witness、epoch_superseded（另允许保留信标 epoch_beacon）。'
        ]
      },
      SyncWireMessage: {
        heading: 'SyncWireMessage 帧分类',
        summary: '通过 RTCDataChannel（或 AES-GCM VirtualDataChannel）传输的可辨识联合帧。',
        table: {
          headers: ['帧类别', '消息类型'],
          rows: [
            ['CRDT 与控制帧', 'CRDT_SYNC_MSG、CRDT_SYNC_CHUNK、CLOCK_SYNC_REQ、CLOCK_SYNC_RES、FORCE_CLOCK_RESYNC、PING、PONG'],
            ['会话与身份控制', 'EVENT_METADATA、IDENTITY_MIGRATION、ACK_MIGRATION、SESSION_CONFLICT、TAKEOVER_REQUEST、TAKEOVER_PROMPT、TAKEOVER_DECISION、SESSION_KICKED、TAKEOVER_SUCCESS、MERGE_ACCOUNT_REQUEST、MERGE_ACCOUNT_RESPONSE'],
            ['直发与批同步', 'DIRECT_MESSAGE、REQUEST_SYNC、SYNC_DATA、ACK_SYNC'],
            ['宿主自定义扩展', '扩展自 { type: string; authCode?: string } 的自定义结构']
          ]
        }
      }
    }
  },
  'webrtc-service': {
    title: 'WebRTC 服务',
    lead: '独立的 WebRTC 会话引擎，负责主备建房/进房信令、SAS 隔离队列、传输统计、账号合并与时钟校准驱动。',
    sections: {
      createWebRtcService: {
        summary: '创建相互隔离的房间会话实例，独立持有自定义 TURN 配置、对端映射、SAS 状态与单调校准时钟。',
        params: {
          'host / join / disconnect': '以权威 Host 或 Client 身份建连、指定首选 Broker 或干净断开连接。',
          'confirmSas / rejectSas / retrySas': '确认、拒绝或重试指定 peerId 的 6 位 SAS 核验；confirmSas 后立即冲刷隔离队列。',
          'sendMessage / sendDirectMessage': '向指定 targetId 单播或向全部已验证对端广播强类型帧。',
          'takeoverHost / isStandbyHost': '查看热备状态或显式发起递增 Epoch 的主机接管。',
          'getCalibratedClock / requestClockSync': '获取当前 CalibratedMonotonicClock 实例或触发 3 样本 RTT 校准。'
        },
        returns: 'WebRtcService 会话句柄。'
      }
    }
  },
  signaling: {
    title: '信令与房间发现',
    lead: '公网 MQTT WSS 故障切换配合同源局域网 WebSocket 双发广播、HMAC-SHA256 签名与入房前见证发现。',
    sections: {
      BUILTIN_BROKERS: {
        heading: 'BUILTIN_BROKERS 与 resolveBrokerUrl',
        summary: '内置按优先级排序的公网 WSS MQTT 容灾节点池。',
        table: {
          headers: ['节点 ID', '连接地址', '区域'],
          rows: [
            ['emqx', 'wss://broker.emqx.io:8084/mqtt', '亚太'],
            ['hivemq', 'wss://broker.hivemq.com:8884/mqtt', '全球'],
            ['mosquitto', 'wss://test.mosquitto.org:8081/mqtt', '全球']
          ]
        },
        notes: [
          'resolveBrokerUrl("lan") 会自动解析为 ws(s)://{window.location.host}/ws/signal。',
          '未指定 targetOrId 时，优先读取 storageKeys.customBroker 中的自定义 Broker 地址。'
        ]
      },
      SignalingChannel: {
        summary: '处理 PBKDF2-HMAC topic-v2 主题哈希、fail-closed HMAC 签名信封、强制 Nonce/Timestamp 与 NonceLruCache 防重放、保留 epoch_beacon 校验、严格 ECDSA 控制面验签（携带任意权威字段时强制要求同时具备 hostSigningPubKey 与 hostSignature，杜绝去签绕过）以及支持 `&hp=` 指纹钉扎的入房前探测。',
        notes: [
          'RoomDiscoveryParams 支持传入 expectedHostKeyFingerprint（二维码 `&hp=` 的 16 位 hex Host ECDSA 公钥指纹）。',
          'RoomDiscoveryResult 新增 signalingReachable、beaconOnly、hostSignatureVerified、hostKeyFingerprint 与 hostKeyMatchesPin（true | false | null）；未经 ECDSA 验签的 epoch_witness 转发包不会触发 pin 匹配通过。'
        ]
      }
    }
  },
  election: {
    title: '主备选举与任期',
    lead: '全序权威仲裁与持久化 Epoch 见证记录共同杜绝脑裂与旧主复活回滚。',
    sections: {
      compareHostAuthority: {
        summary: '在并发候选者之间确定性选出唯一胜出 Host 的比较器。',
        notes: [
          '1. hostEpoch 更高者胜出。',
          '2. Epoch 相同时，hostSessionId 字典序更小者胜出。',
          '3. 会话 ID 仍相同时，deviceId 字典序更小者胜出。'
        ]
      },
      epochStore: {
        summary: '协调启动探测窗口、ECDSA 签名控制帧（含 discovery/probe 即时心跳回复）、热备降级、见证节点去重、异源 hostUserId/eventId 拒收、双端 MAX_UNVERIFIED_EPOCH_JUMP 与 MAX_VALID_HOST_EPOCH 围栏及优雅 HOST_LEAVING 退场过渡。',
        notes: [
          '辅助守卫与迁移工具：extractRoomExtraMetadata、isPlaceholderEventId、isPlaceholderHostUserId、migrateEpochWitnessCode。'
        ]
      }
    }
  },
  connectivity: {
    title: 'ICE、TURN 与自愈',
    lead: 'IPv6 直连优先优化、对称 NAT 端口预测、自定义 TURN 覆写、虚拟隧道兜底与浏览器切前台温和自愈。',
    sections: {
      'ice-config': {
        heading: 'ICE 配置与 TURN 辅助工具',
        summary: '构建 RTCIceServer 列表，支持按房间注入自定义 TURN 凭证与渐进式 Relay 升级。',
        notes: [
          'TURN_FALLBACK_ATTEMPT = 3 控制第几次重试后允许引入 Relay 候选。',
          'shouldAllowTurnForAttempt 与 shouldForceRelayForAttempt 确保首轮优先走直连 P2P。',
          'IPv6 探测工具：probePublicConnectivity、warmUpDoHStunIpv6、waitForDoHStunIpv6Bounded、probeLocalInterfaceIpv6、getCachedPhysicalAddresses。'
        ]
      },
      VirtualDataChannel: {
        summary: 'UDP 不可达时 VirtualDataChannel 通过信令信道承载 AES-256-GCM 密文隧道（含 c2h/h2c 方向标签、滑动窗口序号与 IV 防重放），待原生 SCTP 建通后无损排空热切回。setupSelfHealing 带防抖节流与 disposed 守卫监听 online 与 visibilitychange。'
      }
    }
  },
  'crdt-registry': {
    title: '房间 CRDT 注册表',
    lead: '按房间维护唯一的 TinyBase MergeableStore、单调校准时钟及持久化控制器。',
    sections: {
      getOrCreateEventCrdt: {
        summary: '懒加载或复用缓存的 EventCrdtHandle；只要仍有活跃句柄，便自动挂载登出与 beforeunload 冲刷钩子。',
        params: {
          inviteCode: '用于关联任期见证查询的房间邀请码。',
          deviceId: '可选显式指定的 TinyBase 设备标识。',
          debounceMs: '脏快照防抖落库延迟（毫秒）。',
          maxWaitMs: '持续写入场景下的最大合并等待窗口（毫秒）。',
          enableHttp: '是否启用基于 SyncHostAdapters.snapshot 的远端快照同步。',
          enableIndexedDb: '是否启用本地 IndexedDB 离线冷启动持久化。',
          transport: '可选自定义 HTTP 传输层实现。'
        },
        returns: '返回 EventCrdtHandle，包含 eventId、deviceId、store、clock、persistence、flushNow、hydrateFromH2、setInviteCode 与 destroy。'
      },
      'registry-helpers': {
        heading: '生命周期与迁移工具',
        summary: '支持将占位房间 ID（如 EVT-XXXXXX）无缝晋升为服务端权威 UUID，同时迁移时钟锚点与 IndexedDB 状态。'
      }
    }
  },
  persistence: {
    title: '持久化控制器',
    lead: '协同本地 IndexedDB 即时冷启动与防抖乐观并发 HTTP 快照上传。',
    sections: {
      createCrdtPersistenceController: {
        summary: '维护 dirtyRows 索引，按 DEFAULT_CRDT_DEBOUNCE_MS (1500ms) / DEFAULT_CRDT_MAX_WAIT_MS (5000ms) 合并爆发写入，并透出 HTTP 409 stale_epoch / stale_revision 冲突。',
        notes: [
          'defaultCrdtHttpTransport 在注入 SyncHostAdapters.snapshot 时优先委托给宿主；否则默认请求 /api/events/{eventId}/crdt-state。'
        ]
      }
    }
  },
  'crdt-hub': {
    title: 'WebRTC CRDT Hub',
    lead: '在星型拓扑下为每个已连接 Peer 创建独立的 TinyBase CustomSynchronizer，实现无回环增量扇出。',
    sections: {
      createWebRtcCrdtSynchronizerHub: {
        summary: '将 TinyBase 合并同步帧绑定到 WebRTC 通道，在应用远端变更前执行入站清洗钩子与 HLC 超前偏移扫描。',
        notes: [
          '需要在房间注册表之外创建使用自定义时间源的 MergeableStore 时，可使用 createStandaloneCrdtStore(...)。'
        ]
      }
    }
  },
  'chunker-hlc': {
    title: '分片与 HLC 守卫',
    lead: '将单帧控制在 16 KiB 安全上限内且不撕裂 UTF-8 代理对，同时在入站写入前拦截未来时间戳毒化。',
    sections: {
      crdtChunker: {
        heading: 'UTF-8 安全分片',
        summary: '将大型 CRDT 载荷切分为低于 CRDT_MAX_FRAME_BYTES 的安全分片，并在接收端支持乱序重组与 TTL 垃圾回收。',
        table: {
          headers: ['常量', '数值', '用途'],
          rows: [
            ['CRDT_MAX_FRAME_BYTES', '16384 (16 KiB)', '单条 SCTP 帧硬上限'],
            ['CRDT_CHUNK_DATA_CHARS', '12288 (12 KiB)', '目标切片长度（多字节 UTF-8 自动钳制）'],
            ['默认 TTL', '30000 ms', '未完成分片重组的自动过期时长']
          ]
        }
      },
      hlcGuard: {
        heading: '入站 HLC 偏移扫描器',
        summary: '在合并远端同步帧之前递归遍历 TinyBase Stamp 树，拦截超出 MAX_CLOCK_SKEW_MS (300000 ms) 的异常未来时间戳。'
      }
    }
  },
  clock: {
    title: '单调校准时钟',
    lead: '结合 performance.now() 单调晶振、Host RTT 锚点与抗拜占庭见证中位数，防止错乱系统时间破坏 CRDT 顺序。',
    sections: {
      CalibratedMonotonicClock: {
        summary: '维护持久化于 storageKeys.clockAnchorPrefix 的单调物理时间偏移，拒绝落在 [0, 12h] 区间外的异常墙钟跳变。',
        table: {
          headers: ['常量', '数值', '含义'],
          rows: [
            ['MAX_CLOCK_SKEW_MS', '300_000 ms (5 分钟)', '入站 TinyBase HLC 偏移拦截上限'],
            ['WITNESS_CLUSTER_WINDOW_MS', '300_000 ms (5 分钟)', '对端见证时间戳聚类直径'],
            ['MAX_OFFLINE_WALL_COMPENSATION_MS', '43_200_000 ms (12 小时)', '离线休眠墙钟补偿上限'],
            ['MAX_SINGLE_WITNESS_JUMP_MS', '2_592_000_000 ms (30 天)', '防范单个 +10 年异常见证节点污染']
          ]
        }
      },
      'clock-helpers': {
        heading: '注册表、见证中位数与 RTT 驱动',
        summary: 'createClockSyncDriver 执行 3 样本 CLOCK_SYNC_REQ / CLOCK_SYNC_RES 往返探测并采用最低 RTT 样本锚定。配套工具包括 releaseCalibratedClock、clearAllCalibratedClocks、migrateClockAnchor。'
      }
    }
  },
  transport: {
    title: 'DataChannel 发送器',
    lead: '支持 bufferedAmount 水位线背压与快速失败中止机制的双车道优先级 FIFO 队列。',
    sections: {
      DataChannelSender: {
        summary: '将高优队列（心跳、时钟探测）与普通队列（CRDT 分片、业务帧）物理隔离，确保大包突发绝不饿死控制帧。',
        table: {
          headers: ['属性', '数值', '行为说明'],
          rows: [
            ['BUFFER_HIGH_WATERMARK', '32768 (32 KiB)', '暂停排空并等待缓冲区回落'],
            ['BUFFER_LOW_WATERMARK', '16384 (16 KiB)', '恢复队列发送'],
            ['MAX_PAYLOAD_SIZE', '65536 (64 KiB)', '立即拒绝未分片的超大单帧'],
            ['MAX_BACKPRESSURE_TIMEOUT', '5000 ms', '拥塞超时时抛出 BackpressureTimeoutError']
          ]
        },
        params: {
          'enqueueSend(payload, options?)': '按 priority "high" | "normal" 入队发送；中止或背压超时时 reject 对应异常。',
          'enqueueSendQuiet(payload, label?, options?)': '发后即忘变体，记录丢包日志并返回 false，避免未捕获 Promise 拒绝。',
          'abort(reason?)': '拆毁通道时调用，拒绝所有待发任务并立即取消活跃背压等待。'
        }
      }
    }
  },
  utils: {
    title: '加密原语与诊断日志',
    lead: '内置 WebCrypto 封装与面向非 HTTPS 局域网 HTTP 源的纯 JS 回退实现、防重放 Nonce LRU、结构化诊断及安全 JSON 解析。',
    sections: {
      crypto: {
        heading: '加密与防重放原语',
        summary: '提供完整 ECDH P-256、AES-GCM（强制 CSPRNG 随机 IV）、ECDSA、fail-closed HMAC-SHA256 与 Wire Protocol v2 PBKDF2-HMAC 主题哈希派生，并在缺少 crypto.subtle 时自动回退到 pureJsSha256、pureJsHmacSha256Bytes 与 pureJsPbkdf2Sha256。',
        notes: [
          'ECDH 与 SAS：generateEcdhKeyPair、exportEcdhPublicKey、importEcdhPublicKey、deriveSharedAesKey、encryptSignalingData、decryptSignalingData、computeSecurityFingerprint。',
          'ECDSA：generateEcdsaKeyPair、exportEcdsaPublicKey、importEcdsaPublicKey、signDataEcdsa、verifyDataEcdsa。',
          'Host 控制面签名：computeHostKeyFingerprint、buildHostAuthorityCanonicalPayload、signHostAuthorityPayload、verifyHostAuthorityPayload。'
        ]
      },
      'logger-json': {
        heading: '诊断日志与 safeJsonParse',
        summary: '将结构化运行时日志收集至 diagnosticLogs 方便排障导出，并避免裸 JSON.parse 抛出未捕获异常。'
      }
    }
  },
  'backend-contract': {
    title: '可选后端接口',
    lead: '纯客户端离线协同需要零后端代码。若需局域网信令、票据鉴权与冷备份数据库，仅需补齐以下 3 个轻量接口。',
    sections: {
      endpoints: {
        heading: '三个最小对端接口',
        summary: '服务端保持无状态转发或薄 CRUD，业务逻辑与权限完全由宿主掌控。',
        table: {
          headers: ['接口', '行为说明', '对应适配器'],
          rows: [
            ['WS /ws/signal/{room}', '将入站文本帧广播给同房间除发送方外的所有在线客户端，无需解密或解析信封。', 'SignalingChannel 自动挂载'],
            ['握手票据签发/校验', '签发并核验绑定 userId、roomId 与 sha256Hex(ecdhPublicKey) 的短期 JWT。', 'identity.getHandshakeTicket / verifyTicket'],
            ['GET / PUT CRDT 快照', '持久化 [tablesStamp, valuesStamp] 及 hostEpoch、snapshotRevision；过期写入返回 HTTP 409 stale_epoch / stale_revision。', 'snapshot.fetchSnapshot / pushSnapshot']
          ]
        }
      },
      'conflict-response': {
        heading: 'HTTP 409 过期写入响应体',
        summary: '拒绝过期 hostEpoch 或 snapshotRevision 时返回该结构，便于持久化控制器干净对齐最新状态。'
      }
    }
  }
}
