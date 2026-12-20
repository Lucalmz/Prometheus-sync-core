import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import mqtt from 'mqtt'
import {
  NonceLruCache,
  deriveHmacKey,
  deriveSignalingTopicHash,
  pureJsPbkdf2Sha256,
  sha256Hex,
  encryptSignalingData,
  exportEcdhPublicKey,
  generateEcdhKeyPair,
  signSignalingPayload,
  verifySignalingPayload,
  computeSecurityFingerprint
} from '../utils/crypto'
import { SignalingChannel } from '../webrtc/signaling'
import { createWebRtcService } from '../webrtc'
import { createHostSignalingHandler } from '../webrtc/hostSession'
import { createClientSession } from '../webrtc/clientSession'
import { createClientVirtualFallbackController } from '../webrtc/clientVirtualFallback'
import { createChannelMessageHandler } from '../webrtc/channelMessageHandler'
import { createHostElectionController, compareHostAuthority } from '../webrtc/hostElection'
import { discoverRoomWitness } from '../webrtc/roomDiscovery'
import {
  saveEpochWitnessRecord,
  getEpochWitnessRecord,
  MAX_VALID_HOST_EPOCH
} from '../webrtc/epochStore'
import { SasSecurityManager } from '../webrtc/sasManager'
import { OfflineMessageManager } from '../webrtc/offlineQueue'
import { PeerConnectionManager } from '../webrtc/peerManager'
import { VirtualDataChannel, tryDecryptVirtualFrame } from '../webrtc/virtualDataChannel'
import { createCrdtChunkReassembler, MAX_CRDT_CHUNKS_PER_MSG } from '../crdt/crdtChunker'
import { createWebRtcCrdtSynchronizerHub, createStandaloneCrdtStore } from '../crdt/webrtcCrdtSynchronizer'
import { DataChannelSender } from '../transport/dataChannelSender'
import { setupSelfHealing } from '../webrtc/selfHealing'
import {
  configureSyncHostAdapters,
  resetSyncHostAdapters
} from '../sync/adapters'

vi.mock('mqtt', () => ({
  default: {
    connect: vi.fn()
  }
}))

function createMockPeer(overrides: Record<string, any> = {}) {
  return {
    createOffer: vi.fn().mockResolvedValue({ type: 'offer', sdp: 'v=0\r\n' }),
    createAnswer: vi.fn().mockResolvedValue({ type: 'answer', sdp: 'v=0\r\n' }),
    setLocalDescription: vi.fn().mockResolvedValue(undefined),
    setRemoteDescription: vi.fn().mockResolvedValue(undefined),
    addIceCandidate: vi.fn().mockResolvedValue(undefined),
    createDataChannel: vi.fn(() => ({
      readyState: 'open',
      send: vi.fn(),
      close: vi.fn(),
      onopen: null,
      onclose: null,
      onerror: null,
      onmessage: null
    })),
    close: vi.fn(),
    getStats: vi.fn().mockResolvedValue(new Map()),
    connectionState: 'connected',
    iceConnectionState: 'connected',
    iceGatheringState: 'complete',
    signalingState: 'have-local-offer',
    onicecandidate: null,
    onconnectionstatechange: null,
    oniceconnectionstatechange: null,
    ondatachannel: null,
    ...overrides
  } as any
}

async function generateAesKey(): Promise<CryptoKey> {
  return await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

describe('Security & Kernel Hardening Regression Suite (R1-R17)', () => {
  let mockMqttClient: any
  const originalRtc = global.RTCPeerConnection
  const originalGetRandomValues = crypto.getRandomValues.bind(crypto)
  const servicesToClose: Array<{ disconnect: () => void }> = []

  const track = <T extends { disconnect: () => void }>(svc: T): T => {
    servicesToClose.push(svc)
    return svc
  }

  beforeEach(() => {
    localStorage.clear()
    resetSyncHostAdapters()
    ;(globalThis as any).__TEST_PBKDF2_ITERATIONS__ = 10
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = true
    ;(globalThis as any).__TEST_HOST_PROBE_MS__ = 10
    ;(globalThis as any).__TEST_DISCOVERY_MS__ = 20

    mockMqttClient = {
      on: vi.fn(),
      subscribe: vi.fn(),
      publish: vi.fn(),
      unsubscribe: vi.fn(),
      end: vi.fn(),
      removeAllListeners: vi.fn(),
      connected: true
    }
    vi.mocked(mqtt.connect).mockReturnValue(mockMqttClient)
    global.RTCPeerConnection = vi.fn().mockImplementation(() => createMockPeer()) as any
  })

  afterEach(() => {
    while (servicesToClose.length > 0) {
      try {
        servicesToClose.pop()?.disconnect()
      } catch {}
    }
    delete (globalThis as any).__TEST_PBKDF2_ITERATIONS__
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    delete (globalThis as any).__TEST_HOST_PROBE_MS__
    delete (globalThis as any).__TEST_DISCOVERY_MS__
    Object.defineProperty(crypto, 'getRandomValues', { value: originalGetRandomValues, configurable: true })
    global.RTCPeerConnection = originalRtc
    resetSyncHostAdapters()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('R1: Host ignores client-sent SESSION_KICKED, SESSION_CONFLICT, TAKEOVER_PROMPT, TAKEOVER_SUCCESS, ACK_SYNC, EVENT_METADATA', async () => {
    const callbacks = {
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onSessionKicked: vi.fn(),
      onSessionConflict: vi.fn(),
      onTakeoverPrompt: vi.fn(),
      onTakeoverSuccess: vi.fn(),
      onEventMetadataReceived: vi.fn()
    }
    const kickClientSpy = vi.fn()
    const setStatusSpy = vi.fn()
    const hostHandler = createChannelMessageHandler({
      isHostMode: () => true,
      currentInviteCode: () => 'R1ROOM',
      getHostSessionId: () => 'host-s1',
      getCurrentHostSessionId: () => 'host-s1',
      setCurrentHostSessionId: vi.fn(),
      callbacks,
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
      enqueueHostTask: (_s, t) => t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      kickClient: kickClientSpy,
      setStatus: setStatusSpy
    })

    for (const msg of [
      { type: 'SESSION_KICKED', reason: 'spoofed' },
      { type: 'SESSION_CONFLICT', conflictingUsername: 'Admin', conflictingUserId: 'u1' },
      { type: 'TAKEOVER_PROMPT', requesterUsername: 'Mallory', timeoutSeconds: 15 },
      { type: 'TAKEOVER_SUCCESS' },
      { type: 'ACK_SYNC', recordIds: ['r1'] },
      { type: 'EVENT_METADATA', event: { id: 'evil-evt', name: 'Evil' } }
    ]) {
      await hostHandler({ data: JSON.stringify(msg) } as MessageEvent, 'client_r1')
    }
    expect(kickClientSpy).not.toHaveBeenCalled()
    expect(setStatusSpy).not.toHaveBeenCalled()
    expect(callbacks.onSessionKicked).not.toHaveBeenCalled()
    expect(callbacks.onSessionConflict).not.toHaveBeenCalled()
    expect(callbacks.onTakeoverPrompt).not.toHaveBeenCalled()
    expect(callbacks.onTakeoverSuccess).not.toHaveBeenCalled()
    expect(callbacks.onAckReceived).not.toHaveBeenCalled()
    expect(callbacks.onEventMetadataReceived).not.toHaveBeenCalled()
  })

  it('R2: remote sas_verified does NOT auto-approve PENDING_VERIFICATION on Host or Client', async () => {
    const saveTrustSpy = vi.fn().mockResolvedValue(undefined)
    configureSyncHostAdapters({
      trust: {
        getOrCreateDeviceIdentity: async () => {
          const kp = await generateEcdhKeyPair()
          return { deviceId: 'host-r2', keyPair: kp, publicKeyHex: await exportEcdhPublicKey(kp.publicKey), createdAt: Date.now() }
        },
        evaluatePeerKeyTrust: async () => ({
          status: 'KEY_ROTATION_ALERT',
          level: 'WARNING',
          previousKeyHex: '04old',
          reason: 'key_changed',
          message: 'rotated'
        }),
        savePeerTrustRecord: saveTrustSpy
      }
    })

    const sas = new SasSecurityManager()
    sas.clientSasStates.set('peer_r2', 'PENDING_VERIFICATION')
    sas.clientEcdhPubHexes.set('peer_r2', '04deadbeef')
    sas.clientFingerprints.set('peer_r2', 'AAAA-BBBB')
    const hostConfirmSpy = vi.fn()
    const hostHandler = createHostSignalingHandler({
      clients: new Map(),
      stagedClients: new Map(),
      preOfferCandidates: new Map(),
      enqueueHostTask: (_s, t) => t(),
      updateHostStatus: vi.fn(),
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => true,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      sas,
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => null,
      getLocalEcdhPubHex: () => '04host',
      getLocalDeviceId: () => 'host-dev',
      getHostSessionId: () => 'host-sess',
      getCurrentInviteCode: () => 'R2ROOM',
      getCurrentEventMetadata: () => null,
      sendMessage: vi.fn().mockResolvedValue(undefined),
      handleChannelMessage: vi.fn().mockResolvedValue(undefined),
      confirmSas: hostConfirmSpy,
      rejectSas: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() }
    })
    hostHandler({ sender: 'peer_r2', type: 'sas_verified' })
    expect(hostConfirmSpy).not.toHaveBeenCalled()
    expect(sas.clientSasStates.get('peer_r2')).toBe('PENDING_VERIFICATION')
    expect(saveTrustSpy).not.toHaveBeenCalled()

    // Client side
    const clientSas = new SasSecurityManager()
    clientSas.clientSasState = 'PENDING_VERIFICATION'
    const clientConfirmSpy = vi.fn()
    const clientSession = createClientSession({
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => false,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      sas: clientSas,
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => null,
      getLocalEcdhPubHex: () => '04client',
      getLocalDeviceId: () => 'client-dev',
      getCurrentInviteCode: () => 'R2ROOM',
      getCurrentHostSessionId: () => 'host-sess',
      setCurrentHostSessionId: vi.fn(),
      getClientSessionId: () => 'cs-1',
      setClientSessionId: vi.fn(),
      getClientHostSenderId: () => 'host-peer',
      setClientHostSenderId: vi.fn(),
      getClientPc: () => null,
      setClientPc: vi.fn(),
      getClientDc: () => null,
      setClientDc: vi.fn(),
      getClientSender: () => null,
      setClientSender: vi.fn(),
      getClientPendingCandidates: () => [],
      setClientPendingCandidates: vi.fn(),
      getClientForceRelay: () => false,
      setClientForceRelay: vi.fn(),
      isExplicitlyClosed: () => false,
      getStatus: () => 'connecting',
      setStatus: vi.fn(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      handleChannelMessage: vi.fn().mockResolvedValue(undefined),
      confirmSas: clientConfirmSpy,
      rejectSas: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() }
    })
    await clientSession.handleClientSignalingMessage({ sender: 'host-peer', type: 'sas_verified' })
    expect(clientConfirmSpy).not.toHaveBeenCalled()
    expect(clientSas.clientSasState).toBe('PENDING_VERIFICATION')
  })

  it('R3: spoofed sas_challenge cannot overwrite clientSecurityFingerprint or spoof sender', async () => {
    const localFp = await computeSecurityFingerprint('04client', '04host', 'R3ROOM')
    const clientSas = new SasSecurityManager()
    clientSas.clientSasState = 'PENDING_VERIFICATION'
    clientSas.clientHostEcdhPubHex = '04host'
    clientSas.clientSecurityFingerprint = localFp
    const onSasReq = vi.fn()
    const clientSession = createClientSession({
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => false,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => localFp
      }),
      sas: clientSas,
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => null,
      getLocalEcdhPubHex: () => '04client',
      getLocalDeviceId: () => 'client-dev',
      getCurrentInviteCode: () => 'R3ROOM',
      getCurrentHostSessionId: () => 'host-s1',
      setCurrentHostSessionId: vi.fn(),
      getClientSessionId: () => 'cs-1',
      setClientSessionId: vi.fn(),
      getClientHostSenderId: () => 'legit-host',
      setClientHostSenderId: vi.fn(),
      getClientPc: () => null,
      setClientPc: vi.fn(),
      getClientDc: () => null,
      setClientDc: vi.fn(),
      getClientSender: () => null,
      setClientSender: vi.fn(),
      getClientPendingCandidates: () => [],
      setClientPendingCandidates: vi.fn(),
      getClientForceRelay: () => false,
      setClientForceRelay: vi.fn(),
      isExplicitlyClosed: () => false,
      getStatus: () => 'connecting',
      setStatus: vi.fn(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      handleChannelMessage: vi.fn().mockResolvedValue(undefined),
      rejectSas: vi.fn(),
      callbacks: {
        onStatusChange: vi.fn(),
        onRecordsReceived: vi.fn(),
        onAckReceived: vi.fn(),
        onRequestSync: vi.fn(),
        onSasVerificationRequired: onSasReq
      }
    })

    // Wrong fingerprint from bound host
    await clientSession.handleClientSignalingMessage({
      sender: 'legit-host',
      type: 'sas_challenge',
      fingerprint: 'FAKE-0000'
    })
    // Wrong sender with matching fingerprint
    await clientSession.handleClientSignalingMessage({
      sender: 'evil-peer',
      type: 'sas_challenge',
      fingerprint: localFp
    })
    expect(clientSas.clientSecurityFingerprint).toBe(localFp)
    expect(onSasReq).not.toHaveBeenCalled()

    // Legitimate host with matching fingerprint succeeds
    await clientSession.handleClientSignalingMessage({
      sender: 'legit-host',
      type: 'sas_challenge',
      fingerprint: localFp
    })
    expect(onSasReq).toHaveBeenCalledWith(expect.objectContaining({ peerId: 'host' }), localFp)
  })

  it('R4: REQUEST_SYNC cannot overwrite bound userId or flush victim offline DMs; DIRECT_MESSAGE enforces bound sender & quarantine blocks all mutations', async () => {
    const clientIdToScoutId = new Map<string, string>([['peer_a', 'alice'], ['peer_q', 'mallory_q']])
    const clientIdToScoutName = new Map<string, string>([['peer_a', 'Alice'], ['peer_q', 'MalloryQ']])
    const scoutIdToClientIds = new Map<string, Set<string>>([
      ['alice', new Set(['peer_a'])],
      ['mallory_q', new Set(['peer_q'])]
    ])
    const offlineMessages = new OfflineMessageManager()
    offlineMessages.enqueue('victim', { type: 'DIRECT_MESSAGE', senderId: 'admin', content: 'secret-dm' } as any)
    const sent: Array<{ msg: any; target?: string }> = []
    const callbacks = {
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onDirectMessageReceived: vi.fn(),
      onTagUpdateReceived: vi.fn(),
      onCustomFieldUpdateReceived: vi.fn(),
      onAssignmentUpdateReceived: vi.fn(),
      onPitScoutUpdateReceived: vi.fn(),
      onPitScoutBatchSyncReceived: vi.fn()
    }
    const handler = createChannelMessageHandler({
      isHostMode: () => true,
      currentInviteCode: () => 'R4ROOM',
      getHostSessionId: () => 'h1',
      getCurrentHostSessionId: () => 'h1',
      setCurrentHostSessionId: vi.fn(),
      getUserId: () => 'host-admin',
      getUsername: () => 'HostAdmin',
      callbacks,
      clients: new Map([
        ['peer_a', { pc: createMockPeer(), dc: { readyState: 'open' } as any, pendingCandidates: [] }],
        ['peer_q', { pc: createMockPeer(), dc: { readyState: 'open' } as any, pendingCandidates: [] }]
      ]),
      stagedClients: new Map(),
      scoutIdToClientIds,
      clientIdToScoutId,
      clientIdToScoutName,
      pendingTakeovers: new Map(),
      takeoverCooldowns: new Map(),
      offlineMessages,
      sendMessage: vi.fn(async (msg, target) => { sent.push({ msg, target }) }),
      promoteTakeover: vi.fn(),
      enqueueHostTask: (_s, t) => t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      setStatus: vi.fn()
    })

    // Bound Alice tries to claim victim via REQUEST_SYNC
    await handler(
      { data: JSON.stringify({ type: 'REQUEST_SYNC', senderUserId: 'victim', senderUserName: 'Victim' }) } as MessageEvent,
      'peer_a'
    )
    expect(clientIdToScoutId.get('peer_a')).toBe('alice')
    expect(sent.some((s) => s.msg?.content === 'secret-dm')).toBe(false)

    // Bound Alice sends DM claiming senderId='host-admin'
    await handler(
      { data: JSON.stringify({ type: 'DIRECT_MESSAGE', targetId: 'host', senderId: 'host-admin', senderName: 'HostAdmin', content: 'hi' }) } as MessageEvent,
      'peer_a'
    )
    expect(callbacks.onDirectMessageReceived).toHaveBeenCalledWith(
      expect.objectContaining({ senderId: 'alice', senderName: 'Alice' })
    )

    // Trigger quarantine on peer_q via duplicate name 'Alice'
    await handler(
      { data: JSON.stringify({ type: 'REQUEST_SYNC', senderUserId: 'mallory_q', senderUserName: 'Alice' }) } as MessageEvent,
      'peer_q'
    )
    expect(handler.isQuarantinedPeer('peer_q')).toBe(true)

    callbacks.onDirectMessageReceived.mockClear()
    for (const msg of [
      { type: 'DIRECT_MESSAGE', targetId: 'host', content: 'spam' },
      { type: 'TEAM_TAGS_UPDATE', eventId: 'e1', tag: { id: 't1' } },
      { type: 'CUSTOM_FIELD_UPDATE', field: { id: 'f1' } },
      { type: 'ASSIGNMENT_UPDATE', assignment: { id: 'a1' } },
      { type: 'PIT_SCOUT_UPDATE', record: { teamNumber: 254 } },
      { type: 'PIT_SCOUT_BATCH_SYNC', records: [{ teamNumber: 254 }] }
    ]) {
      await handler({ data: JSON.stringify(msg) } as MessageEvent, 'peer_q')
    }
    expect(callbacks.onDirectMessageReceived).not.toHaveBeenCalled()
    expect(callbacks.onTagUpdateReceived).not.toHaveBeenCalled()
    expect(callbacks.onCustomFieldUpdateReceived).not.toHaveBeenCalled()
    expect(callbacks.onAssignmentUpdateReceived).not.toHaveBeenCalled()
    expect(callbacks.onPitScoutUpdateReceived).not.toHaveBeenCalled()
    expect(callbacks.onPitScoutBatchSyncReceived).not.toHaveBeenCalled()
  })

  it('R5: TAKEOVER_DECISION requires oldClientId, cooldowns are case-insensitive, and IDENTITY_MIGRATION/MERGE_ACCOUNT_REQUEST enforce ownership', async () => {
    const promoteTakeover = vi.fn()
    const sendMessage = vi.fn().mockResolvedValue(undefined)
    const pendingTakeovers = new Map<string, any>()
    const takeoverCooldowns = new Map<string, number>()
    const clientIdToScoutId = new Map<string, string>([['victim_sock', 'victim'], ['attacker_sock', 'attacker']])
    const clientIdToScoutName = new Map<string, string>([['victim_sock', 'Alice'], ['attacker_sock', 'Mallory']])
    const scoutIdToClientIds = new Map<string, Set<string>>([
      ['victim', new Set(['victim_sock'])],
      ['attacker', new Set(['attacker_sock'])]
    ])
    const callbacks = {
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onIdentityMigration: vi.fn()
    }
    configureSyncHostAdapters({
      identity: {
        getIdentity: () => ({ userId: 'host_u', username: 'HostOwner' }),
        authenticateCredentials: async (u: string) => ({ id: 'target_ok', username: u, token: 'tok' }),
        verifyTicket: async () => ({ valid: false })
      }
    })
    const handler = createChannelMessageHandler({
      isHostMode: () => true,
      currentInviteCode: () => 'R5ROOM',
      getHostSessionId: () => 'h1',
      getCurrentHostSessionId: () => 'h1',
      setCurrentHostSessionId: vi.fn(),
      getUserId: () => 'host_u',
      getUsername: () => 'HostOwner',
      callbacks,
      clients: new Map([
        ['victim_sock', { pc: createMockPeer(), dc: { readyState: 'open' } as any, pendingCandidates: [] }],
        ['attacker_sock', { pc: createMockPeer(), dc: { readyState: 'open' } as any, pendingCandidates: [] }]
      ]),
      stagedClients: new Map(),
      scoutIdToClientIds,
      clientIdToScoutId,
      clientIdToScoutName,
      pendingTakeovers,
      takeoverCooldowns,
      offlineMessages: new OfflineMessageManager(),
      sendMessage,
      promoteTakeover,
      enqueueHostTask: (_s, t) => t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      setStatus: vi.fn()
    })

    // Case-insensitive takeover cooldown
    await handler(
      { data: JSON.stringify({ type: 'TAKEOVER_REQUEST', username: 'Alice', userId: 'victim' }) } as MessageEvent,
      'attacker_sock'
    )
    expect(pendingTakeovers.has('victim')).toBe(true)
    await handler(
      { data: JSON.stringify({ type: 'TAKEOVER_REQUEST', username: 'alice', userId: 'victim' }) } as MessageEvent,
      'attacker_sock'
    )
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'SESSION_CONFLICT', rejected: true }), 'attacker_sock')

    // Attacker tries to self-approve takeover
    await handler(
      { data: JSON.stringify({ type: 'TAKEOVER_DECISION', username: 'Alice', permit: true }) } as MessageEvent,
      'attacker_sock'
    )
    expect(promoteTakeover).not.toHaveBeenCalled()
    expect(pendingTakeovers.has('victim')).toBe(true)

    // Attacker tries to migrate victim's scoutId
    await handler(
      { data: JSON.stringify({ type: 'IDENTITY_MIGRATION', eventId: 'e1', oldScoutId: 'victim', newScoutId: 'evil', newScoutName: 'Evil' }) } as MessageEvent,
      'attacker_sock'
    )
    expect(clientIdToScoutId.get('victim_sock')).toBe('victim')
    expect(callbacks.onIdentityMigration).not.toHaveBeenCalled()

    // Attacker tries to merge victim's account
    sendMessage.mockClear()
    await handler(
      { data: JSON.stringify({ type: 'MERGE_ACCOUNT_REQUEST', requestId: 'm1', targetUsername: 'T', targetPassword: 'p', sourceUserId: 'victim' }) } as MessageEvent,
      'attacker_sock'
    )
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'MERGE_ACCOUNT_RESPONSE', requestId: 'm1', success: false }),
      'attacker_sock'
    )
    expect(clientIdToScoutId.get('victim_sock')).toBe('victim')
  })

  it('R6: fail-closed HMAC, CSPRNG required for AES-GCM, NonceLruCache resists shifted clock eviction, and SignalingChannel enforces HMAC/nonce/epoch bounds', async () => {
    expect(await verifySignalingPayload(null, { a: 1 }, 'deadbeef')).toBe(false)

    const aesKey = await generateAesKey()
    Object.defineProperty(crypto, 'getRandomValues', { value: undefined, configurable: true })
    await expect(encryptSignalingData(aesKey, 'hello')).rejects.toThrow(/CSPRNG/i)
    Object.defineProperty(crypto, 'getRandomValues', { value: originalGetRandomValues, configurable: true })

    // NonceLruCache stores local insertedAt so remote-shifted refNow cannot purge fresh entries
    const cache = new NonceLruCache(2, 1000)
    const now = Date.now()
    expect(cache.verifyAndAdd('n1', now, now)).toBe(true)
    expect(cache.verifyAndAdd('n2', now, now)).toBe(true)
    const futureRef = now + 100_000
    expect(cache.verifyAndAdd('n3', futureRef, futureRef)).toBe(true)
    // FIFO drops oldest ('n1'), leaving 'n2' intact rather than purging everything
    expect(cache.has('n2')).toBe(true)

    // SignalingChannel strict mode (no __TEST_ALLOW_UNSIGNED_SIGNALING__)
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    const received: any[] = []
    const ch = new SignalingChannel('STRICT-R6')
    await ch.initTopic()
    ch.connect({ onMessage: (m) => { received.push(m) } })
    const onMsg = mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'message')?.[1]
    const hmacKey = (await deriveHmacKey('STRICT-R6'))!

    // Unsigned dropped
    await onMsg('topic', new TextEncoder().encode(JSON.stringify({ type: 'client_hello', sender: 's1', timestamp: Date.now(), nonce: 'a1' })))
    // Signed but missing nonce dropped
    const noNonce: any = { type: 'client_hello', sender: 's1', timestamp: Date.now() }
    noNonce.signature = await signSignalingPayload(hmacKey, noNonce)
    await onMsg('topic', new TextEncoder().encode(JSON.stringify(noNonce)))
    // Huge epoch_beacon dropped
    const beaconCb = vi.fn()
    ch.close()
    const ch2 = new SignalingChannel('STRICT-R6')
    await ch2.initTopic()
    ch2.connect({ onMessage: () => {}, onEpochBeacon: beaconCb })
    const onMsg2 = mockMqttClient.on.mock.calls.filter((c: any) => c[0] === 'message').pop()?.[1]
    const badBeacon: any = { type: 'epoch_beacon', sender: 'b1', hostEpoch: MAX_VALID_HOST_EPOCH + 10, authoritativeEventId: 'e1' }
    badBeacon.signature = await signSignalingPayload(hmacKey, badBeacon)
    await onMsg2(ch2.getBeaconTopic(), new TextEncoder().encode(JSON.stringify(badBeacon)))
    expect(received).toHaveLength(0)
    expect(beaconCb).not.toHaveBeenCalled()
    ch2.close()
  })

  it('R7/R8/R9: Host decrypts & validates trust BEFORE allocating PC, detects in-session key flapping, and does not evict legit same-deviceId peer on rejected Offer', async () => {
    const evalSpy = vi.fn().mockImplementation(async (params: any) => {
      if (params.publicKeyHex === 'attacker-bad-key') {
        return { status: 'KEY_ROTATION_ALERT', level: 'CRITICAL', message: 'MITM' }
      }
      return { status: 'TOFU_FIRST_SEEN', message: 'ok' }
    })
    configureSyncHostAdapters({
      trust: {
        getOrCreateDeviceIdentity: async () => {
          const kp = await generateEcdhKeyPair()
          return { deviceId: 'host-dev', keyPair: kp, publicKeyHex: await exportEcdhPublicKey(kp.publicKey), createdAt: Date.now() }
        },
        evaluatePeerKeyTrust: evalSpy,
        savePeerTrustRecord: vi.fn().mockResolvedValue(undefined)
      }
    })

    const clients = new Map<string, any>()
    const sas = new SasSecurityManager()
    const legitPc = createMockPeer()
    const legitDc = { readyState: 'open', close: vi.fn(), send: vi.fn(), onmessage: null, onopen: null, onclose: null, onerror: null }
    clients.set('legit_peer', { pc: legitPc, dc: legitDc, sessionId: 's-legit' })
    sas.clientDeviceIds.set('legit_peer', 'shared-dev-123')
    sas.clientEcdhPubHexes.set('legit_peer', '04legitkey')
    sas.clientSasStates.set('legit_peer', 'VERIFIED')

    const clientKp = await generateEcdhKeyPair()
    const clientPubHex = await exportEcdhPublicKey(clientKp.publicKey)

    const hostHandler = createHostSignalingHandler({
      clients,
      stagedClients: new Map(),
      preOfferCandidates: new Map(),
      enqueueHostTask: (_s, t) => t(),
      updateHostStatus: vi.fn(),
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => true,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      sas,
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => clientKp,
      getLocalEcdhPubHex: () => clientPubHex,
      getLocalDeviceId: () => 'host-dev',
      getHostSessionId: () => 'host-sess',
      getCurrentInviteCode: () => 'R789',
      getCurrentEventMetadata: () => null,
      sendMessage: vi.fn(),
      handleChannelMessage: vi.fn(),
      rejectSas: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() }
    })

    // R7: Offer decrypt failure allocates NO PC and leaves NO entry in clients / clientSharedKeys
    const callsBeforeR7 = vi.mocked(global.RTCPeerConnection).mock.calls.length
    hostHandler({
      sender: 'bad_decrypt_peer',
      ecdhPublicKey: clientPubHex,
      offer: { iv: '00'.repeat(12), ciphertext: 'ff'.repeat(32) },
      clientSessionId: 's-bad'
    })
    await vi.waitFor(() => {
      expect(sas.clientSharedKeys.has('bad_decrypt_peer')).toBe(false)
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(vi.mocked(global.RTCPeerConnection).mock.calls.length).toBe(callsBeforeR7)
    expect(clients.has('bad_decrypt_peer')).toBe(false)

    // R9: Rejected Offer reusing legit_peer's deviceId must NOT close legit_peer
    hostHandler({
      sender: 'attacker_same_dev',
      deviceId: 'shared-dev-123',
      ecdhPublicKey: 'attacker-bad-key',
      offer: { type: 'offer', sdp: 'v=0\r\n' },
      clientSessionId: 's-atk'
    })
    await vi.waitFor(() => expect(evalSpy).toHaveBeenCalledWith(expect.objectContaining({ publicKeyHex: 'attacker-bad-key' })))
    expect(legitPc.close).not.toHaveBeenCalled()
    expect(clients.has('legit_peer')).toBe(true)

    // R8: Same-sender key change sets isInSessionFlapping=true
    hostHandler({
      sender: 'legit_peer',
      deviceId: 'shared-dev-123',
      ecdhPublicKey: clientPubHex,
      offer: { type: 'offer', sdp: 'v=0\r\n' },
      clientSessionId: 's-flap'
    })
    await vi.waitFor(() => {
      expect(evalSpy).toHaveBeenCalledWith(expect.objectContaining({ publicKeyHex: clientPubHex, isInSessionFlapping: true }))
    })
  })

  it('R10: epoch fencing rejects unepoched/invalid/stale epochs, spoofed HOST_LEAVING, and uses deterministic code-point comparator', async () => {
    expect(compareHostAuthority(1, 'd1', 'A', 1, 'd2', 'a')).toBeGreaterThan(0) // 'A' (65) < 'a' (97)

    // epochStore stale-epoch & ceiling guards
    saveEpochWitnessRecord({
      inviteCode: 'R10RM',
      highestSeenEpoch: 5,
      authoritativeEventId: 'evt-real',
      hostUserId: 'real-host',
      extra: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'v']))
    })
    saveEpochWitnessRecord({
      inviteCode: 'R10RM',
      highestSeenEpoch: 2,
      authoritativeEventId: 'evt-stale',
      hostUserId: 'stale-host'
    })
    saveEpochWitnessRecord({
      inviteCode: 'R10RM',
      highestSeenEpoch: Number.MAX_SAFE_INTEGER
    })
    const stored = getEpochWitnessRecord('R10RM')!
    expect(stored.highestSeenEpoch).toBe(5)
    expect(stored.authoritativeEventId).toBe('evt-real')
    expect(Object.keys(stored.extra || {}).length).toBeLessThanOrEqual(20)

    // Epoch 5 Host rejects unepoched host_takeover & host_heartbeat
    const setStatus = vi.fn()
    const election = createHostElectionController({
      getSignaling: () => ({
        clientId: 'host-self',
        send: vi.fn().mockResolvedValue(undefined),
        publishEpochBeacon: vi.fn().mockResolvedValue(undefined)
      } as any),
      getIsHostMode: () => true,
      setIsHostMode: vi.fn(),
      getHostSessionId: () => 'host-s5',
      setHostSessionId: vi.fn(),
      setCurrentHostSessionId: vi.fn(),
      getLocalDeviceId: () => 'dev-5',
      getLocalEcdhPubHex: () => '04host5',
      getHostIpv6: () => null,
      getCurrentInviteCode: () => 'R10RM',
      getCurrentEventMetadata: () => null,
      resolveCurrentUsername: () => 'Host5',
      resolveCurrentUserId: () => 'u5',
      getClientPc: () => null,
      getClientDc: () => null,
      setClientSender: vi.fn(),
      clients: new Map(),
      stagedClients: new Map(),
      scoutIdToClientIds: new Map(),
      clientIdToScoutId: new Map(),
      clientIdToScoutName: new Map(),
      hostQueues: new Map(),
      preOfferCandidates: new Map(),
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => true,
        callbacks: { onStatusChange: setStatus, onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus,
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      setStatus,
      updateHostStatus: vi.fn(),
      callbacks: { onStatusChange: setStatus, onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
      clientSession: {
        setupClientConnection: vi.fn().mockResolvedValue(undefined),
        handleClientSignalingMessage: vi.fn().mockResolvedValue(undefined),
        stopDataChannelHeartbeat: vi.fn(),
        hardResetChannels: vi.fn()
      },
      hostSignalingHandler: vi.fn()
    })
    election.prepareForHostStart()
    const hostMsgHandler = election.createHostSignalingMessageHandler(Date.now())
    await hostMsgHandler({ type: 'host_takeover', sender: 'rogue', newHostSessionId: 'rogue-s', deviceId: 'dev-0' })
    await hostMsgHandler({ type: 'host_heartbeat', sender: 'rogue', hostSessionId: 'a-smaller-id', deviceId: 'dev-0' })
    expect(election.isStandbyHostMode).toBe(false)
    election.stopAllElectionTimers()

    // Bound Client rejects missing / 0 / NaN / oversized hostEpoch and spoofed HOST_LEAVING
    const onActiveHostLeft = vi.fn()
    const clientSession = createClientSession({
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => false,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      sas: new SasSecurityManager(),
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => null,
      getLocalEcdhPubHex: () => '04c',
      getLocalDeviceId: () => 'cd',
      getCurrentInviteCode: () => 'R10RM',
      getCurrentHostSessionId: () => 'host-s5',
      setCurrentHostSessionId: vi.fn(),
      getClientSessionId: () => 'cs-5',
      setClientSessionId: vi.fn(),
      getClientHostSenderId: () => 'host-peer-5',
      setClientHostSenderId: vi.fn(),
      getClientPc: () => null,
      setClientPc: vi.fn(),
      getClientDc: () => null,
      setClientDc: vi.fn(),
      getClientSender: () => null,
      setClientSender: vi.fn(),
      getClientPendingCandidates: () => [],
      setClientPendingCandidates: vi.fn(),
      getClientForceRelay: () => false,
      setClientForceRelay: vi.fn(),
      isExplicitlyClosed: () => false,
      getStatus: () => 'connected',
      setStatus: vi.fn(),
      sendMessage: vi.fn(),
      handleChannelMessage: vi.fn(),
      rejectSas: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn(), onActiveHostLeft }
    })

    for (const badEpoch of [undefined, 0, -2, Number.NaN, MAX_VALID_HOST_EPOCH + 1]) {
      await clientSession.handleClientSignalingMessage({
        type: 'host_takeover',
        sender: 'rogue',
        newHostSessionId: 'rogue-s',
        ...(badEpoch !== undefined ? { hostEpoch: badEpoch } : {})
      })
    }
    await clientSession.handleClientSignalingMessage({
      type: 'HOST_LEAVING',
      sender: 'rogue',
      hostSessionId: 'host-s5'
    })
    await clientSession.handleClientSignalingMessage({
      type: 'HOST_LEAVING',
      sender: 'host-peer-5',
      hostSessionId: 'wrong-sess'
    })
    expect(onActiveHostLeft).not.toHaveBeenCalled()
  })

  it('R11: CRDT chunker rejects invalid headers, isolates peerScope, and synchronizer re-verifies assembled eventId', async () => {
    const r = createCrdtChunkReassembler()
    expect(() =>
      r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 't1', chunkIndex: 0, totalChunks: 1.5, chunkData: 'x' } as any)
    ).not.toThrow()
    expect(
      r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 't1', chunkIndex: 0, totalChunks: MAX_CRDT_CHUNKS_PER_MSG + 1, chunkData: 'x' } as any)
    ).toBeNull()

    // Mismatched totalChunks drops transfer
    expect(
      r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 't-mis', chunkIndex: 0, totalChunks: 2, chunkData: 'a' } as any, 'p1')
    ).toBeNull()
    expect(
      r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 't-mis', chunkIndex: 1, totalChunks: 3, chunkData: 'b' } as any, 'p1')
    ).toBeNull()
    expect(r.pendingCount()).toBe(0)

    // Cross-peer isolation with identical transferId
    const payload = JSON.stringify({ type: 'CRDT_SYNC_MSG', eventId: 'e1', fromClientId: 'c1', toClientId: 'h', requestId: null, message: 1, body: {} })
    const mid = Math.floor(payload.length / 2)
    expect(r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 'same', chunkIndex: 0, totalChunks: 2, chunkData: payload.slice(0, mid) } as any, 'peerA')).toBeNull()
    expect(r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 'same', chunkIndex: 1, totalChunks: 2, chunkData: 'CORRUPT' } as any, 'peerB')).toBeNull()
    const assembled = r.pushChunk({ type: 'CRDT_SYNC_CHUNK', eventId: 'e1', transferId: 'same', chunkIndex: 1, totalChunks: 2, chunkData: payload.slice(mid) } as any, 'peerA')
    expect(assembled?.type).toBe('CRDT_SYNC_MSG')

    // Synchronizer rejects assembled frame whose inner eventId mismatches outer chunk eventId
    const store = createStandaloneCrdtStore('s-r11', () => Date.now())
    const sanitize = vi.fn(async (_p, m) => m)
    const sync = createWebRtcCrdtSynchronizerHub({
      store,
      eventId: 'evt-expected',
      clientId: 'host',
      getNowMs: () => Date.now(),
      sendToPeer: vi.fn(),
      sanitizeIncomingMessage: sanitize
    })
    const spoofedInner = JSON.stringify({ type: 'CRDT_SYNC_MSG', eventId: 'evt-evil', fromClientId: 'p1', toClientId: 'host', requestId: null, message: 1, body: {} })
    sync.handleIncomingMessage('p1', {
      type: 'CRDT_SYNC_CHUNK',
      eventId: 'evt-expected',
      transferId: 'spoof-ev',
      chunkIndex: 0,
      totalChunks: 1,
      chunkData: spoofedInner
    } as any)
    await new Promise((res) => setTimeout(res, 10))
    expect(sanitize).not.toHaveBeenCalled()
    await sync.destroy()
  })

  it('R12: roomDiscovery deduplicates duplicate maxKnownHlcPt witnesses from the same device/sender', async () => {
    const resPromise = discoverRoomWitness({ inviteCode: 'R12RM', timeoutMs: 120 })
    await vi.waitFor(() => expect(mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'message')).toBeDefined())
    const onConnect = mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'connect')?.[1]
    const onMsg = mockMqttClient.on.mock.calls.find((c: any) => c[0] === 'message')?.[1]
    onConnect?.()
    await onMsg('t', new TextEncoder().encode(JSON.stringify({ type: 'epoch_witness', sender: 'sybil', deviceId: 'dev-sybil', maxKnownHlcPt: 9999999999999 })))
    await onMsg('t', new TextEncoder().encode(JSON.stringify({ type: 'epoch_witness', sender: 'sybil', deviceId: 'dev-sybil', maxKnownHlcPt: 9999999999999 })))
    const res = await resPromise
    expect(res.witnessMaxHlcPts).toHaveLength(1)
  })

  it('R13: PING on active TURN DataChannel does NOT promote unconnected stagedClients probe or close active PC/DC', async () => {
    const activePc = createMockPeer()
    const activeDc = { readyState: 'open', close: vi.fn(), send: vi.fn(), onmessage: null, onopen: null, onclose: null, onerror: null } as any
    const stagedPc = createMockPeer({ connectionState: 'connecting' })
    const clients = new Map<string, any>([['peer_turn', { pc: activePc, dc: activeDc, sessionId: 's-turn' }]])
    const stagedClients = new Map<string, any>([['peer_turn', { pc: stagedPc, dc: undefined, sessionId: 's-probe' }]])

    const handler = createChannelMessageHandler({
      isHostMode: () => true,
      currentInviteCode: () => 'R13RM',
      getHostSessionId: () => 'h1',
      getCurrentHostSessionId: () => 'h1',
      setCurrentHostSessionId: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn() },
      clients,
      stagedClients,
      scoutIdToClientIds: new Map(),
      clientIdToScoutId: new Map(),
      clientIdToScoutName: new Map(),
      pendingTakeovers: new Map(),
      takeoverCooldowns: new Map(),
      offlineMessages: new OfflineMessageManager(),
      sendMessage: vi.fn().mockResolvedValue(undefined),
      promoteTakeover: vi.fn(),
      enqueueHostTask: (_s, t) => t(),
      cleanupPeerResources: vi.fn(),
      closeClient: vi.fn(),
      setStatus: vi.fn()
    })

    await handler({ data: JSON.stringify({ type: 'PING', timestamp: Date.now() }), target: activeDc } as any, 'peer_turn')
    expect(activePc.close).not.toHaveBeenCalled()
    expect(activeDc.close).not.toHaveBeenCalled()
    expect(clients.get('peer_turn')?.pc).toBe(activePc)
    expect(stagedClients.get('peer_turn')?.pc).toBe(stagedPc)
  })

  it('R14: SelfHealing.dispose() stops in-flight pingPeer/resume from calling reconnectNow', async () => {
    let resolvePing!: (v: boolean) => void
    const reconnectNow = vi.fn().mockResolvedValue(true)
    const sh = setupSelfHealing({
      getStatus: () => 'connected',
      reconnectNow,
      isHealthy: () => false,
      pingPeer: () => new Promise<boolean>((r) => { resolvePing = r })
    })
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((r) => setTimeout(r, 10))
    sh.dispose()
    resolvePing(false)
    await new Promise((r) => setTimeout(r, 10))
    expect(reconnectNow).not.toHaveBeenCalled()
  })

  it('R15: VirtualDataChannel rejects replayed/reflected frames and refuses activation while PENDING_VERIFICATION', async () => {
    const aesKey = await generateAesKey()
    const vdc = new VirtualDataChannel({
      sessionId: 'sess-r15',
      direction: 'h2c',
      getSignaling: () => null,
      getSharedAesKey: () => aesKey,
      getTargetPeerId: () => 'peer-1'
    })
    const encReflected = await encryptSignalingData(aesKey, JSON.stringify({ vdc: 'data', sessionId: 'sess-r15', seq: 1, dir: 'h2c', payload: 'hi' }))
    const reflected = await tryDecryptVirtualFrame(aesKey, encReflected)
    expect(reflected).not.toBeNull()
    expect(vdc.validateIncomingFrame(reflected!)).toBe(false)

    const encValid = await encryptSignalingData(aesKey, JSON.stringify({ vdc: 'data', sessionId: 'sess-r15', seq: 1, dir: 'c2h', payload: 'ok' }))
    const valid = await tryDecryptVirtualFrame(aesKey, encValid)
    expect(vdc.validateIncomingFrame(valid!)).toBe(true)
    // Exact ciphertext / IV / seq replay is rejected
    expect(vdc.validateIncomingFrame(valid!)).toBe(false)

    const ctrl = createClientVirtualFallbackController({
      ctx: {
        sas: { clientSasState: 'PENDING_VERIFICATION', clientSharedAesKey: aesKey },
        getClientDc: () => null,
        getClientHostSenderId: () => 'host-1',
        getClientPc: () => null,
        peerMgr: { markVirtualChannelActive: vi.fn() }
      } as any,
      getAttemptEpoch: () => 1,
      clearFailedEpochIfMatch: vi.fn(),
      clearConnectWatchdog: vi.fn(),
      clearReconnectTimer: vi.fn(),
      startDataChannelHeartbeat: vi.fn(),
      checkAndScheduleSilentUpgrade: vi.fn().mockResolvedValue(undefined),
      getSilentUpgradeProbeCount: () => 0,
      incrementSilentUpgradeProbeCount: () => 1
    })
    expect(ctrl.activateVirtualFallbackChannel(1, 'sess-unverified')).toBe(false)
    expect(ctrl.getActiveVirtualDc()).toBeNull()
  })

  it('R16: DataChannelSender rejects 30,000 CJK chars (~90 KB UTF-8) exceeding 64 KiB MAX_PAYLOAD_SIZE', async () => {
    const dc = { readyState: 'open', bufferedAmount: 0, send: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() } as any
    const sender = new DataChannelSender(dc)
    const cjkPayload = '中'.repeat(30_000)
    expect(cjkPayload.length).toBe(30_000)
    await expect(sender.enqueueSend(cjkPayload)).rejects.toThrow(/90000 bytes exceeds MAX_PAYLOAD_SIZE/i)
    expect(dc.send).not.toHaveBeenCalled()
  })

  it('R17: Host fails closed (PENDING_VERIFICATION) when clientSasStates has no entry for peer', async () => {
    const onPeerOpen = vi.fn()
    const sas = new SasSecurityManager()
    const clients = new Map<string, any>()
    let capturedOnChannel: ((ev: any) => void) | null = null
    global.RTCPeerConnection = vi.fn().mockImplementation(() => {
      const peer = createMockPeer()
      Object.defineProperty(peer, 'ondatachannel', {
        configurable: true,
        get: () => capturedOnChannel,
        set: (fn: any) => { capturedOnChannel = fn }
      })
      return peer
    }) as any
    const hostHandler = createHostSignalingHandler({
      clients,
      stagedClients: new Map(),
      preOfferCandidates: new Map(),
      enqueueHostTask: (_s, t) => t(),
      updateHostStatus: vi.fn(),
      peerMgr: new PeerConnectionManager({
        getSignaling: () => null,
        isHostMode: () => true,
        callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn(), onPeerDataChannelOpen: onPeerOpen },
        setStatus: vi.fn(),
        getClientSharedAesKey: () => null,
        getClientSharedKey: () => null,
        getClientFingerprint: () => undefined,
        getClientSecurityFingerprint: () => ''
      }),
      sas,
      getSignaling: () => ({ send: vi.fn(), isConnected: () => true } as any),
      getLocalEcdhKeyPair: () => null,
      getLocalEcdhPubHex: () => '',
      getLocalDeviceId: () => 'host-dev',
      getHostSessionId: () => 'host-s17',
      getCurrentInviteCode: () => 'R17ROOM',
      getCurrentEventMetadata: () => null,
      sendMessage: vi.fn(),
      handleChannelMessage: vi.fn(),
      rejectSas: vi.fn(),
      callbacks: { onStatusChange: vi.fn(), onRecordsReceived: vi.fn(), onAckReceived: vi.fn(), onRequestSync: vi.fn(), onPeerDataChannelOpen: onPeerOpen }
    })

    hostHandler({ sender: 'peer_r17', offer: { type: 'offer', sdp: 'v=0\r\n' }, clientSessionId: 's17' })
    await vi.waitFor(() => expect(capturedOnChannel).toBeTypeOf('function'))
    // Simulate missing SAS state (undefined) when native DC opens: must NOT fire onPeerDataChannelOpen
    sas.clientSasStates.delete('peer_r17')
    const dc = { label: 'data', readyState: 'open', send: vi.fn(), close: vi.fn(), onopen: null as any, onclose: null as any, onmessage: null as any }
    capturedOnChannel!({ channel: dc })
    dc.onopen?.()
    expect(onPeerOpen).not.toHaveBeenCalled()

    // Public service API also reports PENDING_VERIFICATION for unknown peers
    const svc = track(
      createWebRtcService({
        onStatusChange: vi.fn(),
        onRecordsReceived: vi.fn().mockResolvedValue([]),
        onAckReceived: vi.fn(),
        onRequestSync: vi.fn()
      })
    )
    await svc.host('R17ROOM')
    expect(svc.getSasState('unknown_peer')).toBe('PENDING_VERIFICATION')
  })

  it('Wire Protocol v2: deriveSignalingTopicHash hardens topics with PBKDF2-HMAC and matches between WebCrypto and pure-JS', async () => {
    const room = 'AB12CD'
    const suffix = '-scoutingpro27'
    const webCryptoKey = await deriveHmacKey(room, 'scoutingpro27', 10)
    const pureJsBytes = pureJsPbkdf2Sha256(
      new TextEncoder().encode(room),
      new TextEncoder().encode('scoutingpro27'),
      10
    )
    const pureJsKey = { __pureJsKeyBytes: pureJsBytes } as unknown as CryptoKey

    const v2WebCrypto = await deriveSignalingTopicHash(webCryptoKey, room, suffix)
    const v2PureJs = await deriveSignalingTopicHash(pureJsKey, room, suffix)
    const legacyHash = await sha256Hex(room + suffix)
    const otherSuffixHash = await deriveSignalingTopicHash(webCryptoKey, room, '-other-ns')

    expect(v2WebCrypto).toBe(v2PureJs)
    expect(v2WebCrypto).toMatch(/^[0-9a-f]{64}$/)
    expect(v2WebCrypto).not.toBe(legacyHash)
    expect(v2WebCrypto).not.toBe(otherSuffixHash)
  })
})
