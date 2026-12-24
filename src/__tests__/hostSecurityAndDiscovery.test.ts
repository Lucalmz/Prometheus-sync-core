import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  computeHostKeyFingerprint,
  deriveHmacKey,
  exportEcdsaPublicKey,
  generateEcdsaKeyPair,
  signHostAuthorityPayload,
  signSignalingPayload,
  verifyHostAuthorityPayload
} from '../utils/crypto'
import { SignalingChannel } from '../webrtc/signaling'
import { createWebRtcService } from '../webrtc'
import { MAX_UNVERIFIED_EPOCH_JUMP } from '../webrtc/hostElection'
import {
  getEpochWitnessRecord,
  migrateEpochWitnessCode,
  saveEpochWitnessRecord,
  MAX_VALID_HOST_EPOCH
} from '../webrtc/epochStore'
import { discoverRoomWitness } from '../webrtc/roomDiscovery'
import { configureSyncHostAdapters, resetSyncHostAdapters } from '../sync/adapters'
import { resetClockRegistryForTesting } from '../clock'

interface PublishedFrame {
  topic: string
  payload: string
  parsed: any
}

interface MockMqttInstance {
  handlers: Record<string, ((...args: any[]) => any)[]>
  published: PublishedFrame[]
  subscribed: string[]
  connected: boolean
  on: (ev: string, fn: (...args: any[]) => any) => MockMqttInstance
  subscribe: (topic: string, cb?: (err: any) => void) => void
  unsubscribe: () => void
  publish: (topic: string, msg: string | Uint8Array) => void
  removeAllListeners: () => void
  end: () => void
  emitMessage: (topic: string, data: any) => Promise<void>
  emitEvent: (ev: string, arg?: any) => void
}

const createdMqttClients: MockMqttInstance[] = []
let autoConnectMqtt = true
let relayMqttBus = false

function createMockMqttClient(): MockMqttInstance {
  const instance: MockMqttInstance = {
    handlers: {},
    published: [],
    subscribed: [],
    connected: autoConnectMqtt,
    on(ev, fn) {
      if (!this.handlers[ev]) this.handlers[ev] = []
      this.handlers[ev].push(fn)
      if (ev === 'connect' && autoConnectMqtt) {
        fn()
      }
      return this
    },
    subscribe(topic, cb) {
      this.subscribed.push(topic)
      cb?.(null)
    },
    unsubscribe() {},
    publish(topic, msg) {
      const payload = typeof msg === 'string' ? msg : new TextDecoder().decode(msg)
      let parsed: any = null
      try {
        parsed = JSON.parse(payload)
      } catch {}
      this.published.push({ topic, payload, parsed })
      if (relayMqttBus) {
        for (const peer of createdMqttClients) {
          if (peer === this) continue
          if (peer.subscribed.includes(topic)) {
            void peer.emitMessage(topic, payload)
          }
        }
      }
    },
    removeAllListeners() {
      this.handlers = {}
    },
    end() {
      this.connected = false
    },
    async emitMessage(topic, data) {
      const listeners = this.handlers['message'] || []
      const bytes = new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data))
      for (const listener of listeners) {
        await listener(topic, bytes)
      }
    },
    emitEvent(ev, arg) {
      const listeners = this.handlers[ev] || []
      for (const fn of listeners) {
        fn(arg)
      }
    }
  }
  createdMqttClients.push(instance)
  return instance
}

vi.mock('mqtt', () => ({
  default: {
    connect: vi.fn().mockImplementation(() => createMockMqttClient())
  }
}))

describe('Host Authority ECDSA Signing, Anti-Hijack Epoch Fencing & Room Discovery Pinning (v0.3.0)', () => {
  const origRtcpc = global.RTCPeerConnection

  beforeEach(() => {
    localStorage.clear()
    resetClockRegistryForTesting()
    resetSyncHostAdapters()
    createdMqttClients.length = 0
    autoConnectMqtt = true
    relayMqttBus = false
    ;(globalThis as any).__TEST_PBKDF2_ITERATIONS__ = 10
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = true
    ;(globalThis as any).__TEST_PROBE_MS__ = 30
    ;(globalThis as any).__TEST_DISCOVERY_MS__ = 50
    vi.clearAllMocks()

    global.RTCPeerConnection = vi.fn().mockImplementation(() => ({
      createOffer: vi.fn().mockResolvedValue({ type: 'offer', sdp: 'fake' }),
      createAnswer: vi.fn().mockResolvedValue({ type: 'answer', sdp: 'fake' }),
      setLocalDescription: vi.fn().mockResolvedValue(undefined),
      setRemoteDescription: vi.fn().mockResolvedValue(undefined),
      addIceCandidate: vi.fn().mockResolvedValue(undefined),
      createDataChannel: vi.fn().mockReturnValue({
        send: vi.fn(),
        close: vi.fn(),
        readyState: 'open',
        onopen: null,
        onclose: null,
        onerror: null,
        onmessage: null
      }),
      close: vi.fn(),
      getStats: vi.fn().mockResolvedValue(new Map()),
      connectionState: 'connected',
      iceConnectionState: 'connected',
      iceGatheringState: 'complete',
      onicecandidate: null,
      onconnectionstatechange: null,
      oniceconnectionstatechange: null,
      ondatachannel: null
    })) as any
  })

  afterEach(() => {
    global.RTCPeerConnection = origRtcpc
    delete (globalThis as any).__TEST_PBKDF2_ITERATIONS__
    delete (globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__
    delete (globalThis as any).__TEST_PROBE_MS__
    delete (globalThis as any).__TEST_DISCOVERY_MS__
    localStorage.clear()
  })

  it('signs and verifies Host control-plane payloads and detects tampering on any authority field', async () => {
    const keyPair = await generateEcdsaKeyPair()
    const pub = await exportEcdsaPublicKey(keyPair.publicKey)
    const fp = computeHostKeyFingerprint(pub)
    expect(fp).toMatch(/^[0-9a-f]{16}$/)

    const beacon = {
      type: 'epoch_beacon',
      inviteCode: 'ABCDEF7',
      hostEpoch: 2,
      hostSessionId: 'host-s2',
      hostDeviceId: 'dev-host-1',
      hostUserId: 'alice',
      authoritativeEventId: 'uuid-real',
      eventName: 'Championship',
      publishedAt: Date.now()
    }
    const sig = await signHostAuthorityPayload(keyPair.privateKey, beacon)
    expect(await verifyHostAuthorityPayload(pub, beacon, sig)).toBe(true)

    // Envelope mutations (sender/signature) do not break authority signature
    expect(await verifyHostAuthorityPayload(pub, { ...beacon, sender: 'relay-x', signature: 'hmac-x' }, sig)).toBe(true)

    // Mutating eventName or hostEpoch MUST fail verification
    expect(await verifyHostAuthorityPayload(pub, { ...beacon, eventName: 'Poisoned Name' }, sig)).toBe(false)
    expect(await verifyHostAuthorityPayload(pub, { ...beacon, hostEpoch: 999 }, sig)).toBe(false)
    expect(await verifyHostAuthorityPayload(pub, beacon, 'AAAA' + sig.slice(4))).toBe(false)
  })

  it('SignalingChannel drops epoch_beacon and host_heartbeat with invalid Host ECDSA signature or mismatched fingerprint', async () => {
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = false
    const keyPair = await generateEcdsaKeyPair()
    const pub = await exportEcdsaPublicKey(keyPair.publicKey)
    const fp = computeHostKeyFingerprint(pub)
    const hmacKey = await deriveHmacKey('SECROOM')

    const onEpochBeacon = vi.fn()
    const onMessage = vi.fn()
    const ch = new SignalingChannel('SECROOM')
    await ch.initTopic()
    ch.connect({ onMessage, onEpochBeacon })
    const mqttClient = createdMqttClients[createdMqttClients.length - 1]!
    const mainTopic = mqttClient.subscribed.find((t) => !t.endsWith('/epoch-beacon'))!
    const beaconTopic = mqttClient.subscribed.find((t) => t.endsWith('/epoch-beacon'))!

    // Valid room HMAC but tampered eventName breaking Host ECDSA signature
    const legitBeacon: any = {
      type: 'epoch_beacon',
      inviteCode: 'SECROOM',
      hostEpoch: 2,
      hostSessionId: 'h2',
      hostDeviceId: 'd2',
      hostUserId: 'alice',
      authoritativeEventId: 'evt-1',
      eventName: 'Real Event',
      publishedAt: Date.now(),
      sender: 'host-sender',
      hostSigningPubKey: pub,
      hostKeyFingerprint: fp
    }
    legitBeacon.hostSignature = await signHostAuthorityPayload(keyPair.privateKey, legitBeacon)

    const tamperedBeacon = { ...legitBeacon, eventName: 'Fake Poisoned Name' }
    tamperedBeacon.signature = await signSignalingPayload(hmacKey, tamperedBeacon)
    await mqttClient.emitMessage(beaconTopic, tamperedBeacon)
    expect(onEpochBeacon).not.toHaveBeenCalled()

    // Mismatched fingerprint MUST be dropped
    const badFpBeat: any = {
      type: 'host_heartbeat',
      sender: 'host-sender',
      hostSessionId: 'h2',
      deviceId: 'd2',
      userId: 'alice',
      hostEpoch: 2,
      timestamp: Date.now(),
      nonce: 'n-bad-fp',
      hostSigningPubKey: pub,
      hostKeyFingerprint: '0000000000000000',
      hostSignature: await signHostAuthorityPayload(keyPair.privateKey, {
        type: 'host_heartbeat',
        hostSessionId: 'h2',
        deviceId: 'd2',
        userId: 'alice',
        hostEpoch: 2,
        timestamp: Date.now()
      })
    }
    badFpBeat.signature = await signSignalingPayload(hmacKey, badFpBeat)
    await mqttClient.emitMessage(mainTopic, badFpBeat)
    expect(onMessage).not.toHaveBeenCalled()

    // Legit beacon with valid HMAC + valid ECDSA MUST be accepted and marked verified
    legitBeacon.signature = await signSignalingPayload(hmacKey, legitBeacon)
    await mqttClient.emitMessage(beaconTopic, legitBeacon)
    expect(onEpochBeacon).toHaveBeenCalledTimes(1)
    expect(onEpochBeacon.mock.calls[0]![0]._hostSignatureVerified).toBe(true)

    ch.close()
  })

  it('prevents foreign hostUserId and unverified 1e9 epoch jumps from demoting an active authoritative Host', async () => {
    const keyPair = await generateEcdsaKeyPair()
    const pub = await exportEcdsaPublicKey(keyPair.publicKey)
    configureSyncHostAdapters({
      trust: {
        getOrCreateDeviceIdentity: vi.fn().mockResolvedValue({
          deviceId: 'dev-real-host',
          keyPair: null,
          publicKeyHex: '',
          signingKeyPair: keyPair,
          signingPubKey: pub,
          createdAt: Date.now()
        })
      }
    })

    const onHostPromoted = vi.fn()
    const onHostDemoted = vi.fn()
    const svc = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onHostPromoted,
      onHostDemoted
    })

    await svc.host(
      'SAFE123',
      { id: 'uuid-safe', name: 'Safe Regional', inviteCode: 'SAFE123', hostId: 'alice' },
      'Alice',
      'alice'
    )
    await vi.waitFor(() => expect(onHostPromoted).toHaveBeenCalled())
    expect(svc.isHostMode()).toBe(true)
    expect(svc.getHostEpoch?.()).toBe(1)

    const mqttClient = createdMqttClients[createdMqttClients.length - 1]!
    const mainTopic = mqttClient.subscribed.find((t) => !t.endsWith('/epoch-beacon'))!
    const beaconTopic = mqttClient.subscribed.find((t) => t.endsWith('/epoch-beacon'))!

    // 1. Foreign hostUserId sends epoch_beacon with epoch=2
    await mqttClient.emitMessage(beaconTopic, {
      type: 'epoch_beacon',
      inviteCode: 'SAFE123',
      hostEpoch: 2,
      hostSessionId: 'evil-s',
      hostDeviceId: 'evil-dev',
      hostUserId: 'mallory',
      authoritativeEventId: 'uuid-evil',
      eventName: 'Hijacked',
      publishedAt: Date.now(),
      sender: 'mallory-sender'
    })
    expect(svc.isHostMode()).toBe(true)
    expect(svc.isStandbyHost()).toBe(false)
    expect(svc.getHostEpoch?.()).toBe(1)

    // 2. Unverified spoofed same-userId packet jumps straight to MAX_VALID_HOST_EPOCH (1e9)
    await mqttClient.emitMessage(mainTopic, {
      type: 'host_takeover',
      sender: 'mallory-sender',
      newHostSessionId: 'dos-s',
      deviceId: 'evil-dev',
      userId: 'alice',
      hostEpoch: MAX_VALID_HOST_EPOCH
    })
    await mqttClient.emitMessage(beaconTopic, {
      type: 'epoch_beacon',
      inviteCode: 'SAFE123',
      hostEpoch: MAX_UNVERIFIED_EPOCH_JUMP + 50,
      hostSessionId: 'dos-beacon',
      hostDeviceId: 'evil-dev',
      hostUserId: 'alice',
      authoritativeEventId: 'uuid-safe',
      eventName: 'Safe Regional',
      publishedAt: Date.now(),
      sender: 'mallory-sender'
    })
    expect(svc.isHostMode()).toBe(true)
    expect(svc.getHostEpoch?.()).toBe(1)
    expect(onHostDemoted).not.toHaveBeenCalled()

    // 3. Legitimate same-hostUserId Standby takeover with epoch=2 still demotes normally
    await mqttClient.emitMessage(mainTopic, {
      type: 'host_takeover',
      sender: 'alice-laptop-b',
      newHostSessionId: 'alice-s2',
      deviceId: 'dev-alice-b',
      userId: 'alice',
      hostEpoch: 2
    })
    expect(svc.isStandbyHost()).toBe(true)
    expect(svc.getHostEpoch?.()).toBe(2)
    expect(onHostDemoted).toHaveBeenCalledWith({
      hostSessionId: 'alice-s2',
      hostDeviceId: 'dev-alice-b'
    })

    svc.disconnect()
  })

  it('discoverRoomWitness accurately reports offline, not_found_online, beaconOnly, and QR pin mismatch', async () => {
    // 1. Offline / broker unreachable
    autoConnectMqtt = false
    const offlinePromise = discoverRoomWitness({ inviteCode: 'OFFRM12', timeoutMs: 40 })
    await vi.waitFor(() => expect(createdMqttClients.length).toBeGreaterThan(0))
    createdMqttClients[createdMqttClients.length - 1]!.emitEvent('error', new Error('offline'))
    const offlineRes = await offlinePromise
    expect(offlineRes.signalingReachable).toBe(false)
    expect(offlineRes.found).toBe(false)
    expect(offlineRes.beaconOnly).toBe(false)

    // 2. Reachable online, no room found
    autoConnectMqtt = true
    const emptyRes = await discoverRoomWitness({ inviteCode: 'EMPTY12', timeoutMs: 40 })
    expect(emptyRes.signalingReachable).toBe(true)
    expect(emptyRes.found).toBe(false)
    expect(emptyRes.hasLiveHost).toBe(false)
    expect(emptyRes.beaconOnly).toBe(false)
    expect(emptyRes.hostKeyMatchesPin).toBeNull()

    // 3. Beacon-only with mismatched QR pin MUST NOT poison local epoch store
    const pinPromise = discoverRoomWitness({
      inviteCode: 'PINRM12',
      timeoutMs: 80,
      expectedHostKeyFingerprint: 'aaaaaaaaaaaaaaaa'
    })
    await vi.waitFor(() => expect(createdMqttClients.length).toBe(3))
    const pinMqtt = createdMqttClients[2]!
    const pinBeaconTopic = pinMqtt.subscribed.find((t) => t.endsWith('/epoch-beacon'))!
    await pinMqtt.emitMessage(pinBeaconTopic, {
      type: 'epoch_beacon',
      inviteCode: 'PINRM12',
      hostEpoch: 2,
      hostSessionId: 'evil-s',
      hostDeviceId: 'evil-d',
      hostUserId: 'mallory',
      authoritativeEventId: 'uuid-evil',
      eventName: 'Spoofed Room',
      hostKeyFingerprint: 'bbbbbbbbbbbbbbbb',
      publishedAt: Date.now(),
      sender: 'evil-sender'
    })
    const pinRes = await pinPromise
    expect(pinRes.signalingReachable).toBe(true)
    expect(pinRes.hostKeyMatchesPin).toBe(false)
    expect(getEpochWitnessRecord('PINRM12')).toBeNull()

    // 4. migrateEpochWitnessCode moves legacy record and deletes old key
    saveEpochWitnessRecord({
      inviteCode: 'OLDABC',
      authoritativeEventId: 'uuid-old',
      eventName: 'Legacy Event',
      hostUserId: 'alice',
      hostKeyFingerprint: '1234567890abcdef',
      highestSeenEpoch: 4
    })
    const migrated = migrateEpochWitnessCode('OLDABC', 'OLDABC2')
    expect(migrated?.inviteCode).toBe('OLDABC2')
    expect(migrated?.highestSeenEpoch).toBe(4)
    expect(migrated?.hostKeyFingerprint).toBe('1234567890abcdef')
    expect(getEpochWitnessRecord('OLDABC')).toBeNull()
    expect(getEpochWitnessRecord('OLDABC2')?.authoritativeEventId).toBe('uuid-old')
  })

  it('allows two ECDSA-signed services to complete Standby takeoverHost() even after SignalingChannel.send() injects timestamp', async () => {
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = false
    const keyA = await generateEcdsaKeyPair()
    const pubA = await exportEcdsaPublicKey(keyA.publicKey)
    const keyB = await generateEcdsaKeyPair()
    const pubB = await exportEcdsaPublicKey(keyB.publicKey)

    const getIdentityMock = vi
      .fn()
      .mockResolvedValueOnce({
        deviceId: 'dev-a',
        keyPair: null,
        publicKeyHex: '',
        signingKeyPair: keyA,
        signingPubKey: pubA,
        createdAt: Date.now()
      })
      .mockResolvedValueOnce({
        deviceId: 'dev-b',
        keyPair: null,
        publicKeyHex: '',
        signingKeyPair: keyB,
        signingPubKey: pubB,
        createdAt: Date.now()
      })
    configureSyncHostAdapters({
      trust: { getOrCreateDeviceIdentity: getIdentityMock }
    })

    // Enable broker forwarding across all MQTT clients created in this test.
    relayMqttBus = true

    const hostAPromoted = vi.fn()
    const hostADemoted = vi.fn()
    const hostBStandby = vi.fn()
    const hostBPromoted = vi.fn()

    const svcA = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onHostPromoted: hostAPromoted,
      onHostDemoted: hostADemoted
    })
    await svcA.host(
      'TAKEOVER7',
      { id: 'uuid-tk', name: 'Takeover Event', inviteCode: 'TAKEOVER7', hostId: 'alice' },
      'Alice',
      'alice'
    )
    await vi.waitFor(() => expect(hostAPromoted).toHaveBeenCalled(), { timeout: 2000 })

    const svcB = createWebRtcService({
      onStatusChange: vi.fn(),
      onRecordsReceived: vi.fn().mockResolvedValue([]),
      onAckReceived: vi.fn(),
      onRequestSync: vi.fn(),
      onHostStandby: hostBStandby,
      onHostPromoted: hostBPromoted
    })
    await svcB.host(
      'TAKEOVER7',
      { id: 'uuid-tk', name: 'Takeover Event', inviteCode: 'TAKEOVER7', hostId: 'alice' },
      'Alice',
      'alice'
    )
    const mqttB = createdMqttClients[createdMqttClients.length - 1]!

    await vi.waitFor(() => expect(hostBStandby).toHaveBeenCalled(), { timeout: 2000 })
    expect(svcB.isStandbyHost()).toBe(true)

    await svcB.takeoverHost()
    await vi.waitFor(() => {
      expect(hostADemoted).toHaveBeenCalled()
      expect(svcA.isStandbyHost()).toBe(true)
      expect(svcB.isHostMode()).toBe(true)
    }, { timeout: 2000 })

    // Verify the relayed host_takeover carried ECDSA signature fields AND injected timestamp
    const takeoverFrame = mqttB.published.find((f) => f.parsed?.type === 'host_takeover')?.parsed
    expect(takeoverFrame?.hostSignature).toBeTruthy()
    expect(takeoverFrame?.hostSigningPubKey).toBe(pubB)
    expect(typeof takeoverFrame?.timestamp).toBe('number')

    svcA.disconnect()
    svcB.disconnect()
  })

  it('preserves caller-supplied publishedAt in publishEpochBeacon so ECDSA signature verifies across receiver clock', async () => {
    ;(globalThis as any).__TEST_ALLOW_UNSIGNED_SIGNALING__ = false
    const keyPair = await generateEcdsaKeyPair()
    const pub = await exportEcdsaPublicKey(keyPair.publicKey)
    const fp = computeHostKeyFingerprint(pub)
    const explicitPublishedAt = Date.now() - 5000

    const sender = new SignalingChannel('BEACN7A', 'sender-host')
    const receiver = new SignalingChannel('BEACN7A', 'receiver-client')
    const onEpochBeacon = vi.fn()

    await sender.initTopic()
    await receiver.initTopic()
    sender.connect({ onConnect: vi.fn(), onMessage: vi.fn() })
    receiver.connect({ onConnect: vi.fn(), onMessage: vi.fn(), onEpochBeacon })

    const senderMqtt = createdMqttClients[createdMqttClients.length - 2]!
    const receiverMqtt = createdMqttClients[createdMqttClients.length - 1]!
    const beaconTopic = senderMqtt.subscribed.find((t) => t.endsWith('/epoch-beacon'))!

    const baseBeacon: Record<string, unknown> = {
      type: 'epoch_beacon',
      inviteCode: 'BEACN7A',
      hostEpoch: 1,
      hostSessionId: 'host-s1',
      hostDeviceId: 'dev-host-1',
      hostUserId: 'alice',
      authoritativeEventId: 'uuid-beacon',
      eventName: 'Beacon Event',
      publishedAt: explicitPublishedAt
    }
    const hostSignature = await signHostAuthorityPayload(keyPair.privateKey, baseBeacon)

    await sender.publishEpochBeacon({
      inviteCode: 'BEACN7A',
      hostEpoch: 1,
      hostSessionId: 'host-s1',
      hostDeviceId: 'dev-host-1',
      hostUserId: 'alice',
      authoritativeEventId: 'uuid-beacon',
      eventName: 'Beacon Event',
      publishedAt: explicitPublishedAt,
      hostSigningPubKey: pub,
      hostKeyFingerprint: fp,
      hostSignature
    })

    const publishedFrame = senderMqtt.published.find((f) => f.topic === beaconTopic)
    expect(publishedFrame).toBeDefined()
    expect(publishedFrame!.parsed.publishedAt).toBe(explicitPublishedAt)

    await receiverMqtt.emitMessage(beaconTopic, publishedFrame!.payload)
    expect(onEpochBeacon).toHaveBeenCalledTimes(1)
    expect(onEpochBeacon.mock.calls[0]![0].publishedAt).toBe(explicitPublishedAt)
    expect(onEpochBeacon.mock.calls[0]![0]._hostSignatureVerified).toBe(true)

    sender.close()
    receiver.close()
  })
})
