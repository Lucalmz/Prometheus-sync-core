import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearWebRtcMessageHandlerStates,
  configureSyncHostAdapters,
  configureSyncNamespace,
  getSyncNamespaceConfig,
  registerWebRtcMessageHandler,
  resetSyncHostAdapters,
  resetSyncNamespaceConfig,
  unregisterWebRtcMessageHandler,
  useSyncRoomRuntime
} from '../sync'
import {
  createWebRtcService,
  getEpochStorageKey,
  saveEpochWitnessRecord,
  SignalingChannel
} from '../webrtc'
import { SasSecurityManager } from '../webrtc/sasManager'
import { createChannelMessageHandler } from '../webrtc/channelMessageHandler'
import { OfflineMessageManager } from '../webrtc/offlineQueue'
import {
  getCalibratedClockForEvent,
  getClockAnchorKey,
  resetClockRegistryForTesting
} from '../clock'
import {
  getOrCreateEventCrdt,
  isCrdtTransportActive,
  resetCrdtRegistryForTesting
} from '../crdt'
import { deriveHmacKey, signSignalingPayload, verifySignalingPayload } from '../utils/crypto'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const kernelRoot = path.resolve(__dirname, '..')

function collectTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      out.push(full)
    }
  }
  return out
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

describe('Sync Core Boundary, Namespace Isolation & Standalone Runtime', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    resetSyncNamespaceConfig()
    resetSyncHostAdapters()
    resetClockRegistryForTesting()
  })

  afterEach(async () => {
    await resetCrdtRegistryForTesting()
    resetClockRegistryForTesting()
    resetSyncHostAdapters()
    resetSyncNamespaceConfig()
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('enforces zero business-domain imports and zero hardcoded product literals across sync kernel', () => {
    const kernelFiles = [
      ...collectTsFiles(path.join(kernelRoot, 'sync')),
      ...collectTsFiles(path.join(kernelRoot, 'webrtc')),
      ...collectTsFiles(path.join(kernelRoot, 'crdt')),
      ...collectTsFiles(path.join(kernelRoot, 'clock')),
      ...collectTsFiles(path.join(kernelRoot, 'transport')),
      ...collectTsFiles(path.join(kernelRoot, 'utils')),
      path.join(kernelRoot, 'index.ts')
    ]

    expect(kernelFiles.length).toBeGreaterThanOrEqual(40)

    const forbiddenImports = [
      /@\/stores\//,
      /@\/services\//,
      /@\/composables\//,
      /@\/utils\//,
      /@\/config\//,
      /@\/types\b/,
      /['"]vue['"]/,
      /['"]pinia['"]/,
      /['"]vue-router['"]/
    ]

    const forbiddenNamespaceLiterals = [
      /['"`][^'"`]*scoutingpro27[^'"`]*['"`]/i,
      /['"`]sp27-[^'"`]*['"`]/i,
      /['"`]sp27_[^'"`]*['"`]/i,
      /['"`]scoutingpro_[^'"`]*['"`]/i,
      /['"`]scoutingpro-[^'"`]*['"`]/i
    ]

    for (const file of kernelFiles) {
      const raw = fs.readFileSync(file, 'utf8')
      const rel = path.relative(kernelRoot, file).replace(/\\/g, '/')

      for (const pattern of forbiddenImports) {
        expect(raw, `${rel} must not import ${pattern}`).not.toMatch(pattern)
      }

      if (rel !== 'sync/namespaceConfig.ts') {
        const codeOnly = stripComments(raw)
        for (const lit of forbiddenNamespaceLiterals) {
          expect(codeOnly, `${rel} must not contain hardcoded literal ${lit}`).not.toMatch(lit)
        }
      }
    }
  })

  it('isolates signaling topic, PBKDF2 HMAC salt, epoch, SAS, and clock storage keys under custom SyncNamespaceConfig', async () => {
    const cfg = configureSyncNamespace('acme-sync')
    expect(cfg.namespace).toBe('acme-sync')
    expect(getSyncNamespaceConfig().topicPrefix).toBe('acme-sync/signal')

    const channel = new SignalingChannel('ROOM42')
    await channel.initTopic()
    expect(channel.clientId.startsWith('acme-sync-')).toBe(true)
    expect(channel.clientId).not.toContain('sp27')

    const cryptoMod = await import('../utils/crypto')
    const expectedHash = await cryptoMod.deriveSignalingTopicHash((channel as any).hmacKey, 'ROOM42', '-acme-sync')
    const legacyHash = await cryptoMod.sha256Hex('ROOM42-acme-sync')
    expect(expectedHash).not.toBe(legacyHash)
    expect((channel as any).topic).toBe(`acme-sync/signal/${expectedHash}`)
    expect((channel as any).topic).not.toContain('scoutingpro')

    // Verify PBKDF2 key matches custom salt 'acme-sync'
    const directCustomKey = await deriveHmacKey('ROOM42', 'acme-sync')
    const sample = { type: 'host_probe', sender: 'p1', timestamp: Date.now(), nonce: 'n1' }
    const sigFromChannel = await signSignalingPayload((channel as any).hmacKey, sample)
    expect(await verifySignalingPayload(directCustomKey!, sample, sigFromChannel)).toBe(true)

    // Epoch storage key
    expect(getEpochStorageKey('ROOM42')).toBe('acme-sync_epoch_ROOM42')
    saveEpochWitnessRecord({
      inviteCode: 'ROOM42',
      authoritativeEventId: 'uuid-42',
      eventName: 'Acme Room',
      hostUserId: 'u1',
      highestSeenEpoch: 2
    })
    expect(localStorage.getItem('acme-sync_epoch_ROOM42')).toBeTruthy()
    expect(localStorage.getItem('sp27_epoch_ROOM42')).toBeNull()

    // SAS verified key
    const sasMgr = new SasSecurityManager()
    sasMgr.clientHostEcdhPubHex = 'pub-abc'
    sasMgr.clientSecurityFingerprint = '123-456'
    sasMgr.confirmSas(
      'host',
      false,
      'ROOM42',
      {
        onStatusChange: vi.fn(),
        onRecordsReceived: vi.fn().mockResolvedValue([]),
        onAckReceived: vi.fn(),
        onRequestSync: vi.fn(),
        onSasVerified: vi.fn()
      },
      vi.fn().mockResolvedValue(undefined),
      vi.fn().mockResolvedValue(undefined)
    )
    expect(localStorage.getItem('acme-sync_verified_sas_ROOM42_pub-abc')).toBe('123-456')
    expect(localStorage.getItem('scoutingpro_verified_sas_ROOM42_pub-abc')).toBeNull()

    // Calibrated clock anchor key
    expect(getClockAnchorKey('evt-42')).toBe('acme-sync_clock_anchor_evt-42')
    const clk = getCalibratedClockForEvent('evt-42')
    clk.calibrateFromHostSamples([{ hostNow: Date.now(), clientMonoM1: 10, clientMonoM2: 14, rttMs: 4, hostEpoch: 1 }])
    expect(localStorage.getItem('acme-sync_clock_anchor_evt-42')).toBeTruthy()
    expect(localStorage.getItem('sp27_clock_anchor_evt-42')).toBeNull()
  })

  it('runs useSyncRoomRuntime standalone without Pinia and preserves transient recovery gate & standby SAS suppression', async () => {
    resetSyncHostAdapters()
    let currentStatus: any = 'offline'
    let currentRtc: any = null
    let standby = false
    let capturedCallbacks: any = null

    const mockRtc = {
      host: vi.fn().mockResolvedValue(undefined),
      join: vi.fn().mockResolvedValue(undefined),
      requestSync: vi.fn(),
      disconnect: vi.fn(),
      updateCallbacks: vi.fn((next: any) => {
        capturedCallbacks = { ...(capturedCallbacks || {}), ...next }
      }),
      isHostMode: () => false,
      isStandbyHost: () => standby,
      sendMessage: vi.fn().mockResolvedValue(undefined),
      getStatus: () => currentStatus
    }

    configureSyncHostAdapters({
      platform: {
        isMobileDevice: () => true,
        isStaticCloudHost: () => true
      }
    })

    // Spy on createWebRtcService via wrapper check: verify runtime creates service when null or reuses alive
    const onSasVerificationRequired = vi.fn()
    const onTransientRecovery = vi.fn()
    const onTransientRecoveryProjection = vi.fn()
    const onClientSyncPipelineTriggered = vi.fn()
    let crdtTrigger: ((peerId?: string) => Promise<boolean>) | null = null

    const runtime = useSyncRoomRuntime({
      getRoomId: () => 'room-1',
      getRoomMetadata: () => ({ id: 'room-1', name: 'Room 1', inviteCode: 'ROOM1', hostId: 'host-u1' }),
      getIdentity: () => ({ userId: 'client-u1', username: 'Client1', token: 'tok-1' }),
      canActAsHost: () => false,
      isRoomHost: () => false,
      isSessionConflictActive: () => false,
      isStandbyHost: () => standby,
      getConnectionStatus: () => currentStatus,
      getCurrentRtcService: () => currentRtc,
      setCurrentRtcService: (rtc) => {
        currentRtc = rtc
      },
      setCrdtSyncTrigger: (fn) => {
        crdtTrigger = fn
      },
      events: {
        onStatusChange: (s) => {
          currentStatus = s
        },
        onSasVerificationRequired,
        onTransientRecovery,
        onTransientRecoveryProjection,
        onClientSyncPipelineTriggered
      }
    })

    const handle = getOrCreateEventCrdt('room-1', { enableHttp: false, enableIndexedDb: false })
    await runtime.attachCrdtHandle(handle)
    expect(crdtTrigger).toBeTypeOf('function')

    // Inject mockRtc as an already-alive service so updateCallbacks captures runtime callbacks without network
    currentStatus = 'waiting'
    currentRtc = mockRtc as any
    await runtime.setupRoom()
    expect(mockRtc.updateCallbacks).toHaveBeenCalledTimes(1)
    capturedCallbacks = mockRtc.updateCallbacks.mock.calls[0]![0]

    // Standby SAS suppression: suppress stale host-side scout prompts, but surface active Host ('host')
    // verification so Standby CRDT sync cannot deadlock in PENDING_VERIFICATION on device user switch.
    standby = true
    capturedCallbacks.onSasVerificationRequired({ peerId: 'scout-1', username: 'Scout' }, '000-111')
    expect(onSasVerificationRequired).not.toHaveBeenCalled()
    capturedCallbacks.onSasVerificationRequired({ peerId: 'host', username: 'Host' }, '111-222')
    expect(onSasVerificationRequired).toHaveBeenCalledTimes(1)

    standby = false
    capturedCallbacks.onSasVerificationRequired({ peerId: 'scout-1', username: 'Scout' }, '000-111')
    expect(onSasVerificationRequired).toHaveBeenCalledTimes(2)

    // Initial connect triggers full sync pipeline
    const hub = runtime.getCrdtHub()!
    const fullSyncSpy = vi.spyOn(hub, 'triggerFullSyncWithPeer').mockResolvedValue(true)

    capturedCallbacks.onPeerDataChannelOpen('host')
    expect(isCrdtTransportActive('room-1')).toBe(true)

    currentStatus = 'connected'
    await runtime.handleStatusTransition('connected', 'connecting')
    expect(onClientSyncPipelineTriggered).toHaveBeenCalledTimes(1)
    expect(mockRtc.requestSync).toHaveBeenCalledTimes(1)
    expect(fullSyncSpy).toHaveBeenCalledTimes(1)

    // Transient degraded -> connected on same open channel skips full sync
    capturedCallbacks.onStatusChange('degraded')
    expect(isCrdtTransportActive('room-1')).toBe(false)
    currentStatus = 'connected'
    await runtime.handleStatusTransition('connected', 'degraded')
    expect(isCrdtTransportActive('room-1')).toBe(true)
    expect(onTransientRecoveryProjection).toHaveBeenCalledWith('room-1')
    expect(onTransientRecovery).toHaveBeenCalledTimes(1)
    expect(mockRtc.requestSync).toHaveBeenCalledTimes(1)
    expect(fullSyncSpy).toHaveBeenCalledTimes(1)

    // Close host channel -> next reconnect re-triggers full sync
    capturedCallbacks.onPeerDataChannelClose('host')
    expect(isCrdtTransportActive('room-1')).toBe(false)
    capturedCallbacks.onPeerDataChannelOpen('host')
    await new Promise((r) => setTimeout(r, 1250))
    await runtime.handleStatusTransition('connected', 'degraded')
    expect(mockRtc.requestSync).toHaveBeenCalledTimes(2)
    expect(fullSyncSpy).toHaveBeenCalledTimes(2)

    runtime.cleanupRoom()
    expect(currentRtc).toBeNull()
    expect(isCrdtTransportActive('room-1')).toBe(false)
  })

  it('dispatches registered WebRtcCustomMessageHandler plugins, clears state, and falls through to onCustomMessage', async () => {
    const handledMsgs: any[] = []
    const clearSpy = vi.fn()
    const onCustomMessage = vi.fn()

    const unregister = registerWebRtcMessageHandler({
      id: 'test-telemetry-plugin',
      canHandle: (type) => type === 'CUSTOM_TELEMETRY',
      handle: async (_ctx, msg) => {
        handledMsgs.push(msg)
        return true
      },
      clearState: clearSpy
    })

    const handler = createChannelMessageHandler({
      isHostMode: () => false,
      currentInviteCode: () => 'ROOM99',
      getHostSessionId: () => 'host-s1',
      getCurrentHostSessionId: () => 'host-s1',
      setCurrentHostSessionId: vi.fn(),
      callbacks: {
        onStatusChange: vi.fn(),
        onRecordsReceived: vi.fn().mockResolvedValue([]),
        onAckReceived: vi.fn(),
        onRequestSync: vi.fn(),
        onCustomMessage
      },
      clients: new Map(),
      stagedClients: new Map(),
      scoutIdToClientIds: new Map(),
      clientIdToScoutId: new Map(),
      clientIdToScoutName: new Map(),
      pendingTakeovers: new Map(),
      takeoverCooldowns: new Map(),
      offlineMessages: new OfflineMessageManager(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      promoteTakeover: vi.fn(),
      enqueueHostTask: async (_s, t) => await t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      setStatus: vi.fn()
    })

    await handler({ data: JSON.stringify({ type: 'CUSTOM_TELEMETRY', authCode: 'ROOM99', value: 42 }) } as MessageEvent, 'host')
    expect(handledMsgs).toHaveLength(1)
    expect(handledMsgs[0].value).toBe(42)
    expect(onCustomMessage).not.toHaveBeenCalled()

    await handler({ data: JSON.stringify({ type: 'OTHER_CUSTOM', authCode: 'ROOM99', ok: true }) } as MessageEvent, 'host')
    expect(onCustomMessage).toHaveBeenCalledTimes(1)
    expect(onCustomMessage.mock.calls[0]![0]).toMatchObject({ type: 'OTHER_CUSTOM', ok: true })

    clearWebRtcMessageHandlerStates()
    expect(clearSpy).toHaveBeenCalledTimes(1)

    unregister()
    expect(clearSpy).toHaveBeenCalledTimes(2)
    unregisterWebRtcMessageHandler('test-telemetry-plugin')

    // Smoke-check createWebRtcService still instantiates cleanly with zero Pinia
    const rtc = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn()
    })
    expect(rtc.getStatus()).toBe('offline')
    rtc.disconnect()
  })

  it('re-attaches crdtHub and re-binds crdtTrigger when setupRoom replaces a non-alive existingRtc', async () => {
    resetSyncHostAdapters()
    let currentStatus: any = 'offline'
    const oldMockRtc: any = {
      host: vi.fn().mockResolvedValue(undefined),
      join: vi.fn().mockResolvedValue(undefined),
      requestSync: vi.fn(),
      disconnect: vi.fn(),
      updateCallbacks: vi.fn(),
      isHostMode: () => false,
      isStandbyHost: () => false,
      sendMessage: vi.fn().mockResolvedValue(undefined)
    }
    let currentRtc: any = oldMockRtc
    let crdtTrigger: ((peerId?: string) => Promise<boolean>) | null = null

    const runtime = useSyncRoomRuntime({
      getRoomId: () => 'room-reattach',
      getRoomMetadata: () => ({ id: 'room-reattach', name: 'Reattach Room', inviteCode: 'REAT26', hostId: 'host-u1' }),
      getIdentity: () => ({ userId: 'client-u1', username: 'Client1', token: 'tok-1' }),
      canActAsHost: () => false,
      isRoomHost: () => false,
      isSessionConflictActive: () => false,
      isStandbyHost: () => false,
      getConnectionStatus: () => currentStatus,
      getCurrentRtcService: () => currentRtc,
      setCurrentRtcService: (rtc) => {
        currentRtc = rtc
      },
      setCrdtSyncTrigger: (fn) => {
        crdtTrigger = fn
      },
      events: {
        onStatusChange: (s) => {
          currentStatus = s
        }
      }
    })

    const handle = getOrCreateEventCrdt('room-reattach', { enableHttp: false, enableIndexedDb: false })
    await runtime.attachCrdtHandle(handle)
    expect(runtime.getCrdtHub()).not.toBeNull()
    expect(crdtTrigger).toBeTypeOf('function')

    // oldMockRtc is offline -> setupRoom() runs cleanupRoom() then creates a fresh service; crdtHub must stay attached
    await runtime.setupRoom()
    expect(oldMockRtc.disconnect).toHaveBeenCalledTimes(1)
    expect(currentRtc).not.toBe(oldMockRtc)
    expect(currentRtc).not.toBeNull()
    expect(runtime.getCrdtHub()).not.toBeNull()
    expect(crdtTrigger).toBeTypeOf('function')

    // Verify new hub & trigger actually work
    const hub = runtime.getCrdtHub()!
    const fullSyncSpy = vi.spyOn(hub, 'triggerFullSyncWithPeer').mockResolvedValue(true)
    expect(await crdtTrigger!('host')).toBe(true)
    expect(fullSyncSpy).toHaveBeenCalledWith('host')

    runtime.cleanupRoom()
  })

  it('preserves transient recovery gate when delayed onPeerDataChannelOpen("host") arrives after clock calibration', async () => {
    resetSyncHostAdapters()
    let currentStatus: any = 'waiting'
    let capturedCallbacks: any = null

    const mockRtc = {
      host: vi.fn().mockResolvedValue(undefined),
      join: vi.fn().mockResolvedValue(undefined),
      requestSync: vi.fn(),
      disconnect: vi.fn(),
      updateCallbacks: vi.fn((next: any) => {
        capturedCallbacks = { ...(capturedCallbacks || {}), ...next }
      }),
      isHostMode: () => false,
      isStandbyHost: () => false,
      sendMessage: vi.fn().mockResolvedValue(undefined)
    }
    let currentRtc: any = mockRtc
    const onTransientRecovery = vi.fn().mockResolvedValue(undefined)

    const runtime = useSyncRoomRuntime({
      getRoomId: () => 'room-cal-race',
      getRoomMetadata: () => ({ id: 'room-cal-race', name: 'Cal Race Room', inviteCode: 'CALR26', hostId: 'host-u1' }),
      getIdentity: () => ({ userId: 'client-u1', username: 'Client1', token: 'tok-1' }),
      canActAsHost: () => false,
      isRoomHost: () => false,
      isSessionConflictActive: () => false,
      isStandbyHost: () => false,
      getConnectionStatus: () => currentStatus,
      getCurrentRtcService: () => currentRtc,
      setCurrentRtcService: (rtc) => {
        currentRtc = rtc
      },
      setCrdtSyncTrigger: () => {},
      events: {
        onStatusChange: (s) => {
          currentStatus = s
        },
        onTransientRecovery
      }
    })

    const handle = getOrCreateEventCrdt('room-cal-race', { enableHttp: false, enableIndexedDb: false })
    await runtime.attachCrdtHandle(handle)
    const hub = runtime.getCrdtHub()!
    const fullSyncSpy = vi.spyOn(hub, 'triggerFullSyncWithPeer').mockResolvedValue(true)

    await runtime.setupRoom()
    expect(mockRtc.updateCallbacks).toHaveBeenCalledTimes(1)
    capturedCallbacks = mockRtc.updateCallbacks.mock.calls[0]![0]
    expect(capturedCallbacks).toBeTruthy()

    let nowMs = 1_700_000_000_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs)
    try {
      // 1. Initial connect fires status='connected' first -> triggers initial REQUEST_SYNC & sets hostChannelNeedsFullSync=false
      currentStatus = 'connected'
      await runtime.handleStatusTransition('connected', 'connecting')
      expect(mockRtc.requestSync).toHaveBeenCalledTimes(1)
      expect(fullSyncSpy).toHaveBeenCalledTimes(1)

      // 2. 80ms later, clock calibration finishes and fires delayed onPeerDataChannelOpen('host')
      nowMs += 80
      capturedCallbacks.onPeerDataChannelOpen('host')

      // 3. Later transient degraded -> connected recovery on the same still-open channel MUST NOT re-trigger REQUEST_SYNC
      nowMs += 5000
      currentStatus = 'degraded'
      capturedCallbacks.onStatusChange('degraded')
      currentStatus = 'connected'
      await runtime.handleStatusTransition('connected', 'degraded')

      expect(onTransientRecovery).toHaveBeenCalledTimes(1)
      expect(mockRtc.requestSync).toHaveBeenCalledTimes(1)
      expect(fullSyncSpy).toHaveBeenCalledTimes(1)

      // 4. Positive control: real DC close + reopen MUST trigger full resync again
      nowMs += 5000
      capturedCallbacks.onPeerDataChannelClose('host')
      capturedCallbacks.onPeerDataChannelOpen('host')
      await runtime.handleStatusTransition('connected', 'connecting')
      expect(mockRtc.requestSync).toHaveBeenCalledTimes(2)
      expect(fullSyncSpy).toHaveBeenCalledTimes(2)
    } finally {
      nowSpy.mockRestore()
      runtime.cleanupRoom()
    }
  })
})
