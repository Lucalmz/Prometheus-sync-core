export interface SyncNamespaceStorageKeys {
  verifiedSasPrefix: string
  epochPrefix: string
  customBroker: string
  activeBroker: string
  disableTurn: string
  deviceIdentity: string
  crdtIdbPrefix: string
  clockAnchorPrefix: string
  authUser: string
}

export interface SyncNamespaceConfig {
  namespace: string
  clientIdPrefix: string
  topicPrefix: string
  topicHashSuffix: string
  pbkdf2Salt: string
  hkdfSalt: string
  ecdhFallbackSeedPrefix: string
  dataChannelLabel: string
  virtualDataChannelLabel: string
  storageKeys: SyncNamespaceStorageKeys
}

export type PartialSyncNamespaceConfig = Partial<Omit<SyncNamespaceConfig, 'storageKeys'>> & {
  storageKeys?: Partial<SyncNamespaceStorageKeys>
}

export const DEFAULT_SYNC_NAMESPACE_CONFIG: SyncNamespaceConfig = {
  namespace: 'scoutingpro27',
  clientIdPrefix: 'sp27',
  topicPrefix: 'scoutingpro27/signal',
  topicHashSuffix: '-scoutingpro27',
  pbkdf2Salt: 'scoutingpro27',
  hkdfSalt: 'scoutingpro27-signaling',
  ecdhFallbackSeedPrefix: 'sp27-ecdh-fallback',
  dataChannelLabel: 'scoutingpro-data',
  virtualDataChannelLabel: 'scoutingpro-data-virtual',
  storageKeys: {
    verifiedSasPrefix: 'scoutingpro_verified_sas_',
    epochPrefix: 'sp27_epoch_',
    customBroker: 'sp27-custom-broker',
    activeBroker: 'sp27-active-broker',
    disableTurn: 'sp27-disable-turn',
    deviceIdentity: 'sp27_device_identity',
    crdtIdbPrefix: 'sp27_crdt_',
    clockAnchorPrefix: 'sp27_clock_anchor_',
    authUser: 'scoutingpro-user'
  }
}

function buildDefaultsForNamespace(ns: string): SyncNamespaceConfig {
  if (!ns || ns === DEFAULT_SYNC_NAMESPACE_CONFIG.namespace) {
    return {
      ...DEFAULT_SYNC_NAMESPACE_CONFIG,
      storageKeys: { ...DEFAULT_SYNC_NAMESPACE_CONFIG.storageKeys }
    }
  }
  return {
    namespace: ns,
    clientIdPrefix: ns,
    topicPrefix: `${ns}/signal`,
    topicHashSuffix: `-${ns}`,
    pbkdf2Salt: ns,
    hkdfSalt: `${ns}-signaling`,
    ecdhFallbackSeedPrefix: `${ns}-ecdh-fallback`,
    dataChannelLabel: `${ns}-data`,
    virtualDataChannelLabel: `${ns}-data-virtual`,
    storageKeys: {
      verifiedSasPrefix: `${ns}_verified_sas_`,
      epochPrefix: `${ns}_epoch_`,
      customBroker: `${ns}-custom-broker`,
      activeBroker: `${ns}-active-broker`,
      disableTurn: `${ns}-disable-turn`,
      deviceIdentity: `${ns}_device_identity`,
      crdtIdbPrefix: `${ns}_crdt_`,
      clockAnchorPrefix: `${ns}_clock_anchor_`,
      authUser: `${ns}-user`
    }
  }
}

export function createSyncNamespaceConfig(
  input?: string | PartialSyncNamespaceConfig
): SyncNamespaceConfig {
  if (!input) {
    return buildDefaultsForNamespace(DEFAULT_SYNC_NAMESPACE_CONFIG.namespace)
  }
  if (typeof input === 'string') {
    const clean = input.trim() || DEFAULT_SYNC_NAMESPACE_CONFIG.namespace
    return buildDefaultsForNamespace(clean)
  }
  const cleanNs = (input.namespace || DEFAULT_SYNC_NAMESPACE_CONFIG.namespace).trim() || DEFAULT_SYNC_NAMESPACE_CONFIG.namespace
  const base = buildDefaultsForNamespace(cleanNs)
  return {
    ...base,
    ...input,
    namespace: cleanNs,
    storageKeys: {
      ...base.storageKeys,
      ...(input.storageKeys ?? {})
    }
  }
}

let activeNamespaceConfig: SyncNamespaceConfig = createSyncNamespaceConfig()

export function getSyncNamespaceConfig(): SyncNamespaceConfig {
  return activeNamespaceConfig
}

export function configureSyncNamespace(
  input: string | PartialSyncNamespaceConfig
): SyncNamespaceConfig {
  activeNamespaceConfig = createSyncNamespaceConfig(input)
  return activeNamespaceConfig
}

export function resetSyncNamespaceConfig(): SyncNamespaceConfig {
  activeNamespaceConfig = createSyncNamespaceConfig()
  return activeNamespaceConfig
}
