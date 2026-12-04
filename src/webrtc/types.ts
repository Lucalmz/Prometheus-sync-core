import type {
  ConnectionStatus,
  ConnectionTransportInfo,
  SyncCustomMessage,
  SyncRecordPayload,
  SyncRoomMetadata,
  SyncWireMessage,
  WebRtcCrdtSyncChunk,
  WebRtcCrdtSyncMsg,
  WebRtcDirectMessage
} from '../sync/protocol'
import { DataChannelSender } from '../transport/dataChannelSender'
import type { CalibratedMonotonicClock, ClockSyncRunResult } from '../clock'
import type { EventEpochWitnessRecord } from './epochStore'

export type SasState = 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED'

export type WebRtcCallbacks<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload
> = {
  onStatusChange: (status: ConnectionStatus) => void
  /** 返回真正被接受写入本地的记录 */
  onRecordsReceived: (records: TRecord[], senderId?: string) => Promise<TRecord[]>
  onAckReceived: (recordIds: string[], stampedRecords?: TRecord[], rejectedRecordIds?: string[]) => void
  /** sinceVersion: 0 或缺失表示全量请求；>0 表示增量请求 */
  onRequestSync: (sinceVersion: number, senderId?: string) => void
  /** 动态获取当前登录的真实用户身份，杜绝幽灵伪用户 */
  getCurrentUser?: () => { userId?: string; username?: string }
  onClientConnected?: (userId: string, userName: string) => void
  onClientDisconnected?: (userId: string) => void
  onScoutTransportInfoChanged?: (userId: string, info: ConnectionTransportInfo | null) => void
  onDirectMessageReceived?: (msg: WebRtcDirectMessage) => void
  onCustomMessage?: (msg: SyncCustomMessage, senderId?: string) => Promise<void> | void
  onTagUpdateReceived?: (tag: any, action: 'ADD' | 'REMOVE', eventId: string, teamNumber: number) => void
  onRequestTagsSync?: (senderId?: string) => void
  onTagsFullSyncReceived?: (tags: any[], eventId: string) => void
  onRequestScheduleSync?: (senderId?: string) => void
  onScheduleFullSyncReceived?: (schedules: any[], assignments: any[]) => void
  onScheduleBatchSyncReceived?: (
    schedules: any[],
    assignments: any[],
    batchIndex: number,
    totalBatches: number
  ) => void
  onAssignmentUpdateReceived?: (assignment: any) => void
  onPitScoutUpdateReceived?: (record: any) => void
  onPitScoutFullSyncReceived?: (records: any[]) => void
  onPitScoutBatchSyncReceived?: (records: any[], senderId?: string) => void
  onPitScoutAckReceived?: (teamNumbers: number[]) => void
  onRequestPitSync?: (senderId?: string) => void
  onOfficialRosterSyncReceived?: (teams: any[]) => void
  onRequestCustomFieldsSync?: (senderId?: string) => void
  onCustomFieldsFullSyncReceived?: (fields: any[], eventId?: string) => void
  onCustomFieldUpdateReceived?: (field: any, action: 'CREATE' | 'UPDATE' | 'DELETE', eventId?: string) => void
  onSessionConflict?: (
    conflictingUsername: string,
    conflictingUserId: string,
    rejected?: boolean,
    conflictType?: 'SAME_USER' | 'DUPLICATE_NAME',
    suggestedName?: string
  ) => void
  onTakeoverPrompt?: (requesterUsername: string, timeoutSeconds: number) => void
  onTakeoverSuccess?: () => void
  isConflictActive?: () => boolean
  onSessionKicked?: (reason: string) => void
  onIdentityMigration?: (eventId: string, oldScoutId: string, newScoutId: string, newScoutName: string) => Promise<void> | void
  onEventMetadataReceived?: (event: TMeta) => void
  onTransportInfoChanged?: (info: ConnectionTransportInfo) => void
  onTransportChange?: (info: ConnectionTransportInfo) => void
  onSasVerificationRequired?: (peer: { peerId: string; username: string; ecdhPublicKey?: string }, fingerprint: string) => void
  onSasVerified?: (peerId: string) => void
  onSasRejected?: (peerId: string, reason?: string) => void
  onIceStalled?: (isStalled: boolean) => void
  onHostStandby?: (info: { hostSessionId: string; hostDeviceId?: string }) => void
  onHostPromoted?: () => void
  onHostDemoted?: (info?: { hostSessionId: string; hostDeviceId?: string }) => void
  onActiveHostLeft?: () => void
  onHostDisconnected?: () => void
  onWitnessMetadataDiscovered?: (witness: EventEpochWitnessRecord) => void | Promise<void>
  onEpochWitnessUpdated?: (record: EventEpochWitnessRecord) => void
  onClockCalibrated?: (result: ClockSyncRunResult) => void
  getMaxKnownHlcPt?: () => number
  onCrdtSyncMessage?: (
    senderPeerId: string,
    msg: WebRtcCrdtSyncMsg | WebRtcCrdtSyncChunk
  ) => void
  onPeerDataChannelOpen?: (peerId: string) => void
  onPeerDataChannelClose?: (peerId: string) => void
}

export interface ClientEntry {
  pc: RTCPeerConnection
  sessionId?: string
  dc?: RTCDataChannel
  drainingVirtualDc?: any
  sender?: DataChannelSender
  pendingCandidates: any[]
  deviceId?: string
  deviceType?: 'desktop' | 'mobile'
}

export interface QueuedOfflineMessage {
  message: WebRtcDirectMessage
  queuedAt: number
}

export interface WebRtcService<
  TMeta extends SyncRoomMetadata = SyncRoomMetadata,
  TRecord extends SyncRecordPayload = SyncRecordPayload,
  TMessage extends SyncWireMessage = SyncWireMessage
> {
  host: (inviteCode: string, metadata?: TMeta, hostUsername?: string, hostUserId?: string, preferredBroker?: string) => Promise<void>
  setEventMetadata: (meta: TMeta) => void
  join: (inviteCode: string, username?: string, userId?: string, preferredBroker?: string) => Promise<void>
  requestSync: (
    sinceVersion?: number,
    authCode?: string,
    senderUserId?: string,
    senderUserName?: string,
    token?: string
  ) => void
  pushRecords: (records: TRecord[], targetId?: string) => Promise<void>
  ackRecords: (recordIds: string[], targetId?: string, stampedRecords?: TRecord[], rejectedRecordIds?: string[]) => Promise<void>
  sendMessage: (msg: TMessage, targetId?: string) => Promise<void>
  sendDirectMessage: (msg: WebRtcDirectMessage) => Promise<boolean>
  getCurrentHostSessionId: () => string
  broadcastTagUpdate: (tag: any, action: 'ADD' | 'REMOVE', targetId?: string) => Promise<void>
  sendTagsFullSync: (tags: any[], eventId: string, targetId?: string) => Promise<void>
  requestTagsSync: (eventId: string, targetId?: string) => Promise<void>
  requestTakeover: (username: string, userId?: string) => Promise<void>
  sendTakeoverDecision: (username: string, permit: boolean) => Promise<void>
  sendIdentityMigration: (eventId: string, oldScoutId: string, newScoutId: string, newScoutName: string) => Promise<void> | undefined
  takeoverHost: () => Promise<void>
  isStandbyHost: () => boolean
  pingPeer?: (timeoutMs?: number) => Promise<boolean>
  reconnectNow: (forceFreshSignaling?: boolean) => Promise<boolean>
  disconnect: () => void
  confirmSas: (peerId?: string) => void
  rejectSas: (peerId?: string, reason?: string) => void
  retrySas: (peerId?: string) => Promise<void>
  getSasState: (peerId?: string) => SasState
  getSasFingerprint: (peerId?: string) => string | undefined
  getStatus: () => ConnectionStatus
  getPeerUserId?: (peerId: string) => string | undefined
  getTransportInfo: () => ConnectionTransportInfo | null
  getScoutTransportInfo?: (userId: string) => ConnectionTransportInfo | null
  getDataChannel: () => RTCDataChannel | null
  isHostMode: () => boolean
  isQuarantinedPeer?: (peerId: string) => boolean
  requestAccountMerge: (
    targetUsername: string,
    targetPassword: string,
    sourceUserId: string,
    sourceUsername: string
  ) => Promise<{ success: boolean; newId?: string; newUsername?: string; token?: string; error?: string }>
  getHostEpoch?: () => number
  getCalibratedClock?: () => CalibratedMonotonicClock
  requestClockSync?: (forceReanchor?: boolean) => Promise<ClockSyncRunResult>
  sendForceClockResync?: (targetId: string, reason?: string) => Promise<void>
  updateCallbacks?: (callbacks: Partial<WebRtcCallbacks<TMeta, TRecord>>) => void
}
