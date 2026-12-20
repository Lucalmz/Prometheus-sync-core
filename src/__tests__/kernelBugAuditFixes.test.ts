import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import mqtt from 'mqtt'
import { createWebRtcService } from '../webrtc'
import { PeerConnectionManager } from '../webrtc/peerManager'
import { createClientHeartbeatManager } from '../webrtc/clientHeartbeat'
import { createClientSilentUpgradeManager } from '../webrtc/clientSilentUpgrade'
import { setupSelfHealing } from '../webrtc/selfHealing'
import { createMessageDispatcher } from '../webrtc/messageDispatcher'
import { deriveHostPeerSharedKeyAndSas } from '../webrtc/hostTrustVerifier'
import { SasSecurityManager } from '../webrtc/sasManager'
import { SignalingChannel } from '../webrtc/signaling'
import { CONNECTION_TIMING, SILENT_UPGRADE, buildIceConfiguration, setCustomTurnConfig } from '../webrtc/connectivity'
import { createWebRtcCrdtSynchronizerHub, createStandaloneCrdtStore } from '../crdt/webrtcCrdtSynchronizer'
import { configureSyncHostAdapters } from '../sync/adapters'
import type { ConnectionStatus } from '../sync/protocol'
import {
  deriveHmacKey,
  signSignalingPayload,
  generateNonce,
  generateEcdhKeyPair,
  exportEcdhPublicKey,
  computeSecurityFingerprint,
  deriveFallbackPublicKeyHex
} from '../utils/crypto'
import { createChannelMessageHandler } from '../webrtc/channelMessageHandler'

const { mockMqttClient } = vi.hoisted(() => ({
  mockMqttClient: {
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    publish: vi.fn(),
    on: vi.fn(),
    connected: true,
    end: vi.fn()
  }
}))

vi.mock('mqtt', () => ({
  default: {
    connect: vi.fn(() => mockMqttClient)
  }
}))

const flushScheduler = typeof setImmediate === 'function' ? setImmediate : setTimeout
const flushPromises = () => new Promise<void>((resolve) => flushScheduler(resolve, 0))

function createMockRtcPeer(overrides: Record<string, any> = {}) {
  const dcObj: any = {
    readyState: 'connecting',
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send: vi.fn(),
    close: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    onmessage: null,
    onopen: null,
    onclose: null,
    onerror: null
  }
  const closeSpy = vi.fn().mockImplementation(() => {
    peer.connectionState = 'closed'
    peer.iceConnectionState = 'closed'
    peer.signalingState = 'closed'
  })
  const peer: any = {
    connectionState: 'new',
    iceConnectionState: 'new',
    iceGatheringState: 'complete',
    signalingState: 'stable',
    localDescription: { type: 'offer', sdp: 'v=0\r\n' },
    remoteDescription: null,
    createDataChannel: vi.fn().mockReturnValue(dcObj),
    createOffer: vi.fn().mockResolvedValue({ type: 'offer', sdp: 'v=0\r\n' }),
    createAnswer: vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\n' }),
    setLocalDescription: vi.fn().mockImplementation(async (desc: any) => {
      if (desc?.type === 'offer') peer.signalingState = 'have-local-offer'
      else if (desc?.type === 'rollback' || desc?.type === 'answer') peer.signalingState = 'stable'
    }),
    setRemoteDescription: vi.fn().mockImplementation(async () => {
      peer.signalingState = 'stable'
    }),
    addIceCandidate: vi.fn().mockResolvedValue(undefined),
    setConfiguration: vi.fn(),
    getStats: vi.fn().mockResolvedValue(new Map()),
    close: closeSpy,
    _origClose: closeSpy,
    onicecandidate: null,
    oniceconnectionstatechange: null,
    onconnectionstatechange: null,
    onicegatheringstatechange: null,
    ondatachannel: null,
    _dc: dcObj,
    ...overrides
  }
  return peer
}

describe('Kernel Audit Regression Suite (Bugs #1–#13)', () => {
  const origRtcpc = global.RTCPeerConnection
  const origWs = global.WebSocket
  const createdServices: Array<{ disconnect: () => void }> = []

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    setCustomTurnConfig(null)
    vi.clearAllMocks()
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = true
    ;(globalThis as any).__TEST_PROBE_MS__ = 50
    configureSyncHostAdapters({
      identity: {
        getHandshakeTicket: vi.fn().mockResolvedValue({ ticket: 'ticket-ok', expiresIn: 180 }),
        verifyToken: vi.fn().mockResolvedValue({ valid: true, userId: 'host-u1', username: 'HostUser' }),
        verifyTicket: vi.fn().mockResolvedValue({ valid: true, userId: 'scout-u1', username: 'ScoutUser' })
      }
    })
    vi.mocked(mqtt.connect).mockImplementation(() => mockMqttClient as any)
    mockMqttClient.on.mockImplementation((event: string, handler: any) => {
      if (event === 'connect') handler()
    })
  })

  afterEach(() => {
    while (createdServices.length > 0) {
      createdServices.pop()?.disconnect()
    }
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    delete (globalThis as any).__TEST_PROBE_MS__
    delete (globalThis as any).__TEST_ENABLE_COMPANION_WS__
    delete (globalThis as any).__TEST_ENABLE_WS_KEEPALIVE__
    delete (globalThis as any).__TEST_WS_KEEPALIVE_MS__
    delete (globalThis as any).__TEST_ENABLE_WS_RECONNECT__
    delete (globalThis as any).__TEST_ENABLE_WS_MQTT_FALLBACK__
    delete (globalThis as any).__TEST_NATIVE_WS_MQTT_FALLBACK_MS__
    delete (globalThis as any).__TEST_WATCHDOG_TIMEOUT_MS__
    delete (globalThis as any).__TEST_WATCHDOG_INTERVAL_MS__
    delete (globalThis as any).__TEST_AWAIT_CLOCK_BEFORE_SYNC__
    global.RTCPeerConnection = origRtcpc
    global.WebSocket = origWs
    setCustomTurnConfig(null)
    vi.useRealTimers()
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  // =========================================================================
  // Bug #1: join() 路径信令报错不应把已连通的原生 P2P 打成假离线，且心跳应能从异常态自愈
  // =========================================================================
  it('Bug #1: join() signaling error preserves connected native P2P and clientHeartbeat restores from offline/unstable', async () => {
    const mockPc = createMockRtcPeer()
    global.RTCPeerConnection = vi.fn().mockImplementation(() => mockPc) as any

    const mqttHandlers: Record<string, Function> = {}
    mockMqttClient.on.mockImplementation((event: string, handler: any) => {
      mqttHandlers[event] = handler
      if (event === 'connect') handler()
    })

    const statuses: string[] = []
    const service = createWebRtcService({
      onStatusChange: (s) => statuses.push(s),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn()
    })
    createdServices.push(service)

    await service.join('ROOM-BUG1')
    await flushPromises()

    // 模拟 P2P 已成功建连并且 DataChannel 处于 open 状态
    mockPc.connectionState = 'connected'
    mockPc.iceConnectionState = 'connected'
    mockPc._dc.readyState = 'open'
    mockPc._dc.onopen?.()
    mockPc.onconnectionstatechange?.()
    expect(service.getStatus()).toBe('connected')

    // 触发 MQTT broker 瞬断报错与 offline：P2P 仍活着，严禁变成 offline 导致假离线
    mqttHandlers['error']?.(new Error('broker blip'))
    mqttHandlers['offline']?.()
    expect(service.getStatus()).toBe('connected')
    expect(statuses[statuses.length - 1]).toBe('connected')

    // 验证 clientHeartbeat：即使曾被外层置为 offline 或 unstable，只要 PONG 到达且底层信道 open 必须恢复为 connected
    let hbStatus = 'offline'
    const hb = createClientHeartbeatManager({
      ctx: {
        getClientDc: () => ({ readyState: 'open', bufferedAmount: 0 } as any),
        getClientPc: () => ({ connectionState: 'connected' } as any),
        getClientSender: () => null,
        getStatus: () => hbStatus,
        setStatus: (s: ConnectionStatus) => { hbStatus = s },
        sendMessage: vi.fn().mockResolvedValue(undefined),
        peerMgr: {
          currentTransportInfo: { type: 'nat_p2p', rttMs: 12 },
          resetTransportInfo: vi.fn(),
          updateTransportInfo: vi.fn().mockResolvedValue(undefined)
        } as any,
        sas: { clientSecurityFingerprint: 'AA11-BB22' } as any,
        callbacks: {} as any
      } as any,
      getAttemptEpoch: () => 1,
      getActiveVirtualDc: () => null,
      failAttempt: vi.fn()
    })

    const p1 = hb.pingHost(500)
    // 迟到/正常 PONG 到达，触发从 offline 恢复
    hb.handlePong(Date.now() - 1)
    expect(hbStatus).toBe('connected')

    hbStatus = 'unstable'
    hb.handlePong(Date.now() - 2)
    expect(hbStatus).toBe('connected')
    await p1
  })

  // =========================================================================
  // Bug #2: 普通 focus 切窗不得触发僵尸连接强杀，且单次 ping 超时应重试并认可排空进度
  // =========================================================================
  it('Bug #2: setupSelfHealing skips destructive zombie probe on focus and retries transient wakeup ping miss', async () => {
    const listeners: Record<string, Function[]> = {}
    vi.spyOn(window, 'addEventListener').mockImplementation((ev: string, h: any) => {
      ;(listeners[ev] ||= []).push(h)
    })
    vi.spyOn(window, 'removeEventListener').mockImplementation((ev: string, h: any) => {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((fn) => fn !== h)
    })
    vi.spyOn(document, 'addEventListener').mockImplementation((ev: string, h: any) => {
      ;(listeners[ev] ||= []).push(h)
    })
    vi.spyOn(document, 'removeEventListener').mockImplementation((ev: string, h: any) => {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((fn) => fn !== h)
    })
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })

    const reconnectNow = vi.fn().mockResolvedValue(true)
    const pingPeer = vi
      .fn()
      .mockResolvedValueOnce(false) // 第 1 次（首次 visibility 唤醒）模拟主线程解冻瞬间超时
      .mockResolvedValueOnce(true)  // 第 2 次重试立即通畅
      .mockResolvedValue(false)     // 后续真实失联均失败

    const healing = setupSelfHealing({
      getStatus: () => 'connected',
      isHealthy: () => true,
      reconnectNow,
      pingPeer
    })

    // 1. 桌面/浏览器点击切焦点 (focus) 且通道健康：根本不应触发 pingPeer，更不会重连
    await listeners['focus']![0]!()
    expect(pingPeer).not.toHaveBeenCalled()
    expect(reconnectNow).not.toHaveBeenCalled()

    // 2. 息屏唤醒 (visibilitychange)：第一次 ping 超时、重试成功 -> 不应误杀健康连接
    await listeners['visibilitychange']![0]!()
    expect(pingPeer).toHaveBeenCalledTimes(2)
    expect(reconnectNow).not.toHaveBeenCalled()

    // 3. 真正僵尸连接（两次重试全挂）-> 必须触发重连恢复
    await listeners['visibilitychange']![0]!()
    expect(pingPeer).toHaveBeenCalledTimes(4)
    expect(reconnectNow).toHaveBeenCalledTimes(1)

    healing.dispose()
  })

  // =========================================================================
  // Bug #3: Host 侧对可逆态 connectionState='disconnected' 必须具备 4000ms 宽限窗口
  // =========================================================================
  it('Bug #3: Host PeerConnection grants HOST_DISCONNECT_GRACE_MS before closing roaming peer', () => {
    vi.useFakeTimers()
    global.RTCPeerConnection = vi.fn().mockImplementation(() => createMockRtcPeer()) as any

    const setStatus = vi.fn()
    const onHostClientClosed = vi.fn()
    const onDisconnect = vi.fn()
    const mgr = new PeerConnectionManager({
      getSignaling: () => null,
      isHostMode: () => true,
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() } as any,
      setStatus,
      getClientSharedAesKey: () => null,
      getClientSharedKey: () => null,
      getClientFingerprint: () => undefined,
      getClientSecurityFingerprint: () => '',
      onHostClientClosed
    })

    const peer = mgr.createPeerConnection('scout-roam', onDisconnect) as any
    peer.connectionState = 'connected'
    peer.onconnectionstatechange?.()

    // 1. 发生 Wi-Fi 漫游短暂 disconnected -> 在 3000ms 内不得直接关闭连接，应允许对端自愈
    peer.connectionState = 'disconnected'
    peer.onconnectionstatechange?.()

    vi.advanceTimersByTime(CONNECTION_TIMING.CLIENT_DISCONNECT_GRACE_MS) // 3000ms
    expect(onDisconnect).not.toHaveBeenCalled()
    expect(onHostClientClosed).not.toHaveBeenCalled()
    expect(peer._origClose).not.toHaveBeenCalled()

    // 在 3500ms 漫游恢复为 connected -> 宽限定时器被取消，继续保持活跃
    peer.connectionState = 'connected'
    peer.onconnectionstatechange?.()
    vi.advanceTimersByTime(5000)
    expect(onDisconnect).not.toHaveBeenCalled()

    // 2. 若持续 disconnected 超过 HOST_DISCONNECT_GRACE_MS (4000ms) -> 正常超时淘汰
    peer.connectionState = 'disconnected'
    peer.onconnectionstatechange?.()
    vi.advanceTimersByTime(CONNECTION_TIMING.HOST_DISCONNECT_GRACE_MS)
    expect(onDisconnect).toHaveBeenCalledWith('connection_disconnected')
    expect(onHostClientClosed).toHaveBeenCalledWith('scout-roam', peer)
  })

  // =========================================================================
  // Bug #4: nat_p2p 就地 iceRestart 静默升级超时未收到 Answer 必须 rollback
  // =========================================================================
  it('Bug #4: nat_p2p in-place iceRestart rolls back to stable after SILENT_UPGRADE.ANSWER_TIMEOUT_MS if Answer never arrives', async () => {
    vi.useFakeTimers()
    const natPc = createMockRtcPeer({
      connectionState: 'connected',
      signalingState: 'stable'
    })
    const endSilentUpgrade = vi.fn()
    let probeCount = 0

    const mgr = createClientSilentUpgradeManager({
      ctx: {
        peerMgr: {
          currentTransportInfo: { type: 'nat_p2p', rttMs: 25 },
          beginSilentUpgrade: vi.fn(),
          endSilentUpgrade,
          holdLocalCandidates: vi.fn(),
          releaseLocalCandidates: vi.fn(),
          finalizeLocalSdp: vi.fn().mockImplementation(async (_pc, sdp) => sdp),
          updateTransportInfo: vi.fn().mockResolvedValue(undefined)
        },
        sas: { clientSharedAesKey: null },
        getSignaling: () => ({ send: vi.fn() }),
        getLocalEcdhPubHex: () => '041122',
        getLocalDeviceId: () => 'dev-bug4',
        getClientSessionId: () => 'sess-bug4',
        getCurrentHostSessionId: () => 'host-bug4',
        getClientHostSenderId: () => 'host-peer',
        getClientPc: () => natPc,
        getClientDc: () => ({ readyState: 'open' }),
        isExplicitlyClosed: () => false,
        isHostMode: () => false
      } as any,
      getAttemptEpoch: () => 1,
      getProbeCount: () => probeCount,
      incrementProbeCount: () => ++probeCount
    })

    await mgr.checkAndScheduleSilentUpgrade(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(natPc.signalingState).toBe('have-local-offer')

    // Host 丢失 Answer：推进至 ANSWER_TIMEOUT_MS (10s) -> 必须调用 rollback 且不关闭现有 natPc
    await vi.advanceTimersByTimeAsync(SILENT_UPGRADE.ANSWER_TIMEOUT_MS)
    expect(natPc.setLocalDescription).toHaveBeenCalledWith({ type: 'rollback' })
    expect(natPc.signalingState).toBe('stable')
    expect(endSilentUpgrade).toHaveBeenCalledWith(natPc)
    expect(natPc.close).not.toHaveBeenCalled()

    mgr.resetSilentUpgradeState()
  })

  // =========================================================================
  // Bug #5: 无公网赛场伴随 LAN WS 快速就绪且断后能指数退避重连
  // =========================================================================
  it('Bug #5: companionLanWs promotes signaling quickly without offline flag and auto-reconnects after disconnect', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).__TEST_ENABLE_COMPANION_WS__ = true

    const wsInstances: any[] = []
    class MockWs {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2
      static CLOSED = 3
      readyState = 0
      onopen: any
      onmessage: any
      onerror: any
      onclose: any
      send = vi.fn()
      close = vi.fn()
      constructor(public url: string) {
        wsInstances.push(this)
      }
    }
    global.WebSocket = MockWs as any

    // 模拟公网 MQTT 卡死在 CONNECTING（从不触发 connect），且 navigator.onLine 仍为 true（赛场仅局域网热点无外网）
    const hangingMqtt = { on: vi.fn(), subscribe: vi.fn(), publish: vi.fn(), end: vi.fn(), connected: false }
    vi.mocked(mqtt.connect).mockReturnValue(hangingMqtt as any)

    const origLocation = window.location
    Object.defineProperty(window, 'location', {
      value: { protocol: 'http:', host: '192.168.137.1:8080' },
      configurable: true
    })

    try {
      const ch = new SignalingChannel('ROOM-BUG5')
      await ch.initTopic()
      const onConnect = vi.fn()
      ch.connect({ onMessage: vi.fn(), onConnect })

      expect(wsInstances).toHaveLength(1)
      wsInstances[0].readyState = 1
      wsInstances[0].onopen?.()

      // 1500ms 快速促进窗口后立即触发 onConnect，不必干等 MQTT 8000ms 超时
      expect(onConnect).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1500)
      expect(onConnect).toHaveBeenCalledTimes(1)
      expect(ch.isConnected()).toBe(true)

      // 模拟伴随 WS 意外断开 -> 1000ms 后自动重建第 2 个伴随 WS 连接
      wsInstances[0].readyState = 3
      wsInstances[0].onclose?.()
      await vi.advanceTimersByTimeAsync(1000)
      expect(wsInstances).toHaveLength(2)

      ch.close()
    } finally {
      Object.defineProperty(window, 'location', { value: origLocation, configurable: true })
    }
  })

  // =========================================================================
  // Bug #6: 原生 LAN WebSocket 发送 45s keepalive 防 Jetty 15m 断开，且断线能自动重连
  // =========================================================================
  it('Bug #6: Native LAN WebSocket sends ws_keepalive, drops echoed keepalives, and auto-reconnects on close', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).__TEST_ENABLE_WS_KEEPALIVE__ = true
    ;(globalThis as any).__TEST_WS_KEEPALIVE_MS__ = 1000
    ;(globalThis as any).__TEST_ENABLE_WS_RECONNECT__ = true

    const wsInstances: any[] = []
    class MockWs {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2
      static CLOSED = 3
      readyState = 1
      onopen: any
      onmessage: any
      onerror: any
      onclose: any
      send = vi.fn()
      close = vi.fn()
      constructor(public url: string) {
        wsInstances.push(this)
      }
    }
    global.WebSocket = MockWs as any

    const ch = new SignalingChannel('ROOM-BUG6', 'ws://192.168.137.1:8080/ws/signal')
    await ch.initTopic()
    const onMessage = vi.fn()
    ch.connect({ onMessage, onConnect: vi.fn(), onError: vi.fn() })

    expect(wsInstances).toHaveLength(1)
    wsInstances[0].onopen?.()

    // 推进 1 个保活周期 -> 发出 ws_keepalive；收到对端/中继转发的 ws_keepalive 静默吞掉
    await vi.advanceTimersByTimeAsync(1000)
    expect(wsInstances[0].send).toHaveBeenCalledWith(expect.stringContaining('"type":"ws_keepalive"'))
    await wsInstances[0].onmessage?.({ data: JSON.stringify({ type: 'ws_keepalive', sender: 'peer-1' }) })
    expect(onMessage).not.toHaveBeenCalled()

    // 模拟服务器空闲超时踢断 -> 1000ms 后自动发起第 2 次原生 WS 重连
    wsInstances[0].readyState = 3
    wsInstances[0].onclose?.()
    await vi.advanceTimersByTimeAsync(1000)
    expect(wsInstances).toHaveLength(2)

    ch.close()
  })

  // =========================================================================
  // Bug #7: DataChannelSender 排空恢复后必须解除 'unstable' 状态恢复 'connected'
  // =========================================================================
  it('Bug #7: createMessageDispatcher clears unstable status back to connected when DataChannelSender backpressure drains', async () => {
    vi.useFakeTimers()
    const listeners: Record<string, Function[]> = {}
    const dc: any = {
      readyState: 'open',
      bufferedAmount: 40 * 1024, // 超过 32 KiB 触发背压
      bufferedAmountLowThreshold: 0,
      send: vi.fn(),
      addEventListener: vi.fn((ev: string, fn: Function) => {
        ;(listeners[ev] ||= []).push(fn)
      }),
      removeEventListener: vi.fn()
    }

    let curStatus = 'connected'
    let clientSender: any = null
    const dispatcher = createMessageDispatcher({
      isHostMode: () => false,
      getCurrentInviteCode: () => 'INV7',
      getHostSessionId: () => 'host-7',
      clients: new Map(),
      scoutIdToClientIds: new Map(),
      offlineMessages: { enqueue: vi.fn(), flush: vi.fn() } as any,
      sas: { clientSasState: 'VERIFIED' } as any,
      getClientDc: () => dc,
      getClientPc: () => ({ connectionState: 'connected' } as any),
      getClientSender: () => clientSender,
      setClientSender: (s) => { clientSender = s },
      getStatus: () => curStatus as any,
      setStatus: (s) => { curStatus = s },
      getLocalUserId: () => undefined,
      setLocalUserId: vi.fn(),
      getLocalUserName: () => undefined,
      setLocalUserName: vi.fn()
    })

    const sendPromise = dispatcher.sendMessage({ type: 'ACK_SYNC', recordIds: ['r1'], authCode: 'INV7' })
    expect(curStatus).toBe('unstable')

    // 缓冲区排空至低于低水线，触发发送成功 -> onCongestion(false) 必须把状态拉回 connected
    dc.bufferedAmount = 0
    for (const fn of listeners['bufferedamountlow'] || []) fn()
    await sendPromise
    expect(curStatus).toBe('connected')
  })

  // =========================================================================
  // Bug #8: VirtualDataChannel 存活期重跑 deriveHostPeerSharedKeyAndSas 不得把已认证对端锁回 PENDING
  // =========================================================================
  it('Bug #8: deriveHostPeerSharedKeyAndSas keeps VERIFIED state for same-key reconnect probe while VirtualDC is active', async () => {
    const hostPair = await generateEcdhKeyPair()
    const hostPubHex = await exportEcdhPublicKey(hostPair.publicKey)
    const clientPair = await generateEcdhKeyPair()
    const clientPubHex = await exportEcdhPublicKey(clientPair.publicKey)

    const sas = new SasSecurityManager()
    const sender = 'client-virtual-1'
    const fp = await computeSecurityFingerprint(hostPubHex, clientPubHex, 'INV-BUG8')

    // 前置条件：该客户端此前通过票据或首见 TOFU 已被核验为 VERIFIED，但 localStorage 里并无手工 SAS 确认记录
    sas.clientSasStates.set(sender, 'VERIFIED')
    sas.clientEcdhPubHexes.set(sender, clientPubHex)
    sas.clientFingerprints.set(sender, fp)

    await deriveHostPeerSharedKeyAndSas(
      {
        getLocalEcdhKeyPair: () => hostPair,
        getLocalEcdhPubHex: () => hostPubHex,
        getCurrentInviteCode: () => 'INV-BUG8',
        sas
      } as any,
      sender,
      { ecdhPublicKey: clientPubHex, userId: 'scout-8' }
    )

    // 必须维持 VERIFIED，不得在异步 verifyAndEvaluateHostPeerTrust 完成前短暂停留在 PENDING_VERIFICATION 阻断虚拟通道心跳
    expect(sas.clientSasStates.get(sender)).toBe('VERIFIED')
  })

  // =========================================================================
  // Bug #9: 等待时钟校准再开启 CRDT 同步 + 占位符 evt- 房间放行匹配 authCode 的真实 UUID 首包
  // =========================================================================
  it('Bug #9: client awaits bounded clock calibration before onPeerDataChannelOpen and CRDT hub accepts placeholder-to-UUID frames', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).__TEST_AWAIT_CLOCK_BEFORE_SYNC__ = true
    const mockPc = createMockRtcPeer()
    global.RTCPeerConnection = vi.fn().mockImplementation(() => mockPc) as any

    const onPeerDataChannelOpen = vi.fn()
    const service = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onPeerDataChannelOpen
    })
    createdServices.push(service)

    mockPc._dc.send.mockImplementation((raw: string) => {
      const parsed = JSON.parse(raw)
      if (parsed.type === 'CLOCK_SYNC_REQ') {
        setTimeout(() => {
          void mockPc._dc.onmessage?.({
            data: JSON.stringify({
              type: 'CLOCK_SYNC_RES',
              reqId: parsed.reqId,
              hostNow: Date.now() + 5000,
              hostEpoch: 1
            })
          })
        }, 20)
      }
    })

    await service.join('ROOM-BUG9')
    mockPc.connectionState = 'connected'
    mockPc._dc.readyState = 'open'
    mockPc._dc.onopen?.()

    // 0ms 时还在等待时钟采样，尚未触发 CRDT 同步入口
    expect(onPeerDataChannelOpen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(120)
    expect(onPeerDataChannelOpen).toHaveBeenCalledWith('host')

    // 验证 CRDT hub 对占位符 evt-ROOM9 到真实 UUID 的兼容性放行
    const store = createStandaloneCrdtStore('evt-ROOM9', () => Date.now())
    const receivedBodies: any[] = []
    const hub = createWebRtcCrdtSynchronizerHub({
      eventId: 'evt-ROOM9',
      store,
      clientId: 'dev-client-9',
      getNowMs: () => Date.now(),
      getAuthCode: () => 'ROOM9',
      sendToPeer: vi.fn(),
      sanitizeIncomingMessage: (_peer, msg) => {
        receivedBodies.push(msg.eventId)
        return msg
      }
    })
    await hub.attachPeer('host', { awaitInitialSync: false })

    hub.handleIncomingMessage('host', {
      type: 'CRDT_SYNC_MSG',
      eventId: 'uuid-authoritative-001',
      fromClientId: 'dev-host-9',
      toClientId: 'dev-client-9',
      requestId: null,
      message: 3,
      body: [],
      authCode: 'ROOM9'
    })
    // 错误邀请码的跨房间消息依然严禁混入
    hub.handleIncomingMessage('host', {
      type: 'CRDT_SYNC_MSG',
      eventId: 'uuid-other-room',
      fromClientId: 'dev-host-other',
      toClientId: 'dev-client-9',
      requestId: null,
      message: 3,
      body: [],
      authCode: 'OTHER'
    })
    await flushPromises()
    expect(receivedBodies).toEqual(['uuid-authoritative-001'])
    await hub.destroy()
  })

  // =========================================================================
  // Bug #10: Standby 看门狗 7500ms 容忍心跳单次抖动，并对 onActiveHostLeft 单次边沿去抖
  // =========================================================================
  it('Bug #10: Standby watchdog waits 7500ms and fires onActiveHostLeft once per outage edge', async () => {
    vi.useFakeTimers()
    const mockPc = createMockRtcPeer()
    global.RTCPeerConnection = vi.fn().mockImplementation(() => mockPc) as any

    const onActiveHostLeft = vi.fn()
    const service = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onActiveHostLeft
    })
    createdServices.push(service)

    await service.host('ROOM-BUG10')
    const onMessage = mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'message')?.[1]
    onMessage('topic', new TextEncoder().encode(JSON.stringify({
      type: 'host_heartbeat',
      sender: 'peer-active-host',
      hostSessionId: 'host-primary-1',
      deviceId: 'dev-primary-1',
      timestamp: Date.now()
    })))
    await vi.advanceTimersByTimeAsync(60)
    expect(service.isStandbyHost()).toBe(true)

    // 超过旧版 5000ms 但未达新版 7500ms 时不应误报离开
    await vi.advanceTimersByTimeAsync(5500)
    expect(onActiveHostLeft).not.toHaveBeenCalled()

    // 越过 7500ms 并连续经历多个 2000ms 检查周期：只能触发 1 次边沿通知
    await vi.advanceTimersByTimeAsync(6500)
    expect(onActiveHostLeft).toHaveBeenCalledTimes(1)

    // 收到新心跳刷新后再次彻底静默超 7500ms，才允许进入下一次边沿通知
    onMessage('topic', new TextEncoder().encode(JSON.stringify({
      type: 'host_heartbeat',
      sender: 'peer-active-host',
      hostSessionId: 'host-primary-1',
      deviceId: 'dev-primary-1',
      timestamp: Date.now()
    })))
    await vi.advanceTimersByTimeAsync(10000)
    expect(onActiveHostLeft).toHaveBeenCalledTimes(2)
  })

  // =========================================================================
  // Bug #11: 服务实例间 customTurnConfig 完全隔离，且 host_hello 可预先 ECDH 加密投递
  // =========================================================================
  it('Bug #11: customTurnConfig is isolated per WebRtcService instance and delivered encrypted in host_hello', async () => {
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    const capturedConfigs: RTCConfiguration[] = []
    global.RTCPeerConnection = vi.fn().mockImplementation((cfg: RTCConfiguration) => {
      capturedConfigs.push(cfg)
      return createMockRtcPeer()
    }) as any

    // 验证显式 null 不会被旧全局 activeCustomTurnConfig 污染
    setCustomTurnConfig({ urls: ['turns:stale.global.turn:443'], username: 'stale', credential: 'sec' })
    const cleanCfg = buildIceConfiguration(true, false, { customTurnConfig: null })
    expect(JSON.stringify(cleanCfg.iceServers)).not.toContain('stale.global.turn')
    setCustomTurnConfig(null)

    const roomSubscribers = new Map<string, Array<(t: string, buf: Uint8Array) => void>>()
    vi.mocked(mqtt.connect).mockImplementation(() => {
      let msgHandler: ((t: string, buf: Uint8Array) => void) | null = null
      const client: any = {
        connected: true,
        on: vi.fn((ev: string, cb: any) => {
          if (ev === 'connect') queueMicrotask(() => cb())
          if (ev === 'message') msgHandler = cb
        }),
        subscribe: vi.fn((topic: string, cb?: Function) => {
          if (msgHandler) {
            const list = roomSubscribers.get(topic) || []
            list.push(msgHandler)
            roomSubscribers.set(topic, list)
          }
          cb?.()
        }),
        publish: vi.fn((topic: string, data: string) => {
          const buf = new TextEncoder().encode(data)
          for (const h of roomSubscribers.get(topic) || []) {
            h(topic, buf)
          }
        }),
        unsubscribe: vi.fn(),
        end: vi.fn()
      }
      return client
    })

    const hostSvc = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn()
    })
    const clientSvc = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn()
    })
    createdServices.push(hostSvc, clientSvc)

    await hostSvc.host('TURN-ISO', {
      id: 'evt-turn-1',
      name: 'Turn Event',
      inviteCode: 'TURN-ISO',
      hostId: 'host-u1',
      customTurnConfig: {
        urls: ['turns:custom.room1.example:443'],
        username: 'turn-u1',
        credential: 'turn-secret-1'
      }
    })
    await new Promise((r) => setTimeout(r, 90))

    await clientSvc.join('TURN-ISO')
    await new Promise((r) => setTimeout(r, 150))

    // 确认在建连之前 Client 已从 host_hello 密文解密并写入自定义 TURN
    const turnCfg = buildIceConfiguration(true, false, {
      customTurnConfig: { urls: ['turns:custom.room1.example:443'], username: 'turn-u1', credential: 'turn-secret-1' }
    })
    expect(JSON.stringify(turnCfg.iceServers)).toContain('custom.room1.example')

    // 启动第二个无自定义 TURN 的新房间服务 join，必须重置且不被 ROOM1 的 turns:custom.room1.example 污染
    const plainClientSvc = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn()
    })
    createdServices.push(plainClientSvc)
    await plainClientSvc.join('PLAIN-ROOM')
    await new Promise((r) => setTimeout(r, 60))
    const lastCfg = capturedConfigs[capturedConfigs.length - 1]
    expect(JSON.stringify(lastCfg?.iceServers)).not.toContain('custom.room1.example')
  })

  // =========================================================================
  // Bug #12: 收到 SESSION_KICKED 后必须永久停机，Host 心跳不得复活被踢客户端
  // =========================================================================
  it('Bug #12: SESSION_KICKED closes signaling and marks explicitly closed so host_heartbeat cannot resurrect client', async () => {
    vi.useFakeTimers()
    const mockPc = createMockRtcPeer()
    const rtcSpy = vi.fn().mockImplementation(() => mockPc)
    global.RTCPeerConnection = rtcSpy as any

    const service = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onSessionKicked: vi.fn()
    })
    createdServices.push(service)

    await service.join('ROOM-KICK')
    await vi.advanceTimersByTimeAsync(20)
    const initialPcCount = rtcSpy.mock.calls.length
    expect(initialPcCount).toBeGreaterThanOrEqual(1)

    // 模拟收到 Host 的 SESSION_KICKED
    await mockPc._dc.onmessage?.({
      data: JSON.stringify({ type: 'SESSION_KICKED', reason: 'ADMIN_REMOVED' })
    })
    expect(service.getStatus()).toBe('offline')
    expect(mockMqttClient.end).toHaveBeenCalled()

    // 即使有延迟到达的 host_heartbeat 经残余回调进入，也不得重建 PeerConnection
    const onClientMessage = mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'message')?.[1]
    await vi.advanceTimersByTimeAsync(25000)
    await onClientMessage?.('topic', new TextEncoder().encode(JSON.stringify({
      type: 'host_heartbeat',
      sender: 'host-peer',
      hostSessionId: 'host-active',
      deviceId: 'host-dev',
      timestamp: Date.now()
    })))
    await vi.advanceTimersByTimeAsync(100)
    expect(rtcSpy).toHaveBeenCalledTimes(initialPcCount)
  })

  // =========================================================================
  // Bug #13: 墙钟偏差 > 15 分钟的离线设备经 HMAC 验签单播对时后可正常接入，且拒绝未验签/伪造时间戳污染
  // =========================================================================
  it('Bug #13: SignalingChannel adapts clock skew >15m via HMAC-verified unicast while rejecting forged/untrusted clocks', async () => {
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    const realNow = Date.now()
    const twoHoursMs = 2 * 60 * 60 * 1000
    const skewedClientClock = realNow - twoHoursMs

    let currentFakeNow = realNow
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => currentFakeNow)

    const wireSubscribers: Array<(topic: string, payload: Uint8Array) => void> = []
    vi.mocked(mqtt.connect).mockImplementation(() => {
      let msgCb: any = null
      return {
        connected: true,
        on: vi.fn((ev: string, cb: any) => {
          if (ev === 'connect') queueMicrotask(() => cb())
          if (ev === 'message') {
            msgCb = cb
            wireSubscribers.push(cb)
          }
        }),
        subscribe: vi.fn((_t: string, cb?: Function) => cb?.()),
        publish: vi.fn((topic: string, raw: string) => {
          const buf = new TextEncoder().encode(raw)
          for (const sub of wireSubscribers) {
            if (sub !== msgCb) sub(topic, buf)
          }
        }),
        unsubscribe: vi.fn(),
        end: vi.fn()
      } as any
    })

    const hostReceived: any[] = []
    const clientReceived: any[] = []

    // Host 端运行在真实时间 realNow
    currentFakeNow = realNow
    const hostCh = new SignalingChannel('ROOM-SKEW')
    await hostCh.initTopic()
    hostCh.connect({
      onMessage: async (msg: any) => {
        hostReceived.push(msg)
        if (msg.type === 'client_hello') {
          currentFakeNow = realNow
          await hostCh.send({ type: 'host_hello', hostSessionId: 'h-skew' }, msg.sender)
        }
      }
    })

    // Client 端系统墙钟慢了整整 2 小时
    currentFakeNow = skewedClientClock
    const clientCh = new SignalingChannel('ROOM-SKEW')
    await clientCh.initTopic()
    clientCh.connect({
      onMessage: (msg: any) => {
        clientReceived.push(msg)
      }
    })

    const hmacKey = await deriveHmacKey('ROOM-SKEW')

    // 1. 安全负向校验：篡改签名的单播包就算 target=clientCh.clientId 也必须被拦截，不得篡改其时钟偏移
    const forgedTimestamp = realNow + 5 * twoHoursMs
    const forgedPacket: Record<string, any> = {
      type: 'host_hello',
      sender: 'attacker',
      target: clientCh.clientId,
      timestamp: forgedTimestamp,
      nonce: generateNonce(),
      signature: '0'.repeat(64)
    }
    const clientSub = wireSubscribers[wireSubscribers.length - 1]!
    clientSub('t', new TextEncoder().encode(JSON.stringify(forgedPacket)))
    await new Promise((r) => setTimeout(r, 20))
    expect(clientReceived).toHaveLength(0)

    // 2. Client 在慢 2 小时的时钟下发送 client_hello -> Host 在真实时钟下放行发现包并回传单播 host_hello
    currentFakeNow = skewedClientClock
    await clientCh.send({ type: 'client_hello', deviceId: 'skewed-tablet' })
    await new Promise((r) => setTimeout(r, 50))

    expect(hostReceived.some((m) => m.type === 'client_hello')).toBe(true)
    expect(clientReceived.some((m) => m.type === 'host_hello')).toBe(true)

    // 3. Client 已通过合法单播对齐 signalingClockOffsetMs (+2h)，紧接着发出的 Offer 时间戳将精准落在 Host 的 ±15m 窗内被接收
    currentFakeNow = skewedClientClock
    await clientCh.send({ offer: { type: 'offer', sdp: 'v=0\r\n' }, clientSessionId: 's-skew-1' }, hostCh.clientId)
    await new Promise((r) => setTimeout(r, 40))
    expect(hostReceived.some((m) => m.clientSessionId === 's-skew-1')).toBe(true)

    // 4. Nonce 重放保护依然严格生效：将完全相同且已签名的包重放一次必须被 Host 丢弃
    const replayPayload: Record<string, any> = {
      type: 'client_hello',
      sender: 'replayer-1',
      timestamp: skewedClientClock,
      nonce: 'fixed-replay-nonce-1'
    }
    replayPayload.signature = await signSignalingPayload(hmacKey, replayPayload)
    const hostSub = wireSubscribers[0]!
    hostSub('t', new TextEncoder().encode(JSON.stringify(replayPayload)))
    await new Promise((r) => setTimeout(r, 30))
    hostSub('t', new TextEncoder().encode(JSON.stringify(replayPayload)))
    await new Promise((r) => setTimeout(r, 30))
    expect(hostReceived.filter((m) => m.sender === 'replayer-1')).toHaveLength(1)

    dateNowSpy.mockRestore()
    hostCh.close()
    clientCh.close()
  })

  // =========================================================================
  // Issue #1A: Native LAN WS 连续退避重连不得在第 1 次重连失败后锁死
  // =========================================================================
  it('Issue #1A: Native LAN WS keeps exponential-backoff reconnecting across consecutive unopened failures', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).__TEST_ENABLE_WS_RECONNECT__ = true

    const wsInstances: any[] = []
    class MockWs {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2
      static CLOSED = 3
      readyState = 0
      onopen: any
      onmessage: any
      onerror: any
      onclose: any
      send = vi.fn()
      close = vi.fn()
      constructor(public url: string) {
        wsInstances.push(this)
      }
    }
    global.WebSocket = MockWs as any

    const ch = new SignalingChannel('ROOM-LAN-RETRY', 'ws://192.168.1.6:8080/ws/signal')
    await ch.initTopic()
    ch.connect({ onMessage: vi.fn(), onConnect: vi.fn(), onError: vi.fn() })

    expect(wsInstances).toHaveLength(1)
    // 第 0 次成功打开后断开 -> 1s 后触发第 1 次重连
    wsInstances[0].readyState = 1
    wsInstances[0].onopen?.()
    wsInstances[0].readyState = 3
    wsInstances[0].onclose?.()

    await vi.advanceTimersByTimeAsync(1000)
    expect(wsInstances).toHaveLength(2)

    // 第 1 次重连在 open 前即失败关闭（旧版 openedOnce=false 会在此处永久停摆）-> 2s 后应继续发起第 2 次重连
    wsInstances[1].readyState = 3
    wsInstances[1].onclose?.()
    await vi.advanceTimersByTimeAsync(1999)
    expect(wsInstances).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(wsInstances).toHaveLength(3)

    // 第 2 次重连再次未 open 即关闭 -> 4s 后应继续发起第 3 次重连
    wsInstances[2].readyState = 3
    wsInstances[2].onclose?.()
    await vi.advanceTimersByTimeAsync(4000)
    expect(wsInstances).toHaveLength(4)

    ch.close()
  })

  // =========================================================================
  // Issue #1B: Native LAN WS 切蜂窝不可达时自动挂载公网 MQTT 兜底、支持内置节点故障转移并在 LAN 恢复时清理未连接 MQTT
  // =========================================================================
  it('Issue #1B: Native LAN WS falls back to public MQTT when unreachable, fails over brokers without dropping LAN mode, and cleans up unconnected MQTT on LAN recovery', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).__TEST_ENABLE_WS_RECONNECT__ = true
    ;(globalThis as any).__TEST_ENABLE_WS_MQTT_FALLBACK__ = true
    ;(globalThis as any).__TEST_NATIVE_WS_MQTT_FALLBACK_MS__ = 200

    const wsInstances: any[] = []
    class MockWs {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2
      static CLOSED = 3
      readyState = 0
      onopen: any
      onmessage: any
      onerror: any
      onclose: any
      send = vi.fn()
      close = vi.fn()
      constructor(public url: string) {
        wsInstances.push(this)
      }
    }
    global.WebSocket = MockWs as any

    const mqttClients: any[] = []
    vi.mocked(mqtt.connect).mockImplementation((url: string) => {
      const handlers: Record<string, Function> = {}
      const client: any = {
        url,
        connected: false,
        handlers,
        on: vi.fn((ev: string, cb: Function) => {
          handlers[ev] = cb
        }),
        subscribe: vi.fn((_t: string, cb?: Function) => cb?.()),
        publish: vi.fn(),
        unsubscribe: vi.fn(),
        end: vi.fn(),
        removeAllListeners: vi.fn()
      }
      mqttClients.push(client)
      return client
    })

    // 1. 若用户显式设置了 sp27-custom-broker，严禁触发内置公网 MQTT 兜底
    localStorage.setItem('sp27-custom-broker', 'ws://192.168.1.6:8080/ws/signal')
    const customCh = new SignalingChannel('ROOM-CUSTOM-NO-FALLBACK', 'ws://192.168.1.6:8080/ws/signal')
    await customCh.initTopic()
    customCh.connect({ onMessage: vi.fn(), onConnect: vi.fn(), onError: vi.fn() })
    wsInstances[0].readyState = 3
    wsInstances[0].onclose?.()
    await vi.advanceTimersByTimeAsync(500)
    expect(mqttClients).toHaveLength(0)
    customCh.close()
    localStorage.removeItem('sp27-custom-broker')

    // 2. 标准 ?b=lan 切蜂窝：WS 卡在 CONNECTING 超过兜底窗口 -> 自动挂载 EMQX，EMQX 报错后 failover 到 HiveMQ（保持 isLanMode=true），再收发信令
    wsInstances.length = 0
    const onConnect = vi.fn()
    const onMessage = vi.fn()
    const onError = vi.fn()
    const ch = new SignalingChannel('ROOM-CELL-FALLBACK', 'ws://192.168.1.6:8080/ws/signal')
    await ch.initTopic()
    ch.connect({ onMessage, onConnect, onError })
    expect(wsInstances).toHaveLength(1)

    // 先正常建立一次 LAN WS 后再切蜂窝断开
    wsInstances[0].readyState = 1
    wsInstances[0].onopen?.()
    expect(onConnect).toHaveBeenCalledTimes(1)
    wsInstances[0].readyState = 3
    wsInstances[0].onclose?.()

    // 1000ms 后发起重连 #1（模拟蜂窝网下黑洞卡死在 CONNECTING）
    await vi.advanceTimersByTimeAsync(1000)
    expect(wsInstances).toHaveLength(2)
    expect(mqttClients).toHaveLength(0)

    // 200ms 兜底窗后自动挂载 EMQX
    await vi.advanceTimersByTimeAsync(200)
    expect(mqttClients).toHaveLength(1)
    expect(mqttClients[0].url).toBe('wss://broker.emqx.io:8084/mqtt')

    // EMQX 连前报错 -> 直接 failover 到 HiveMQ，且保持 isLanMode() === true
    mqttClients[0].handlers['error']?.(new Error('emqx timeout'))
    expect(mqttClients).toHaveLength(2)
    expect(mqttClients[1].url).toBe('wss://broker.hivemq.com:8884/mqtt')
    expect(ch.isLanMode()).toBe(true)

    // HiveMQ 连上 -> isConnected() 变为 true，isUsingMqttFallbackOnly() 变为 true，触发 onConnect 通知上层补发 client_hello / 建连，且收发走 MQTT
    mqttClients[1].connected = true
    mqttClients[1].handlers['connect']?.()
    expect(ch.isConnected()).toBe(true)
    expect(ch.isUsingMqttFallbackOnly()).toBe(true)
    expect(onConnect).toHaveBeenCalledTimes(2)

    await ch.send({ type: 'client_hello', deviceId: 'cell-phone-1' })
    expect(mqttClients[1].publish).toHaveBeenCalledTimes(1)

    const topic = (ch as any).topic
    await mqttClients[1].handlers['message']?.(
      topic,
      new TextEncoder().encode(JSON.stringify({ type: 'host_hello', sender: 'host-1', hostSessionId: 'hs-1' }))
    )
    expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'host_hello', sender: 'host-1' }))

    // LAN WS 重新连上后 isUsingMqttFallbackOnly() 立即切回 false
    wsInstances[1].readyState = 1
    wsInstances[1].onopen?.()
    expect(ch.isUsingMqttFallbackOnly()).toBe(false)
    ch.close()

    // 3. 纯离线赛场场景：兜底 MQTT 尚未连通时 LAN WS 恢复打开 -> 自动关停未连通 MQTT 客户端
    wsInstances.length = 0
    mqttClients.length = 0
    const offlineCh = new SignalingChannel('ROOM-OFFLINE-CLEAN', 'ws://192.168.1.6:8080/ws/signal')
    await offlineCh.initTopic()
    offlineCh.connect({ onMessage: vi.fn(), onConnect: vi.fn(), onError: vi.fn() })
    await vi.advanceTimersByTimeAsync(200)
    expect(mqttClients).toHaveLength(1)
    expect(mqttClients[0].connected).toBe(false)

    wsInstances[0].readyState = 1
    wsInstances[0].onopen?.()
    expect(mqttClients[0].end).toHaveBeenCalledWith(true)
    offlineCh.close()
  })

  // =========================================================================
  // Issue #2: Host 收到纯 HTTP LAN 客户端的降级公钥时，跳过 ECDH AES 派生但仍算出一致 SAS 指纹并清理旧密钥
  // =========================================================================
  it('Issue #2: deriveHostPeerSharedKeyAndSas computes matching SAS fingerprint for plain-HTTP fallback public key and clears stale AES key', async () => {
    const hostPair = await generateEcdhKeyPair()
    const hostPubHex = await exportEcdhPublicKey(hostPair.publicKey)
    const fallbackClientPubHex = deriveFallbackPublicKeyHex('dev_http_lan_phone_1')
    const inviteCode = 'LANHTTP1'

    const sas = new SasSecurityManager()
    const sender = 'mobile-http-client'
    // 预置一个旧共享 AES 密钥作为负向控制，确保本次派生失败时会被清理而非误用旧密钥加密 Answer
    sas.clientSharedKeys.set(sender, {} as CryptoKey)

    await deriveHostPeerSharedKeyAndSas(
      {
        getLocalEcdhKeyPair: () => hostPair,
        getLocalEcdhPubHex: () => hostPubHex,
        getCurrentInviteCode: () => inviteCode,
        sas
      } as any,
      sender,
      { ecdhPublicKey: fallbackClientPubHex, userId: 'scout-http-1' }
    )

    const expectedFingerprint = await computeSecurityFingerprint(hostPubHex, fallbackClientPubHex, inviteCode)
    expect(sas.clientSharedKeys.has(sender)).toBe(false)
    expect(sas.clientEcdhPubHexes.get(sender)).toBe(fallbackClientPubHex)
    expect(sas.clientFingerprints.get(sender)).toBe(expectedFingerprint)
    expect(sas.clientFingerprints.get(sender)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/)
  })

  // =========================================================================
  // Issue #3 (Kernel Adapter): silentLogMessageTypes 静默指定消息的收发日志
  // =========================================================================
  it('Issue #3: silentLogMessageTypes suppresses outgoing and incoming logs for configured telemetry/log frames while logging normal frames', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    configureSyncHostAdapters({
      webrtc: {
        silentLogMessageTypes: ['QUIET_FRAME']
      }
    })

    const dc: any = {
      readyState: 'open',
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      send: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }
    let clientSender: any = null
    const dispatcher = createMessageDispatcher({
      isHostMode: () => false,
      getCurrentInviteCode: () => 'SILENT1',
      getHostSessionId: () => 'host-s1',
      clients: new Map(),
      scoutIdToClientIds: new Map(),
      offlineMessages: { enqueue: vi.fn(), flush: vi.fn() } as any,
      sas: { clientSasState: 'VERIFIED' } as any,
      getClientDc: () => dc,
      getClientPc: () => ({ connectionState: 'connected' } as any),
      getClientSender: () => clientSender,
      setClientSender: (s) => { clientSender = s },
      getStatus: () => 'connected',
      setStatus: vi.fn(),
      getLocalUserId: () => undefined,
      setLocalUserId: vi.fn(),
      getLocalUserName: () => undefined,
      setLocalUserName: vi.fn()
    })

    const chHandler = createChannelMessageHandler({
      isHostMode: () => false,
      currentInviteCode: () => 'SILENT1',
      getHostSessionId: () => 'host-s1',
      getCurrentHostSessionId: () => 'host-s1',
      setCurrentHostSessionId: vi.fn(),
      callbacks: {} as any,
      clients: new Map(),
      stagedClients: new Map(),
      scoutIdToClientIds: new Map(),
      clientIdToScoutId: new Map(),
      clientIdToScoutName: new Map(),
      pendingTakeovers: new Map(),
      takeoverCooldowns: new Map(),
      offlineMessages: { enqueue: vi.fn(), flush: vi.fn() } as any,
      sendMessage: dispatcher.sendMessage,
      promoteTakeover: vi.fn(),
      enqueueHostTask: async (_s, t) => t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      setStatus: vi.fn()
    })

    // 正向对照组：普通帧必须正常记录 Sending / Received 日志，且 Client 模式默认归属 'host' 而非 'unknown'
    await dispatcher.sendMessage({ type: 'PING', timestamp: 1, authCode: 'SILENT1' } as any)
    await chHandler({ data: JSON.stringify({ type: 'PONG', timestamp: 1, authCode: 'SILENT1' }) } as MessageEvent)
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Sending message PING'))
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[WebRTC:Data] Received message PONG from host'))

    logSpy.mockClear()

    // 负向断言：静默帧不得打印 Sending / Received 日志，同时仍须实际发出载荷
    await dispatcher.sendMessage({ type: 'QUIET_FRAME', authCode: 'SILENT1' } as any)
    await chHandler({ data: JSON.stringify({ type: 'QUIET_FRAME', authCode: 'SILENT1' }) } as MessageEvent, 'host')
    expect(dc.send).toHaveBeenCalledWith(expect.stringContaining('"type":"QUIET_FRAME"'))
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('QUIET_FRAME'))

    configureSyncHostAdapters({ webrtc: { silentLogMessageTypes: [] } })
  })
})
