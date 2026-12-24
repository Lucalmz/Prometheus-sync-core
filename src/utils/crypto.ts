/**
 * Cryptographic utilities for WebRTC signaling channel security:
 * 1. HMAC-SHA256 full-payload signing & verification (anti-tampering & authentication)
 * 2. Nonce + Timestamp replay protection with LRU cache (capacity: 5000)
 * 3. Ephemeral ECDH (P-256) key exchange & HKDF derivation
 * 4. AES-256-GCM authenticated encryption/decryption of signaling payloads
 * 5. Pure-JS PBKDF2-HMAC-SHA256 fallback for HTTP LAN non-secure contexts
 */

import { getSyncNamespaceConfig } from '../sync/namespaceConfig'

export class NonceLruCache {
  private cache = new Map<string, number>()
  private readonly maxCapacity: number
  private readonly ttlMs: number

  constructor(maxCapacity = 5000, ttlMs = 30000) {
    this.maxCapacity = maxCapacity
    this.ttlMs = ttlMs
  }

  /**
   * 校验 Nonce 是否在时间窗内且未重放，并在通过后写入缓存。
   * 原因：允许调用方传入经安全信令偏移补偿后的 referenceNowMs（默认 Date.now()），
   * 避免离线平板/手机系统时钟误差超过 ±15 分钟时，底层信令防重放窗口将其所有合法数据包拦截在 DataChannel 时钟校准之前。
   */
  public verifyAndAdd(nonce: string, timestamp: number, referenceNowMs: number = Date.now()): boolean {
    const now = referenceNowMs
    // 1. Time window validation
    if (Math.abs(now - timestamp) > this.ttlMs) {
      return false
    }

    // 2. Replay check
    if (this.cache.has(nonce)) {
      return false
    }

    // 3. Purge expired entries if cache is large (use local wall clock so remote signaling offset cannot evict live nonces)
    const localNow = Date.now()
    this.evictIfNeeded(localNow)

    this.cache.set(nonce, localNow)
    return true
  }

  public has(nonce: string): boolean {
    return this.cache.has(nonce)
  }

  /**
   * 仅针对已通过房间 HMAC 验签的无状态发现包（client_hello / host_discovery）记录 Nonce 以防止重复投递，
   * 绕过初始本地系统时钟 ±15 分钟窗，让主从端得以完成首次单播时空对齐。
   */
  public addUnchecked(nonce: string, _timestamp: number, _referenceNowMs: number = Date.now()): void {
    if (this.cache.has(nonce)) return
    const localNow = Date.now()
    this.evictIfNeeded(localNow)
    this.cache.set(nonce, localNow)
  }

  public size(): number {
    return this.cache.size
  }

  public clear(): void {
    this.cache.clear()
  }

  private evictIfNeeded(now: number): void {
    if (this.cache.size >= this.maxCapacity) {
      this.evictExpired(now)
      // If still exceeding, evict oldest FIFO
      if (this.cache.size >= this.maxCapacity) {
        const oldestKey = this.cache.keys().next().value
        if (oldestKey) this.cache.delete(oldestKey)
      }
    }
  }

  private evictExpired(now: number): void {
    for (const [nonce, ts] of this.cache.entries()) {
      if (now - ts > this.ttlMs) {
        this.cache.delete(nonce)
      }
    }
  }
}

/**
 * @deprecated 历史遗留导出，当前未被内核消费（SignalingChannel 内部各自维护独立的 15 分钟 NonceLruCache 实例）；
 * 为保持 `./utils` 公共 API 向后兼容而保留。
 */
export const globalNonceCache = new NonceLruCache(5000, 30000)

/**
 * Generate a cryptographically secure random Nonce
 */
export function generateNonce(length = 16): string {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Check if Web Cryptography API subtle interface is supported and accessible (secure context)
 */
export function hasSubtleCrypto(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined' && typeof crypto.subtle.digest === 'function'
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function sha256CompressBlock(w: Uint32Array, state: Uint32Array): void {
  for (let t = 16; t < 64; t++) {
    const wt15 = w[t - 15] ?? 0
    const wt2 = w[t - 2] ?? 0
    const wt16 = w[t - 16] ?? 0
    const wt7 = w[t - 7] ?? 0
    const s0 = ((wt15 >>> 7) | (wt15 << 25)) ^ ((wt15 >>> 18) | (wt15 << 14)) ^ (wt15 >>> 3)
    const s1 = ((wt2 >>> 17) | (wt2 << 15)) ^ ((wt2 >>> 19) | (wt2 << 13)) ^ (wt2 >>> 10)
    w[t] = (((wt16 + s0) | 0) + ((wt7 + s1) | 0)) | 0
  }

  let a = state[0] ?? 0
  let b = state[1] ?? 0
  let c = state[2] ?? 0
  let d = state[3] ?? 0
  let e = state[4] ?? 0
  let f = state[5] ?? 0
  let g = state[6] ?? 0
  let h = state[7] ?? 0

  for (let t = 0; t < 64; t++) {
    const kt = SHA256_K[t] ?? 0
    const wt = w[t] ?? 0
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
    const ch = (e & f) ^ ((~e) & g)
    const temp1 = (((((h + S1) | 0) + ch) | 0) + ((kt + wt) | 0)) | 0
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const temp2 = (S0 + maj) | 0

    h = g
    g = f
    f = e
    e = (d + temp1) | 0
    d = c
    c = b
    b = a
    a = (temp1 + temp2) | 0
  }

  state[0] = ((state[0] ?? 0) + a) | 0
  state[1] = ((state[1] ?? 0) + b) | 0
  state[2] = ((state[2] ?? 0) + c) | 0
  state[3] = ((state[3] ?? 0) + d) | 0
  state[4] = ((state[4] ?? 0) + e) | 0
  state[5] = ((state[5] ?? 0) + f) | 0
  state[6] = ((state[6] ?? 0) + g) | 0
  state[7] = ((state[7] ?? 0) + h) | 0
}

export function pureJsSha256Bytes(data: Uint8Array): Uint8Array {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const len = data.length
  const bitLen = len * 8
  const padLen = (56 - ((len + 1) % 64) + 64) % 64
  const totalLen = len + 1 + padLen + 8
  const padded = new Uint8Array(totalLen)
  padded.set(data)
  padded[len] = 0x80

  const view = new DataView(padded.buffer)
  view.setUint32(totalLen - 4, bitLen >>> 0, false)
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false)

  const w = new Uint32Array(64)
  for (let i = 0; i < totalLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false)
    }
    sha256CompressBlock(w, state)
  }

  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let j = 0; j < 8; j++) {
    outView.setUint32(j * 4, state[j] ?? 0, false)
  }
  return out
}

/**
 * RFC 6234 compliant pure-JS SHA-256 for non-secure contexts (e.g. HTTP LAN access on mobile devices)
 */
export function pureJsSha256(data: Uint8Array): string {
  return Array.from(pureJsSha256Bytes(data))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Pure-JS HMAC-SHA256 implementation for HTTP LAN non-secure contexts
 */
export function pureJsHmacSha256Bytes(keyBytes: Uint8Array, messageBytes: Uint8Array): Uint8Array {
  const blockSize = 64
  const k = keyBytes.length > blockSize ? pureJsSha256Bytes(keyBytes) : keyBytes
  const paddedKey = new Uint8Array(blockSize)
  paddedKey.set(k)

  const ipad = new Uint8Array(blockSize)
  const opad = new Uint8Array(blockSize)
  for (let i = 0; i < blockSize; i++) {
    const kb = paddedKey[i] ?? 0
    ipad[i] = kb ^ 0x36
    opad[i] = kb ^ 0x5c
  }

  const innerInput = new Uint8Array(blockSize + messageBytes.length)
  innerInput.set(ipad, 0)
  innerInput.set(messageBytes, blockSize)
  const innerHash = pureJsSha256Bytes(innerInput)

  const outerInput = new Uint8Array(blockSize + 32)
  outerInput.set(opad, 0)
  outerInput.set(innerHash, blockSize)
  return pureJsSha256Bytes(outerInput)
}

/**
 * Midstate-accelerated pure-JS PBKDF2-HMAC-SHA256 (100% bit-identical to WebCrypto PBKDF2)
 */
const MAX_PBKDF2_CACHE_SIZE = 128
const pbkdf2Cache = new Map<string, Uint8Array>()

export function pureJsPbkdf2Sha256(passwordBytes: Uint8Array, saltBytes: Uint8Array, iterations: number): Uint8Array {
  const blockSize = 64
  const k = passwordBytes.length > blockSize ? pureJsSha256Bytes(passwordBytes) : passwordBytes
  const paddedKey = new Uint8Array(blockSize)
  paddedKey.set(k)

  const ipad = new Uint8Array(blockSize)
  const opad = new Uint8Array(blockSize)
  for (let i = 0; i < blockSize; i++) {
    const kb = paddedKey[i] ?? 0
    ipad[i] = kb ^ 0x36
    opad[i] = kb ^ 0x5c
  }

  const ipadView = new DataView(ipad.buffer)
  const opadView = new DataView(opad.buffer)
  const w = new Uint32Array(64)
  const ipadMid = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const opadMid = new Uint32Array(ipadMid)

  for (let t = 0; t < 16; t++) w[t] = ipadView.getUint32(t * 4, false)
  sha256CompressBlock(w, ipadMid)
  for (let t = 0; t < 16; t++) w[t] = opadView.getUint32(t * 4, false)
  sha256CompressBlock(w, opadMid)

  const saltBlock = new Uint8Array(saltBytes.length + 4)
  saltBlock.set(saltBytes, 0)
  saltBlock[saltBytes.length + 3] = 1
  const uBytes = pureJsHmacSha256Bytes(passwordBytes, saltBlock)
  const uView = new DataView(uBytes.buffer)

  const state = new Uint32Array(8)
  const uWords = new Uint32Array(8)
  const tWords = new Uint32Array(8)
  for (let j = 0; j < 8; j++) {
    const word = uView.getUint32(j * 4, false)
    uWords[j] = word
    tWords[j] = word
  }

  for (let i = 1; i < iterations; i++) {
    state.set(ipadMid)
    for (let j = 0; j < 8; j++) w[j] = uWords[j] ?? 0
    w[8] = 0x80000000
    for (let j = 9; j < 15; j++) w[j] = 0
    w[15] = (64 + 32) * 8
    sha256CompressBlock(w, state)

    for (let j = 0; j < 8; j++) w[j] = state[j] ?? 0
    w[8] = 0x80000000
    for (let j = 9; j < 15; j++) w[j] = 0
    w[15] = (64 + 32) * 8
    state.set(opadMid)
    sha256CompressBlock(w, state)

    for (let j = 0; j < 8; j++) {
      const sWord = state[j] ?? 0
      uWords[j] = sWord
      tWords[j] = (tWords[j] ?? 0) ^ sWord
    }
  }

  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let j = 0; j < 8; j++) {
    outView.setUint32(j * 4, tWords[j] ?? 0, false)
  }
  return out
}

/**
 * Deterministic fallback device public key hex for HTTP LAN contexts where WebCrypto ECDH is disabled
 */
export function deriveFallbackPublicKeyHex(
  seed: string,
  prefix = getSyncNamespaceConfig().ecdhFallbackSeedPrefix
): string {
  const enc = new TextEncoder()
  const part1 = pureJsSha256(enc.encode(`${prefix}-x:${seed}`))
  const part2 = pureJsSha256(enc.encode(`${prefix}-y:${seed}`))
  return `04${part1}${part2}`
}

/**
 * Compute SHA-256 hex string for a given text or public key
 */
export async function sha256Hex(str: string): Promise<string> {
  const enc = new TextEncoder()
  const data = enc.encode(str)
  if (hasSubtleCrypto()) {
    try {
      const hashBuffer = await crypto.subtle.digest('SHA-256', data)
      const hashArray = Array.from(new Uint8Array(hashBuffer))
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
    } catch {
      return pureJsSha256(data)
    }
  }
  return pureJsSha256(data)
}

export interface PureJsHmacKeyFallback {
  __pureJsKeyBytes: Uint8Array
}

function isPureJsHmacKey(key: unknown): key is PureJsHmacKeyFallback {
  return Boolean(key && typeof key === 'object' && '__pureJsKeyBytes' in (key as Record<string, unknown>))
}

/**
 * Derive an HMAC-SHA256 Key from inviteCode and room salt using PBKDF2 (100,000 iterations)
 * Falls back to pure-JS PBKDF2 in HTTP LAN non-secure contexts so mobile <-> host signatures always match.
 */
export async function deriveHmacKey(
  inviteCode: string,
  roomSalt = getSyncNamespaceConfig().pbkdf2Salt,
  iterations = 100000
): Promise<CryptoKey | null> {
  // Test hook to allow fast test execution in Vitest
  if (typeof (globalThis as any).__TEST_PBKDF2_ITERATIONS__ === 'number') {
    iterations = (globalThis as any).__TEST_PBKDF2_ITERATIONS__
  }
  const enc = new TextEncoder()
  const keyMaterial = enc.encode(inviteCode)
  const salt = enc.encode(roomSalt)

  if (hasSubtleCrypto()) {
    try {
      const baseKey = await crypto.subtle.importKey(
        'raw',
        keyMaterial,
        { name: 'PBKDF2' },
        false,
        ['deriveKey']
      )

      return await crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt,
          iterations,
          hash: 'SHA-256'
        },
        baseKey,
        { name: 'HMAC', hash: 'SHA-256', length: 256 },
        false,
        ['sign', 'verify']
      )
    } catch (err) {
      console.warn('[Crypto] WebCrypto PBKDF2 unavailable, using pure-JS PBKDF2 fallback:', err)
    }
  }

  // Pure-JS fallback for HTTP LAN access (e.g. http://192.168.x.x:7071)
  try {
    const cacheKey = `${inviteCode}:${roomSalt}:${iterations}`
    let derived = pbkdf2Cache.get(cacheKey)
    if (!derived) {
      derived = pureJsPbkdf2Sha256(keyMaterial, salt, iterations)
      // Cap cache size with FIFO eviction so rotating room codes cannot grow memory unboundedly.
      if (pbkdf2Cache.size >= MAX_PBKDF2_CACHE_SIZE) {
        const oldestKey = pbkdf2Cache.keys().next().value
        if (oldestKey !== undefined) pbkdf2Cache.delete(oldestKey)
      }
      pbkdf2Cache.set(cacheKey, derived)
    }
    return { __pureJsKeyBytes: derived } as unknown as CryptoKey
  } catch (err) {
    console.warn('[Crypto] Pure-JS PBKDF2 derivation failed:', err)
    return null
  }
}

/**
 * Derive an HMAC-SHA256 room topic hash (Wire Protocol v2) from the PBKDF2-derived signaling key.
 * Why: reusing the 100,000-iteration PBKDF2 HMAC key raises offline brute-force cost on short room
 * codes observed on public MQTT brokers by ~100,000x with zero extra startup latency, while keeping
 * output bit-identical between HTTPS WebCrypto and HTTP LAN pure-JS nodes.
 */
export async function deriveSignalingTopicHash(
  hmacKey: CryptoKey | null,
  room: string,
  topicHashSuffix: string
): Promise<string> {
  const domainInput = `topic-v2:${topicHashSuffix}`
  const enc = new TextEncoder()
  const inputBytes = enc.encode(domainInput)

  if (hmacKey) {
    if (isPureJsHmacKey(hmacKey)) {
      const macBytes = pureJsHmacSha256Bytes(hmacKey.__pureJsKeyBytes, inputBytes)
      return Array.from(macBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    }
    if (hasSubtleCrypto()) {
      try {
        const sigBuffer = await crypto.subtle.sign('HMAC', hmacKey, inputBytes)
        return Array.from(new Uint8Array(sigBuffer))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      } catch (err) {
        console.warn('[Crypto] WebCrypto topic HMAC failed, falling back to SHA-256:', err)
      }
    }
  }
  return sha256Hex(`topic-v2:${room}${topicHashSuffix}`)
}

/**
 * Compute HMAC-SHA256 signature for canonical signaling payload
 */
export async function signSignalingPayload(hmacKey: CryptoKey | null, data: Record<string, any>): Promise<string> {
  if (!hmacKey) return ''
  // Canonical sort keys to ensure reproducible signatures
  const sortedKeys = Object.keys(data).filter((k) => k !== 'signature').sort()
  const canonicalObj: Record<string, any> = {}
  for (const k of sortedKeys) {
    canonicalObj[k] = data[k]
  }
  const serialized = JSON.stringify(canonicalObj)
  const enc = new TextEncoder()
  const payloadBytes = enc.encode(serialized)

  if (isPureJsHmacKey(hmacKey)) {
    const sigBytes = pureJsHmacSha256Bytes(hmacKey.__pureJsKeyBytes, payloadBytes)
    return Array.from(sigBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }

  if (!hasSubtleCrypto()) return ''
  try {
    const signatureBuffer = await crypto.subtle.sign('HMAC', hmacKey, payloadBytes)
    return Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch (err) {
    console.warn('[Crypto] Failed to sign payload with HMAC:', err)
    return ''
  }
}

/**
 * Verify HMAC-SHA256 signature for incoming signaling payload
 */
export async function verifySignalingPayload(
  hmacKey: CryptoKey | null,
  data: Record<string, any>,
  expectedSignature: string
): Promise<boolean> {
  if (!expectedSignature) return false
  // Fail closed when the HMAC key is missing so callers can never accept unverified packets by mistake.
  if (!hmacKey) return false

  const sortedKeys = Object.keys(data).filter((k) => k !== 'signature').sort()
  const canonicalObj: Record<string, any> = {}
  for (const k of sortedKeys) {
    canonicalObj[k] = data[k]
  }
  const serialized = JSON.stringify(canonicalObj)
  const enc = new TextEncoder()
  const payloadBytes = enc.encode(serialized)

  if (isPureJsHmacKey(hmacKey)) {
    const actualHex = Array.from(pureJsHmacSha256Bytes(hmacKey.__pureJsKeyBytes, payloadBytes))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    if (actualHex.length !== expectedSignature.length) return false
    let diff = 0
    for (let i = 0; i < actualHex.length; i++) {
      diff |= actualHex.charCodeAt(i) ^ expectedSignature.toLowerCase().charCodeAt(i)
    }
    return diff === 0
  }

  // Fail closed when neither pure-JS key bytes nor WebCrypto subtle verification are available.
  if (!hasSubtleCrypto()) return false

  const expectedBytes = new Uint8Array(
    expectedSignature.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
  )

  try {
    return await crypto.subtle.verify('HMAC', hmacKey, expectedBytes, payloadBytes)
  } catch (err) {
    console.warn('[Crypto] Error verifying HMAC signature:', err)
    return false
  }
}

/**
 * Generate Ephemeral ECDH (P-256) Key Pair
 */
export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  )
}

/**
 * Export ECDH Public Key to raw JWK / Base64 string
 */
export async function exportEcdhPublicKey(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey('raw', key)
  return Array.from(new Uint8Array(raw))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Import ECDH Public Key from raw hex string
 */
export async function importEcdhPublicKey(hexString: string): Promise<CryptoKey> {
  const bytes = new Uint8Array(
    hexString.match(/.{1,2}/g)?.map(byte => parseInt(byte, 16)) || []
  )
  return await crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  )
}

/**
 * Derive 256-bit AES-GCM Key from local private key and peer's public key using HKDF
 */
export async function deriveSharedAesKey(
  localPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey,
  salt = getSyncNamespaceConfig().hkdfSalt
): Promise<CryptoKey> {
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    localPrivateKey,
    256
  )

  // HKDF key derivation to ensure strong entropy
  const enc = new TextEncoder()
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, { name: 'HKDF' }, false, ['deriveKey'])

  return await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode(salt),
      info: enc.encode('webrtc-signaling-aes-gcm')
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * Encrypt plaintext string using AES-256-GCM
 */
export async function encryptSignalingData(
  aesKey: CryptoKey,
  plaintext: string
): Promise<{ iv: string; ciphertext: string }> {
  const enc = new TextEncoder()
  const iv = new Uint8Array(12)
  // AES-GCM catastrophically loses confidentiality and authenticity on IV reuse; never fall back to an all-zero IV.
  if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
    throw new Error('AES-GCM requires a CSPRNG for IV generation')
  }
  crypto.getRandomValues(iv)
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    enc.encode(plaintext)
  )

  const ivHex = Array.from(iv).map(b => b.toString(16).padStart(2, '0')).join('')
  const cipherHex = Array.from(new Uint8Array(encryptedBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')

  return { iv: ivHex, ciphertext: cipherHex }
}

/**
 * Decrypt ciphertext using AES-256-GCM
 */
export async function decryptSignalingData(
  aesKey: CryptoKey,
  encrypted: { iv: string; ciphertext: string }
): Promise<string> {
  const ivBytes = new Uint8Array(
    encrypted.iv.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
  )
  const cipherBytes = new Uint8Array(
    encrypted.ciphertext.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
  )

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes },
    aesKey,
    cipherBytes
  )

  const dec = new TextDecoder()
  return dec.decode(decryptedBuffer)
}

/**
 * Compute an out-of-band Short Authentication String (SAS) / Security Fingerprint
 * Symmetric function of both peers' public keys and room code:
 * SAS = SHA-256(min(pubA, pubB) + ":" + max(pubA, pubB) + ":" + inviteCode)
 * Returns formatted 8-char hex string, e.g. "A3F1-9BC2"
 */
export async function computeSecurityFingerprint(
  localPubHex: string,
  remotePubHex: string,
  inviteCode: string
): Promise<string> {
  if (!localPubHex || !remotePubHex) return ''
  const sortedKeys = [localPubHex.toLowerCase(), remotePubHex.toLowerCase()].sort()
  const payload = `${sortedKeys[0]}:${sortedKeys[1]}:${inviteCode.trim().toUpperCase()}`
  const hex = (await sha256Hex(payload)).toUpperCase()
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0)
  }
  return btoa(binary)
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64.trim())
  const buf = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Generate Persistent ECDSA (P-256) Signing Key Pair for author record authentication
 */
export async function generateEcdsaKeyPair(): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )
}

/**
 * Export ECDSA Public Key as SPKI Base64 string (compact, fits VARCHAR(256))
 */
export async function exportEcdsaPublicKey(key: CryptoKey): Promise<string> {
  const spki = await crypto.subtle.exportKey('spki', key)
  return uint8ArrayToBase64(new Uint8Array(spki))
}

/**
 * Import ECDSA Public Key from SPKI Base64 string
 */
export async function importEcdsaPublicKey(spkiBase64: string): Promise<CryptoKey> {
  const bytes = base64ToUint8Array(spkiBase64)
  return await crypto.subtle.importKey(
    'spki',
    bytes,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify']
  )
}

/**
 * Sign canonical payload string with ECDSA P-256 / SHA-256; returns Base64 signature
 */
export async function signDataEcdsa(privateKey: CryptoKey, payload: string): Promise<string> {
  const enc = new TextEncoder()
  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    enc.encode(payload)
  )
  return uint8ArrayToBase64(new Uint8Array(sigBuffer))
}

/**
 * Verify ECDSA P-256 / SHA-256 signature against SPKI Base64 public key and payload.
 * Never throws on malformed input or invalid signatures.
 */
export async function verifyDataEcdsa(
  publicKeySpkiBase64: string,
  payload: string,
  signatureBase64: string
): Promise<boolean> {
  if (!publicKeySpkiBase64 || !signatureBase64 || !hasSubtleCrypto()) return false
  try {
    const pubKey = await importEcdsaPublicKey(publicKeySpkiBase64)
    const sigBytes = base64ToUint8Array(signatureBase64)
    const enc = new TextEncoder()
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes,
      enc.encode(payload)
    )
  } catch {
    return false
  }
}

const HOST_AUTHORITY_CANONICAL_KEYS = [
  'type',
  'inviteCode',
  'hostEpoch',
  'currentEpoch',
  'hostSessionId',
  'newHostSessionId',
  'activeHostSessionId',
  'oldHostSessionId',
  'hostDeviceId',
  'activeHostDeviceId',
  'deviceId',
  'hostUserId',
  'userId',
  'username',
  'authoritativeEventId',
  'eventName',
  'publishedAt',
  'ecdhPublicKey',
  'hostIpv6'
] as const

/**
 * Compute a compact 16-hex-char (64-bit) SHA-256 fingerprint of a Host ECDSA SPKI public key.
 * Uses pureJsSha256 synchronously so QR generation & verification also work in non-secure HTTP LAN contexts.
 */
export function computeHostKeyFingerprint(signingPubKey: string): string {
  const clean = (signingPubKey || '').trim()
  if (!clean) return ''
  const bytes = new TextEncoder().encode(clean)
  return pureJsSha256(bytes).slice(0, 16).toLowerCase()
}

/**
 * Build deterministic canonical JSON over Host authority control-plane fields.
 * Excludes transport envelope metadata (`sender`, `target`, `nonce`, `timestamp`, `signature`,
 * `hostSignature`, `hostSigningPubKey`, `hostKeyFingerprint`) because SignalingChannel.send()
 * injects/overwrites `timestamp` and `nonce` AFTER ECDSA signing; freshness and replay protection
 * over `timestamp`/`nonce` are enforced by the room HMAC signature + NonceLruCache.
 * `publishedAt` remains included for retained `epoch_beacon` frames.
 */
export function buildHostAuthorityCanonicalPayload(payload: Record<string, unknown>): string {
  const canonical: Record<string, unknown> = {}
  const keys = [...HOST_AUTHORITY_CANONICAL_KEYS].sort()
  for (const key of keys) {
    const val = payload[key]
    if (val !== undefined) {
      canonical[key] = val
    }
  }
  return JSON.stringify(canonical)
}

/**
 * Sign a Host control-plane frame (`epoch_beacon`, `host_hello`, `host_heartbeat`, `host_takeover`, `epoch_superseded`)
 * with the Host device's persistent ECDSA P-256 private key so knowing the shared inviteCode alone is insufficient
 * to impersonate the Host or poison retained beacons.
 */
export async function signHostAuthorityPayload(
  privateKey: CryptoKey,
  payload: Record<string, unknown>
): Promise<string> {
  return await signDataEcdsa(privateKey, buildHostAuthorityCanonicalPayload(payload))
}

/**
 * Verify a Host control-plane frame's ECDSA P-256 signature. Returns false on any malformed key/signature.
 */
export async function verifyHostAuthorityPayload(
  signingPubKey: string,
  payload: Record<string, unknown>,
  signature: string
): Promise<boolean> {
  if (!signingPubKey || !signature) return false
  return await verifyDataEcdsa(signingPubKey, buildHostAuthorityCanonicalPayload(payload), signature)
}
