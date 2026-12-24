import { DOC_GROUP_LABELS_ZH, DOC_PAGE_OVERLAYS_ZH } from './apiDocsDataZh'
import type { PrometheusLocale } from '../utils/locale'

export interface ApiParam {
  name: string
  type: string
  required?: boolean
  defaultValue?: string
  description: string
}

export interface ApiSection {
  id: string
  heading: string
  kind?: 'function' | 'class' | 'interface' | 'type' | 'constant' | 'guide'
  signature?: string
  summary: string
  params?: ApiParam[]
  returns?: string
  notes?: string[]
  code?: string
  table?: {
    headers: string[]
    rows: string[][]
  }
}

export interface DocPage {
  id: string
  groupId: string
  title: string
  module?: string
  lead: string
  isAiHome?: boolean
  sections: ApiSection[]
}

export interface DocGroup {
  id: string
  label: string
  items: { id: string; title: string }[]
}

export const DOC_GROUPS: DocGroup[] = [
  {
    id: 'start',
    label: 'Getting Started',
    items: [
      { id: 'ai-guide', title: 'Overview & AI Guide' },
      { id: 'quickstart', title: 'Quickstart' },
      { id: 'entrypoints', title: 'Package Entrypoints' },
      { id: 'architecture', title: 'Architecture & Boundaries' }
    ]
  },
  {
    id: 'sync',
    label: 'Sync & Config',
    items: [
      { id: 'namespace', title: 'Namespace Configuration' },
      { id: 'adapters', title: 'Host Adapters (8 Ports)' },
      { id: 'runtime', title: 'Room Runtime' },
      { id: 'protocol', title: 'Wire Protocol Types' }
    ]
  },
  {
    id: 'webrtc',
    label: 'WebRTC & Signaling',
    items: [
      { id: 'webrtc-service', title: 'WebRTC Service' },
      { id: 'signaling', title: 'Signaling & Discovery' },
      { id: 'election', title: 'Host Election & Epochs' },
      { id: 'connectivity', title: 'ICE, TURN & Self-Healing' }
    ]
  },
  {
    id: 'crdt',
    label: 'CRDT & Persistence',
    items: [
      { id: 'crdt-registry', title: 'Event CRDT Registry' },
      { id: 'persistence', title: 'Persistence Controller' },
      { id: 'crdt-hub', title: 'WebRTC CRDT Hub' },
      { id: 'chunker-hlc', title: 'Chunking & HLC Guard' }
    ]
  },
  {
    id: 'core',
    label: 'Clock, Transport & Utils',
    items: [
      { id: 'clock', title: 'Calibrated Clock' },
      { id: 'transport', title: 'DataChannel Sender' },
      { id: 'utils', title: 'Crypto & Diagnostics' }
    ]
  },
  {
    id: 'backend',
    label: 'Backend Contract',
    items: [{ id: 'backend-contract', title: 'Optional Host Endpoints' }]
  }
]

export const DOC_PAGES: DocPage[] = [
  {
    id: 'ai-guide',
    groupId: 'start',
    title: 'Overview & AI Guide',
    module: 'prometheus-sync@0.3.1',
    lead: 'Copy or download this pure-English Markdown spec and paste it directly into any AI coding assistant to generate accurate prometheus-sync integrations without hallucinated APIs.',
    isAiHome: true,
    sections: []
  },
  {
    id: 'quickstart',
    groupId: 'start',
    title: 'Quickstart',
    module: 'prometheus-sync',
    lead: 'Install the kernel alongside its two runtime dependencies, isolate a namespace, inject only the host ports you override, and attach a TinyBase CRDT room.',
    sections: [
      {
        id: 'install',
        heading: 'Install runtime packages',
        kind: 'guide',
        summary: 'prometheus-sync only depends on mqtt and tinybase at runtime. It has zero Vue, React, Pinia, or Redux dependencies.',
        code: 'npm install prometheus-sync mqtt tinybase'
      },
      {
        id: 'minimal-boot',
        heading: 'Minimal startup sequence',
        kind: 'guide',
        summary: 'Run namespace isolation and adapter configuration once at startup before calling getOrCreateEventCrdt or useSyncRoomRuntime.',
        code: `import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt
} from 'prometheus-sync'

configureSyncNamespace('acme-field-sync')

configureSyncHostAdapters({
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => false,
    registerBeforeLogoutHook: () => () => {}
  }
})

const crdt = getOrCreateEventCrdt('room-101', {
  inviteCode: 'ABC123',
  enableIndexedDb: true,
  enableHttp: false
})

await crdt.hydrateFromH2()
crdt.store.addTableListener('records', () => {
  // Project TinyBase table changes into your own UI state
})`
      },
      {
        id: 'checklist',
        heading: 'Production checklist',
        kind: 'guide',
        summary: 'Verify these four constraints before shipping to real devices.',
        notes: [
          'Call configureSyncNamespace(...) so public MQTT topics and browser storage keys never collide with the legacy scoutingpro27 default.',
          'Return true from platform.isMobileDevice() on phones and tablets so background suspension never drops the active Host.',
          'Render the 6-digit fingerprint from onSasVerificationRequired and wire confirmSas(peerId) / rejectSas(peerId).',
          'List application-specific message types in webrtc.blockedSignalingTypes so large payloads never leak onto public MQTT brokers.'
        ]
      }
    ]
  },
  {
    id: 'entrypoints',
    groupId: 'start',
    title: 'Package Entrypoints',
    module: 'package.json exports',
    lead: 'Import everything from the root barrel or pull granular subpaths with full ESM .js bundles and TypeScript .d.ts declarations.',
    sections: [
      {
        id: 'subpath-exports',
        heading: 'Available subpath exports',
        kind: 'guide',
        summary: 'All subpaths are declared with sideEffects: false for clean tree-shaking.',
        table: {
          headers: ['Import Path', 'Source', 'Primary Exports'],
          rows: [
            ['prometheus-sync', 'src/index.ts', 'Unified barrel re-export of all modules and types'],
            ['prometheus-sync/sync', 'src/sync/index.ts', 'configureSyncNamespace, configureSyncHostAdapters, useSyncRoomRuntime, protocol types'],
            ['prometheus-sync/webrtc', 'src/webrtc/index.ts', 'createWebRtcService, SignalingChannel, compareHostAuthority, epochStore, ICE/TURN, VirtualDataChannel'],
            ['prometheus-sync/crdt', 'src/crdt/index.ts', 'getOrCreateEventCrdt, createCrdtPersistenceController, createWebRtcCrdtSynchronizerHub, chunker, hlcGuard'],
            ['prometheus-sync/clock', 'src/clock/index.ts', 'CalibratedMonotonicClock, createClockSyncDriver, computeRobustWitnessMedian'],
            ['prometheus-sync/transport', 'src/transport/index.ts', 'DataChannelSender, BackpressureTimeoutError, SenderAbortedError'],
            ['prometheus-sync/utils', 'src/utils/index.ts', 'NonceLruCache, crypto/HMAC/ECDH/ECDSA primitives, safeJsonParse, logger']
          ]
        }
      }
    ]
  },
  {
    id: 'architecture',
    groupId: 'start',
    title: 'Architecture & Boundaries',
    module: 'Host-Star Topology',
    lead: 'Four strictly unidirectional layers separate signaling, encrypted transport, CRDT state convergence, and host application logic.',
    sections: [
      {
        id: 'layers',
        heading: 'Four-layer stack',
        kind: 'guide',
        summary: 'Lower layers never import UI frameworks, domain schemas, or backend endpoints.',
        table: {
          headers: ['Layer', 'Directory', 'Responsibility'],
          rows: [
            ['L4 · Runtime & Ports', 'src/sync/', 'Namespace isolation, SyncHostAdapters injection, room lifecycle coordinator'],
            ['L3 · State & Clock', 'src/crdt/, src/clock/', 'TinyBase MergeableStore, IndexedDB + HTTP snapshots, monotonic clock, HLC guard'],
            ['L2 · Transport & Security', 'src/webrtc/, src/transport/', 'Peer manager, ECDH+SAS quarantine gate, dual-lane backpressure, AES-GCM virtual tunnel'],
            ['L1 · Signaling & Arbitration', 'src/webrtc/signaling.ts, hostElection.ts, epochStore.ts', 'MQTT failover + LAN WS dual-send, HMAC envelopes, Epoch fencing']
          ]
        }
      },
      {
        id: 'tradeoffs',
        heading: 'Why Host-Star instead of full mesh',
        kind: 'guide',
        summary: 'On unstable venue or field Wi-Fi, maintaining one desktop Host star drastically cuts mobile battery drain and NAT failure rates.',
        notes: [
          'Every mobile peer keeps a single DataChannel open to the Host rather than N-1 mesh links.',
          'TinyBase CustomSynchronizer fans deltas out (Client A -> Host -> Client B) with loop prevention.',
          'If UDP is blocked without TURN, peers fall back silently to VirtualDataChannel over signaling and cut back to native SCTP once UDP recovers.'
        ]
      }
    ]
  },
  {
    id: 'namespace',
    groupId: 'sync',
    title: 'Namespace Configuration',
    module: 'prometheus-sync/sync',
    lead: 'Isolate MQTT topic prefixes, cryptographic salts, DataChannel labels, and browser storage keys across applications sharing a broker or origin.',
    sections: [
      {
        id: 'configureSyncNamespace',
        heading: 'configureSyncNamespace',
        kind: 'function',
        signature: 'function configureSyncNamespace(input: string | PartialSyncNamespaceConfig): SyncNamespaceConfig',
        summary: 'Sets the active global namespace configuration. Passing a string automatically derives every topic, salt, label, and storage prefix.',
        params: [
          {
            name: 'input',
            type: 'string | PartialSyncNamespaceConfig',
            required: true,
            description: 'Namespace identifier (e.g. "acme-sync") or an object overriding specific fields and storageKeys.'
          }
        ],
        returns: 'The normalized active SyncNamespaceConfig object.',
        notes: [
          'DEFAULT_SYNC_NAMESPACE_CONFIG uses "scoutingpro27" for legacy wire compatibility; always override it in new applications.'
        ],
        code: `configureSyncNamespace({
  namespace: 'acme-sync',
  topicPrefix: 'acme-sync/signal',
  dataChannelLabel: 'acme-data'
})`
      },
      {
        id: 'SyncNamespaceConfig',
        heading: 'SyncNamespaceConfig',
        kind: 'interface',
        signature: 'interface SyncNamespaceConfig',
        summary: 'Full configuration contract returned by configureSyncNamespace, createSyncNamespaceConfig, and getSyncNamespaceConfig.',
        params: [
          { name: 'namespace', type: 'string', required: true, description: 'Logical app namespace identifier.' },
          { name: 'clientIdPrefix', type: 'string', required: true, description: 'Prefix for generated MQTT client identifiers.' },
          { name: 'topicPrefix', type: 'string', required: true, description: 'Base MQTT signaling topic path (default "${ns}/signal").' },
          { name: 'topicHashSuffix', type: 'string', required: true, description: 'Domain suffix mixed into PBKDF2-HMAC-SHA256 topic-v2 derivation (deriveSignalingTopicHash).' },
          { name: 'pbkdf2Salt', type: 'string', required: true, description: 'Salt used when deriving signaling HMAC keys via PBKDF2.' },
          { name: 'hkdfSalt', type: 'string', required: true, description: 'Salt used by HKDF key derivation.' },
          { name: 'ecdhFallbackSeedPrefix', type: 'string', required: true, description: 'Seed prefix when falling back from SubtleCrypto.' },
          { name: 'dataChannelLabel', type: 'string', required: true, description: 'Native RTCDataChannel label.' },
          { name: 'virtualDataChannelLabel', type: 'string', required: true, description: 'Encrypted signaling-tunnel channel label.' },
          { name: 'storageKeys', type: 'SyncNamespaceStorageKeys', required: true, description: '9 storage key prefixes for SAS trust, epochs, broker settings, device identity, CRDT IndexedDB, clock anchors, and auth user.' }
        ]
      },
      {
        id: 'namespace-helpers',
        heading: 'Helper functions',
        kind: 'function',
        signature: 'createSyncNamespaceConfig(input?) | getSyncNamespaceConfig() | resetSyncNamespaceConfig()',
        summary: 'Pure builder, active reader, and test reset utility.',
        notes: [
          'createSyncNamespaceConfig builds a normalized config object without mutating global state.',
          'resetSyncNamespaceConfig restores DEFAULT_SYNC_NAMESPACE_CONFIG for isolated unit tests.'
        ]
      }
    ]
  },
  {
    id: 'adapters',
    groupId: 'sync',
    title: 'Host Adapters (8 Ports)',
    module: 'prometheus-sync/sync',
    lead: 'Decouple the kernel from authentication, backend APIs, platform checks, trust storage, and custom DataChannel plugins via Ports & Adapters.',
    sections: [
      {
        id: 'configureSyncHostAdapters',
        heading: 'configureSyncHostAdapters',
        kind: 'function',
        signature: 'function configureSyncHostAdapters(partial: PartialSyncHostAdapters): SyncHostAdapters',
        summary: 'Merges any subset of the 8 host ports into the active adapter registry. Omitted ports fall back to built-in in-memory or TOFU defaults.',
        params: [
          { name: 'identity', type: 'SyncIdentityAdapter', description: 'getIdentity, getAuthToken, getHandshakeTicket, verifyTicket, verifyToken, optional authenticateCredentials.' },
          { name: 'snapshot', type: 'SyncSnapshotAdapter', description: 'Optional fetchSnapshot(roomId) and pushSnapshot(roomId, payload, { keepalive }). Defaults to /api/events/{eventId}/crdt-state.' },
          { name: 'platform', type: 'SyncPlatformAdapter', description: 'isMobileDevice, isStaticCloudHost, optional getNetworkInfo, and registerBeforeLogoutHook(hook) => unsubscribe.' },
          { name: 'trust', type: 'SyncTrustAdapter', description: 'getOrCreateDeviceIdentity, evaluatePeerKeyTrust, savePeerTrustRecord. Default TOFU store lives in memory.' },
          { name: 'notifications', type: 'SyncNotificationsAdapter', description: 'Optional onDirectMessageReceived(msg) hook.' },
          { name: 'records', type: 'SyncRecordsAdapter', description: 'Optional persistSyncedRecords(records) hook for legacy SYNC_DATA batches.' },
          { name: 'webrtc', type: 'SyncWebRtcAdapter', description: 'blockedSignalingTypes blacklist and static customMessageHandlers list.' },
          { name: 'crdt', type: 'SyncCrdtAdapter', description: 'excludedDiffTables array omitted from bidirectional TinyBase diffs (default ["member_identities"]).' }
        ],
        returns: 'The merged active SyncHostAdapters registry.'
      },
      {
        id: 'plugin-handlers',
        heading: 'registerWebRtcMessageHandler',
        kind: 'function',
        signature: 'function registerWebRtcMessageHandler(handler: WebRtcCustomMessageHandler): () => void',
        summary: 'Dynamically mounts a custom DataChannel message plugin without modifying kernel internals. Returns an unsubscribe function.',
        code: `import { registerWebRtcMessageHandler } from 'prometheus-sync/sync'

const unregister = registerWebRtcMessageHandler({
  id: 'whiteboard-deltas',
  canHandle: (type) => type === 'WB_STROKE_DELTA',
  handle: async (ctx, msg, senderId) => {
    if (ctx.isHostMode()) {
      await ctx.sendMessage(msg) // Broadcast when targetId is omitted
    }
    ctx.callbacks.onCustomMessage?.(msg, senderId)
    return true
  }
})`
      },
      {
        id: 'adapter-helpers',
        heading: 'Registry management utilities',
        kind: 'function',
        signature: 'getSyncHostAdapters() | createDefaultSyncHostAdapters() | resetSyncHostAdapters() | unregisterWebRtcMessageHandler(id)',
        summary: 'Read, clone defaults, reset adapters between tests, or clear plugin handler states with clearWebRtcMessageHandlerStates().'
      }
    ]
  },
  {
    id: 'runtime',
    groupId: 'sync',
    title: 'Room Runtime',
    module: 'prometheus-sync/sync',
    lead: 'High-level controller coordinating WebRTC peer lifecycle, host/client role transitions, SAS gating, CRDT hub attachment, and transient recovery.',
    sections: [
      {
        id: 'useSyncRoomRuntime',
        heading: 'useSyncRoomRuntime',
        kind: 'function',
        signature: 'function useSyncRoomRuntime<TMeta, TRecord, TMessage>(options: SyncRoomRuntimeOptions): SyncRoomRuntime',
        summary: 'Instantiates a framework-agnostic room controller that owns setup, cleanup, room ID migration, and CRDT transport activation.',
        params: [
          { name: 'getRoomId', type: '() => string', required: true, description: 'Returns the active room identifier.' },
          { name: 'getRoomMetadata', type: '() => TMeta | null', required: true, description: 'Returns current room metadata including inviteCode and optional customTurnConfig.' },
          { name: 'getIdentity', type: '() => { userId?; username?; token? }', required: true, description: 'Provides the active user identity.' },
          { name: 'canActAsHost', type: '() => boolean', required: true, description: 'Host eligibility gate (must exclude mobile devices).' },
          { name: 'sanitizeIncomingCrdtMessage', type: '(params) => msg | null', description: 'Optional pre-merge filter; returning null drops the entire CRDT frame.' },
          { name: 'onCrdtFutureClockSkew', type: '(params) => void', description: 'Fired when an inbound HLC physical timestamp exceeds MAX_CLOCK_SKEW_MS.' },
          { name: 'onCrdtPeerSyncSettled', type: '(params) => void', description: 'Fired once initial or incremental CRDT convergence settles for a peer.' },
          { name: 'events', type: 'SyncRoomRuntimeEvents<TMeta>', description: 'Lifecycle callbacks including onStatusChange, onHostPromoted, onSasVerificationRequired, onIceStalled, and onWitnessDiscovered.' }
        ],
        returns: 'SyncRoomRuntime exposing setupRoom, cleanupRoom, handleBeforeUnload, attachCrdtHandle, detachCrdtHandle, migrateCrdtRoomId, handleStatusTransition, handleConflictResolved, triggerClientSyncPipeline, promoteWitnessMetadataIfNeeded, getCrdtHub, and getRtcService.'
      }
    ]
  },
  {
    id: 'protocol',
    groupId: 'sync',
    title: 'Wire Protocol Types',
    module: 'prometheus-sync/sync',
    lead: 'Typed unions for connection states, transport tiers, signaling envelopes, epoch beacons, and DataChannel frames.',
    sections: [
      {
        id: 'ConnectionStatus',
        heading: 'ConnectionStatus & TransportType',
        kind: 'type',
        signature: `type ConnectionStatus = 'offline' | 'connecting' | 'waiting' | 'connected' | 'unstable' | 'degraded' | 'long_offline'
type TransportType = 'ipv6_p2p' | 'lan_p2p' | 'nat_p2p' | 'relay' | 'unknown'`,
        summary: 'Describes session health and active ICE candidate pair path classification.'
      },
      {
        id: 'ALLOWED_SIGNAL_TYPES',
        heading: 'ALLOWED_SIGNAL_TYPES',
        kind: 'constant',
        signature: 'const ALLOWED_SIGNAL_TYPES: readonly string[]',
        summary: 'Whitelist protecting signaling brokers from arbitrary application traffic.',
        notes: [
          'Permits: offer, answer, candidate, host_hello, client_hello, host_probe, host_heartbeat, host_takeover, HOST_LEAVING, key_exchange, sas_challenge, sas_verified, sas_rejected, sas_retry, host_discovery, epoch_witness, epoch_superseded (plus epoch_beacon).'
        ]
      },
      {
        id: 'SyncWireMessage',
        heading: 'SyncWireMessage families',
        kind: 'type',
        signature: 'type SyncWireMessage<TCustom, TMeta, TRecord>',
        summary: 'Discriminated union sent over RTCDataChannel (or AES-GCM VirtualDataChannel).',
        table: {
          headers: ['Family', 'Frame Types'],
          rows: [
            ['CRDT & Control', 'CRDT_SYNC_MSG, CRDT_SYNC_CHUNK, CLOCK_SYNC_REQ, CLOCK_SYNC_RES, FORCE_CLOCK_RESYNC, PING, PONG'],
            ['Session & Identity', 'EVENT_METADATA, IDENTITY_MIGRATION, ACK_MIGRATION, SESSION_CONFLICT, TAKEOVER_REQUEST, TAKEOVER_PROMPT, TAKEOVER_DECISION, SESSION_KICKED, TAKEOVER_SUCCESS, MERGE_ACCOUNT_REQUEST, MERGE_ACCOUNT_RESPONSE'],
            ['Direct & Batch', 'DIRECT_MESSAGE, REQUEST_SYNC, SYNC_DATA, ACK_SYNC'],
            ['Host Extensions', 'Custom shapes extending { type: string; authCode?: string }']
          ]
        }
      }
    ]
  },
  {
    id: 'webrtc-service',
    groupId: 'webrtc',
    title: 'WebRTC Service',
    module: 'prometheus-sync/webrtc',
    lead: 'Standalone WebRTC session engine managing host/join signaling, SAS quarantine, transport stats, account merges, and clock calibration.',
    sections: [
      {
        id: 'createWebRtcService',
        heading: 'createWebRtcService',
        kind: 'function',
        signature: 'function createWebRtcService<TMeta, TRecord, TMessage>(callbacks: WebRtcCallbacks<TMeta, TRecord>): WebRtcService',
        summary: 'Creates one isolated room session instance with its own custom TURN config, peer map, SAS state, and calibrated clock driver.',
        params: [
          { name: 'host / join / disconnect', type: 'lifecycle', description: 'Connect as authoritative Host or Client, switch preferred broker, or tear down cleanly.' },
          { name: 'confirmSas / rejectSas / retrySas', type: 'security', description: 'Approve, drop, or restart 6-digit SAS verification for a peerId. Quarantined messages flush immediately on confirmSas.' },
          { name: 'sendMessage / sendDirectMessage', type: 'messaging', description: 'Transmit typed frames to one targetId or broadcast to all verified peers.' },
          { name: 'takeoverHost / isStandbyHost', type: 'election', description: 'Inspect standby state or explicitly trigger epoch-incrementing takeover.' },
          { name: 'getCalibratedClock / requestClockSync', type: 'clock', description: 'Read the active CalibratedMonotonicClock or force a 3-sample RTT calibration run.' }
        ],
        returns: 'WebRtcService session handle.'
      }
    ]
  },
  {
    id: 'signaling',
    groupId: 'webrtc',
    title: 'Signaling & Discovery',
    module: 'prometheus-sync/webrtc',
    lead: 'Dual-stack MQTT WSS failover paired with same-origin LAN WebSocket broadcasting, HMAC-SHA256 signing, and active room witness discovery.',
    sections: [
      {
        id: 'BUILTIN_BROKERS',
        heading: 'BUILTIN_BROKERS & resolveBrokerUrl',
        kind: 'constant',
        signature: 'const BUILTIN_BROKERS: SignalingEndpoint[]',
        summary: 'Ordered public WSS MQTT failover pool.',
        table: {
          headers: ['ID', 'URL', 'Region'],
          rows: [
            ['emqx', 'wss://broker.emqx.io:8084/mqtt', 'cn'],
            ['hivemq', 'wss://broker.hivemq.com:8884/mqtt', 'global'],
            ['mosquitto', 'wss://test.mosquitto.org:8081/mqtt', 'global']
          ]
        },
        notes: [
          'resolveBrokerUrl("lan") automatically resolves ws(s)://{window.location.host}/ws/signal.',
          'Custom broker URLs stored under storageKeys.customBroker override the default when no targetOrId is supplied.'
        ]
      },
      {
        id: 'SignalingChannel',
        heading: 'SignalingChannel & discoverRoomWitness',
        kind: 'class',
        signature: 'class SignalingChannel | function discoverRoomWitness(params: RoomDiscoveryParams): Promise<RoomDiscoveryResult>',
        summary: 'Handles PBKDF2-HMAC topic-v2 hashing, fail-closed HMAC envelopes, mandatory nonce/timestamp NonceLruCache replay rejection, retained epoch_beacon validation, strict ECDSA host authority verification (both hostSigningPubKey and hostSignature required whenever any authority field is present), and pinned pre-join witness discovery.',
        notes: [
          'RoomDiscoveryParams accepts optional expectedHostKeyFingerprint (16-hex-char Host ECDSA SPKI SHA-256 pin from QR `&hp=`).',
          'RoomDiscoveryResult exposes signalingReachable, beaconOnly, hostSignatureVerified, hostKeyFingerprint, and hostKeyMatchesPin (true | false | null); unverified epoch_witness relays never satisfy hostKeyMatchesPin.'
        ]
      }
    ]
  },
  {
    id: 'election',
    groupId: 'webrtc',
    title: 'Host Election & Epochs',
    module: 'prometheus-sync/webrtc',
    lead: 'Total-order authority comparison and persistent Epoch records prevent split-brain rooms and stale host resurrection.',
    sections: [
      {
        id: 'compareHostAuthority',
        heading: 'compareHostAuthority',
        kind: 'function',
        signature: 'function compareHostAuthority(a, b): number',
        summary: 'Deterministic comparator choosing a single winning Host across concurrent candidates.',
        notes: [
          '1. Higher hostEpoch wins.',
          '2. On equal epoch, lexicographically smaller hostSessionId wins.',
          '3. On equal session ID, lexicographically smaller deviceId wins.'
        ]
      },
      {
        id: 'epochStore',
        heading: 'createHostElectionController & epochStore',
        kind: 'function',
        signature: 'createHostElectionController(deps) | MAX_VALID_HOST_EPOCH | MAX_UNVERIFIED_EPOCH_JUMP | getEpochWitnessRecord | getHighestSeenEpoch | saveEpochWitnessRecord | migrateEpochWitnessCode',
        summary: 'Coordinates startup probe windows, ECDSA-signed host_hello/host_heartbeat/host_takeover/epoch_superseded/epoch_beacon control frames, standby demotion, Sybil-deduplicated witness clocks, anti-hijack hostUserId/eventId guards, bounded epoch fencing (host & client), and graceful HOST_LEAVING transitions.',
        notes: [
          'Utility guards: extractRoomExtraMetadata, isPlaceholderEventId, isPlaceholderHostUserId, migrateEpochWitnessCode (upgrades persisted witness keys cleanly).'
        ]
      }
    ]
  },
  {
    id: 'connectivity',
    groupId: 'webrtc',
    title: 'ICE, TURN & Self-Healing',
    module: 'prometheus-sync/webrtc',
    lead: 'IPv6-first candidate priority tuning, symmetric NAT port synthesis, custom TURN overrides, virtual tunnel fallback, and gentle browser resume recovery.',
    sections: [
      {
        id: 'ice-config',
        heading: 'ICE configuration & TURN helpers',
        kind: 'function',
        signature: 'buildIceConfiguration(...) | setCustomTurnConfig(cfg) | getEffectiveTurnServers(override?)',
        summary: 'Builds RTCIceServer lists while supporting per-room custom TURN credentials and progressive relay fallback.',
        notes: [
          'TURN_FALLBACK_ATTEMPT = 3 gates when relay candidates enter negotiation.',
          'shouldAllowTurnForAttempt(attempt) and shouldForceRelayForAttempt(attempt) keep direct P2P primary on initial attempts.',
          'IPv6 helpers: probePublicConnectivity, warmUpDoHStunIpv6, waitForDoHStunIpv6Bounded, probeLocalInterfaceIpv6, getCachedPhysicalAddresses.'
        ]
      },
      {
        id: 'VirtualDataChannel',
        heading: 'VirtualDataChannel & setupSelfHealing',
        kind: 'class',
        signature: 'class VirtualDataChannel | function setupSelfHealing(options: SelfHealingOptions): { dispose: () => void }',
        summary: 'VirtualDataChannel encrypts traffic with AES-256-GCM over signaling when UDP fails, enforcing direction tags (c2h/h2c), sliding-window sequence numbers, and IV replay protection while draining back seamlessly once native SCTP opens. setupSelfHealing hooks online and visibilitychange with debounce throttling and disposed guards.'
      }
    ]
  },
  {
    id: 'crdt-registry',
    groupId: 'crdt',
    title: 'Event CRDT Registry',
    module: 'prometheus-sync/crdt',
    lead: 'Per-room registry owning one TinyBase MergeableStore, its calibrated clock, and its persistence controller.',
    sections: [
      {
        id: 'getOrCreateEventCrdt',
        heading: 'getOrCreateEventCrdt',
        kind: 'function',
        signature: 'function getOrCreateEventCrdt(eventId: string, opts?: CreateEventCrdtOptions): EventCrdtHandle',
        summary: 'Lazily creates or reuses a cached EventCrdtHandle and attaches logout/beforeunload flush hooks while at least one handle is alive.',
        params: [
          { name: 'inviteCode', type: 'string', description: 'Room invite code associated with epoch witness lookups.' },
          { name: 'deviceId', type: 'string', description: 'Optional explicit TinyBase device identifier.' },
          { name: 'debounceMs', type: 'number', defaultValue: '1500', description: 'Debounce delay before flushing dirty snapshots.' },
          { name: 'maxWaitMs', type: 'number', defaultValue: '5000', description: 'Maximum coalesce wait window under continuous edits.' },
          { name: 'enableHttp', type: 'boolean', description: 'Toggle remote snapshot sync through SyncHostAdapters.snapshot.' },
          { name: 'enableIndexedDb', type: 'boolean', description: 'Toggle local IndexedDB cold-start persistence.' },
          { name: 'transport', type: 'CrdtHttpTransport', description: 'Optional custom HTTP transport override.' }
        ],
        returns: 'EventCrdtHandle exposing eventId, deviceId, store, clock, persistence, flushNow, hydrateFromH2, setInviteCode, and destroy.'
      },
      {
        id: 'registry-helpers',
        heading: 'Lifecycle & migration utilities',
        kind: 'function',
        signature: 'getExistingEventCrdt | migrateEventCrdtId | setCrdtTransportActive | isCrdtTransportActive | flushAllCrdtToH2 | disposeEventCrdt',
        summary: 'Promotes placeholder room IDs (e.g. EVT-XXXXXX) to canonical UUIDs while migrating clock anchors and IndexedDB state.'
      }
    ]
  },
  {
    id: 'persistence',
    groupId: 'crdt',
    title: 'Persistence Controller',
    module: 'prometheus-sync/crdt',
    lead: 'Coordinates instant IndexedDB cold hydration with debounced optimistic-concurrency HTTP snapshot uploads.',
    sections: [
      {
        id: 'createCrdtPersistenceController',
        heading: 'createCrdtPersistenceController',
        kind: 'function',
        signature: 'function createCrdtPersistenceController(opts: CrdtPersistenceOptions): CrdtPersistenceController',
        summary: 'Tracks dirtyRows, coalesces bursts within DEFAULT_CRDT_DEBOUNCE_MS (1500ms) / DEFAULT_CRDT_MAX_WAIT_MS (5000ms), and surfaces HTTP 409 stale_epoch / stale_revision conflicts.',
        notes: [
          'defaultCrdtHttpTransport delegates to SyncHostAdapters.snapshot when configured, otherwise calls fetch on /api/events/{eventId}/crdt-state.'
        ]
      }
    ]
  },
  {
    id: 'crdt-hub',
    groupId: 'crdt',
    title: 'WebRTC CRDT Hub',
    module: 'prometheus-sync/crdt',
    lead: 'Manages one TinyBase CustomSynchronizer per connected peer for loop-free Host-Star incremental fan-out.',
    sections: [
      {
        id: 'createWebRtcCrdtSynchronizerHub',
        heading: 'createWebRtcCrdtSynchronizerHub',
        kind: 'function',
        signature: 'function createWebRtcCrdtSynchronizerHub(opts: WebRtcCrdtHubOptions): WebRtcCrdtSynchronizerHub',
        summary: 'Binds TinyBase mergeable sync frames to WebRTC peer channels with inbound sanitization hooks and automatic HLC skew scanning before applying remote writes.',
        notes: [
          'Use createStandaloneCrdtStore(...) when instantiating a MergeableStore outside the room registry with a custom time source.'
        ]
      }
    ]
  },
  {
    id: 'chunker-hlc',
    groupId: 'crdt',
    title: 'Chunking & HLC Guard',
    module: 'prometheus-sync/crdt',
    lead: 'Keep individual SCTP frames under 16 KiB without tearing UTF-8 surrogate pairs, and quarantine poisoned future timestamps before they lock LWW registers.',
    sections: [
      {
        id: 'crdtChunker',
        heading: 'UTF-8 safe chunking',
        kind: 'function',
        signature: 'function encodeCrdtSyncFrames(...) | function createCrdtChunkReassembler(ttlMs = 30_000)',
        summary: 'Splits large CRDT payloads into chunks sized safely below CRDT_MAX_FRAME_BYTES and reassembles out-of-order deliveries with peerScope isolation, strict integer/byte bounds, and TTL garbage collection.',
        table: {
          headers: ['Constant', 'Value', 'Purpose'],
          rows: [
            ['CRDT_MAX_FRAME_BYTES', '16384 (16 KiB)', 'Hard wire ceiling per SCTP frame'],
            ['CRDT_CHUNK_DATA_CHARS', '12288 (12 KiB)', 'Target slice length clamped for multi-byte UTF-8'],
            ['default TTL', '30000 ms', 'Expires incomplete chunk assemblies']
          ]
        }
      },
      {
        id: 'hlcGuard',
        heading: 'Inbound HLC skew scanner',
        kind: 'function',
        signature: 'scanStampNode | scanMergeableContent | scanSyncMessageBody | extractMaxHlcPtFromSnapshot',
        summary: 'Walks TinyBase stamp trees prior to merging remote sync frames and flags physical timestamps exceeding MAX_CLOCK_SKEW_MS (300000 ms).'
      }
    ]
  },
  {
    id: 'clock',
    groupId: 'core',
    title: 'Calibrated Clock',
    module: 'prometheus-sync/clock',
    lead: 'Monotonic performance.now() time anchored by Host RTT and resilient witness medians so skewed device clocks cannot poison CRDT history.',
    sections: [
      {
        id: 'CalibratedMonotonicClock',
        heading: 'CalibratedMonotonicClock',
        kind: 'class',
        signature: 'class CalibratedMonotonicClock',
        summary: 'Maintains a monotonic physical time offset persisted under storageKeys.clockAnchorPrefix. Rejects uncorroborated wall-clock jumps outside [0, 12h].',
        table: {
          headers: ['Constant', 'Value', 'Meaning'],
          rows: [
            ['MAX_CLOCK_SKEW_MS', '300_000 ms (5 min)', 'Inbound TinyBase HLC skew guard ceiling'],
            ['WITNESS_CLUSTER_WINDOW_MS', '300_000 ms (5 min)', 'Diameter used to cluster peer witness timestamps'],
            ['MAX_OFFLINE_WALL_COMPENSATION_MS', '43_200_000 ms (12 h)', 'Max bounded offline sleep compensation'],
            ['MAX_SINGLE_WITNESS_JUMP_MS', '2_592_000_000 ms (30 d)', 'Guards against a lone +10y outlier witness']
          ]
        }
      },
      {
        id: 'clock-helpers',
        heading: 'Registry, witness median & RTT driver',
        kind: 'function',
        signature: 'getCalibratedClockForEvent(eventId, env?) | computeRobustWitnessMedian(pts, refNow) | createClockSyncDriver(opts)',
        summary: 'createClockSyncDriver runs 3-sample CLOCK_SYNC_REQ / CLOCK_SYNC_RES probes and anchors to the lowest-RTT sample. Companion helpers: releaseCalibratedClock, clearAllCalibratedClocks, migrateClockAnchor.'
      }
    ]
  },
  {
    id: 'transport',
    groupId: 'core',
    title: 'DataChannel Sender',
    module: 'prometheus-sync/transport',
    lead: 'Dual-lane priority FIFO queue with bufferedAmount watermark backpressure and fail-fast abort handling.',
    sections: [
      {
        id: 'DataChannelSender',
        heading: 'DataChannelSender',
        kind: 'class',
        signature: 'class DataChannelSender(dc: RTCDataChannel, onCongestion?: (isCongested: boolean) => void)',
        summary: 'Separates highQueue (heartbeats, clock probes) from normal queue (CRDT chunks and domain frames) so bulk bursts never starve control pings.',
        table: {
          headers: ['Property', 'Value', 'Behavior'],
          rows: [
            ['BUFFER_HIGH_WATERMARK', '32768 (32 KiB)', 'Pauses draining and waits for relief'],
            ['BUFFER_LOW_WATERMARK', '16384 (16 KiB)', 'Resumes queued sends'],
            ['MAX_PAYLOAD_SIZE', '65536 (64 KiB)', 'Rejects oversized unchunked frames immediately'],
            ['MAX_BACKPRESSURE_TIMEOUT', '5000 ms', 'Throws BackpressureTimeoutError on stall']
          ]
        },
        params: [
          { name: 'enqueueSend(payload, options?)', type: 'Promise<void>', description: 'Queues frame with priority "high" | "normal". Rejects with SenderAbortedError or BackpressureTimeoutError.' },
          { name: 'enqueueSendQuiet(payload, label?, options?)', type: 'Promise<boolean>', description: 'Fire-and-forget variant that logs drops and resolves false without unhandled rejections.' },
          { name: 'abort(reason?)', type: 'void', description: 'Rejects queued work and cancels any active backpressure wait when tearing down a channel.' }
        ]
      }
    ]
  },
  {
    id: 'utils',
    groupId: 'core',
    title: 'Crypto & Diagnostics',
    module: 'prometheus-sync/utils',
    lead: 'WebCrypto helpers with pure-JS fallbacks for insecure HTTP LAN origins, anti-replay nonce LRU, structured diagnostics, and safe JSON parsing.',
    sections: [
      {
        id: 'crypto',
        heading: 'Crypto & anti-replay primitives',
        kind: 'function',
        signature: 'NonceLruCache | sha256Hex | deriveHmacKey | deriveSignalingTopicHash | signSignalingPayload | verifySignalingPayload',
        summary: 'Provides full ECDH P-256, AES-GCM (CSPRNG-enforced IVs), ECDSA, fail-closed HMAC-SHA256, and Wire Protocol v2 PBKDF2-HMAC topic derivation alongside pureJsSha256, pureJsHmacSha256Bytes, and pureJsPbkdf2Sha256 when crypto.subtle is unavailable.',
        notes: [
          'ECDH & SAS: generateEcdhKeyPair, exportEcdhPublicKey, importEcdhPublicKey, deriveSharedAesKey, encryptSignalingData, decryptSignalingData, computeSecurityFingerprint.',
          'ECDSA: generateEcdsaKeyPair, exportEcdsaPublicKey, importEcdsaPublicKey, signDataEcdsa, verifyDataEcdsa.',
          'Host authority signing: computeHostKeyFingerprint, buildHostAuthorityCanonicalPayload, signHostAuthorityPayload, verifyHostAuthorityPayload.'
        ]
      },
      {
        id: 'logger-json',
        heading: 'Diagnostics logger & safeJsonParse',
        kind: 'function',
        signature: 'createLogger(tag) | setDiagnosticsEnabled(bool) | exportDiagnosticReport(extra?) | safeJsonParse<T>(raw, guard?)',
        summary: 'Collects structured runtime logs into diagnosticLogs for bug reports without leaking uncaught JSON.parse exceptions.'
      }
    ]
  },
  {
    id: 'backend-contract',
    groupId: 'backend',
    title: 'Optional Host Endpoints',
    module: 'Host Backend Contract',
    lead: 'Pure client-side offline sync needs zero backend routes. Implement these 3 thin endpoints when you want LAN signaling, ticket authentication, and cold database backups.',
    sections: [
      {
        id: 'endpoints',
        heading: 'Three minimal backend endpoints',
        kind: 'guide',
        summary: 'All server logic remains stateless or thin CRUD around your own database and auth system.',
        table: {
          headers: ['Endpoint', 'Behavior', 'Paired Adapter'],
          rows: [
            ['WS /ws/signal/{room}', 'Broadcast incoming text frames to every other socket in {room}. No envelope parsing needed.', 'SignalingChannel auto-attaches'],
            ['Handshake Ticket API', 'Mint & verify short-lived JWT binding userId, roomId, and sha256Hex(ecdhPublicKey).', 'identity.getHandshakeTicket / verifyTicket'],
            ['GET / PUT CRDT Snapshot', 'Persist [tablesStamp, valuesStamp] with hostEpoch & snapshotRevision. Return HTTP 409 stale_epoch / stale_revision on stale writes.', 'snapshot.fetchSnapshot / pushSnapshot']
          ]
        }
      },
      {
        id: 'conflict-response',
        heading: 'HTTP 409 stale write payload',
        kind: 'guide',
        summary: 'Return this shape when rejecting an outdated hostEpoch or snapshotRevision so the persistence controller reconciles cleanly.',
        code: `{
  "saved": false,
  "stale": true,
  "error": "stale_epoch",
  "hostEpoch": 4,
  "snapshotRevision": 19
}`
      }
    ]
  }
]

export function getFlatDocPages(): DocPage[] {
  return DOC_PAGES
}

export function findDocPage(id?: string): DocPage {
  return DOC_PAGES.find((p) => p.id === id) ?? DOC_PAGES[0]!
}

export function getDocGroups(locale: PrometheusLocale): DocGroup[] {
  if (locale === 'en') return DOC_GROUPS
  return DOC_GROUPS.map((group) => ({
    ...group,
    label: DOC_GROUP_LABELS_ZH[group.id] ?? group.label,
    items: group.items.map((item) => ({
      ...item,
      title: DOC_PAGE_OVERLAYS_ZH[item.id]?.title ?? item.title
    }))
  }))
}

export function localizeDocPage(page: DocPage, locale: PrometheusLocale): DocPage {
  if (locale === 'en') return page
  const ov = DOC_PAGE_OVERLAYS_ZH[page.id]
  if (!ov) return page
  return {
    ...page,
    title: ov.title,
    lead: ov.lead,
    sections: page.sections.map((sec) => {
      const sOv = ov.sections?.[sec.id]
      if (!sOv) return sec
      return {
        ...sec,
        heading: sOv.heading ?? sec.heading,
        summary: sOv.summary ?? sec.summary,
        returns: sOv.returns ?? sec.returns,
        notes: sOv.notes ?? sec.notes,
        params: sec.params?.map((param) => ({
          ...param,
          description: sOv.params?.[param.name] ?? param.description
        })),
        table:
          sec.table && sOv.table
            ? {
                headers: sOv.table.headers ?? sec.table.headers,
                rows: sOv.table.rows ?? sec.table.rows
              }
            : sec.table
      }
    })
  }
}

export function findLocalizedDocPage(id: string | undefined, locale: PrometheusLocale): DocPage {
  return localizeDocPage(findDocPage(id), locale)
}
