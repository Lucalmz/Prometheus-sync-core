<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CopyCodeButton from './CopyCodeButton.vue'
import { useCardSpotlight } from '../utils/spotlight'
import { tokenizeTypeScript } from '../utils/syntaxHighlight'
import { useIsEn } from '../utils/i18n'

interface Blueprint {
  id: string
  label: string
  summary: string
  filename: string
  code: string
}

const isEn = useIsEn()

const blueprints = computed<Blueprint[]>(() =>
  isEn.value
    ? [
        {
          id: 'pwa',
          label: '1. Zero-Backend PWA',
          filename: 'sync-pwa.ts',
          summary:
            'No custom backend required: combines built-in TOFU key trust, IndexedDB offline cache, and public MQTT signaling.',
          code: `import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt
} from 'prometheus-sync'

// 1. Isolate namespace to prevent topic/storage collisions
configureSyncNamespace('my-field-app')

// 2. Minimal platform adapter (forbid mobile devices from electing Host)
configureSyncHostAdapters({
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => true,
    registerBeforeLogoutHook: () => () => {}
  }
})

// 3. Create CRDT Handle (IndexedDB offline persistence only)
const handle = getOrCreateEventCrdt('room-demo-01', {
  inviteCode: 'DEMO26',
  enableHttp: false,
  enableIndexedDb: true
})

await handle.hydrateFromH2()
handle.store.setRow('notes', 'row-1', { text: 'Ready for match 1' })`
        },
        {
          id: 'fullstack',
          label: '2. Full-Stack (Ticket + Snapshot)',
          filename: 'sync-fullstack.ts',
          summary:
            'Recommended production setup: inject server-side handshake ticket verification, CRDT snapshots, and bind useSyncRoomRuntime.',
          code: `import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt,
  useSyncRoomRuntime
} from 'prometheus-sync'

configureSyncNamespace('my-scouting-app')

configureSyncHostAdapters({
  identity: {
    getIdentity: () => ({ userId: 'u-1', username: 'Alice', token: 'jwt' }),
    getAuthToken: () => 'jwt',
    getHandshakeTicket: async (roomCode, ecdhPublicKey) => {
      const r = await fetch('/api/webrtc/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode, ecdhPublicKey })
      })
      return r.ok ? r.json() : null
    },
    verifyTicket: async (ticket, roomCode, ecdhPublicKey) => {
      const r = await fetch('/api/webrtc/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket, roomCode, ecdhPublicKey })
      })
      return r.json()
    },
    verifyToken: async () => ({ valid: true, userId: 'u-1', username: 'Alice' })
  },
  snapshot: {
    fetchSnapshot: async (roomId) => {
      const r = await fetch(\`/api/rooms/\${roomId}/crdt-state\`)
      return r.ok ? r.json() : null
    },
    pushSnapshot: async (roomId, payload, opts) => {
      const r = await fetch(\`/api/rooms/\${roomId}/crdt-state\`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: opts?.keepalive
      })
      return r.json()
    }
  }
})`
        },
        {
          id: 'plugin',
          label: '3. Custom DataChannel Plugin',
          filename: 'sync-plugin.ts',
          summary:
            'Extend arbitrary application payloads (binary chunks, whiteboard ops) via registerWebRtcMessageHandler while blocking them from MQTT.',
          code: `import {
  configureSyncHostAdapters,
  registerWebRtcMessageHandler,
  type WebRtcCustomMessageHandler
} from 'prometheus-sync'

const assetChunkPlugin: WebRtcCustomMessageHandler = {
  id: 'custom-asset-chunk',
  canHandle: (type) => type === 'ASSET_CHUNK' || type === 'ASSET_ACK',
  handle: async (ctx, msg, senderId) => {
    if (msg.type === 'ASSET_CHUNK' && ctx.isHostMode()) {
      // Acknowledge sender once persisted
      await ctx.sendMessage({ type: 'ASSET_ACK', assetId: msg.assetId }, senderId)
      return true
    }
    return false
  }
}

// Register handler & block business types from leaking to MQTT signaling
const unregister = registerWebRtcMessageHandler(assetChunkPlugin)
configureSyncHostAdapters({
  webrtc: {
    blockedSignalingTypes: ['CRDT_SYNC_MSG', 'CRDT_SYNC_CHUNK', 'ASSET_CHUNK', 'ASSET_ACK']
  }
})`
        }
      ]
    : [
        {
          id: 'pwa',
          label: '1. 零后端纯前端 / PWA',
          filename: 'sync-pwa.ts',
          summary: '无需自建服务器：使用内置 TOFU 密钥信任 + IndexedDB 离线缓存 + 公网 MQTT 信令即可快速组网。',
          code: `import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt
} from 'prometheus-sync'

// 1. 隔离独立命名空间，避免与 ScoutingPro27 串房或覆盖存储
configureSyncNamespace('my-field-app')

// 2. 最小平台配置（移动端禁止竞选 Host）
configureSyncHostAdapters({
  platform: {
    isMobileDevice: () => /Android|iPhone|iPad/i.test(navigator.userAgent),
    isStaticCloudHost: () => true,
    registerBeforeLogoutHook: () => () => {}
  }
})

// 3. 创建 CRDT Handle（关闭远端 HTTP 快照，只留 IndexedDB 本地离线持久化）
const handle = getOrCreateEventCrdt('room-demo-01', {
  inviteCode: 'DEMO26',
  enableHttp: false,
  enableIndexedDb: true
})

await handle.hydrateFromH2()
handle.store.setRow('notes', 'row-1', { text: 'Ready for match 1' })`
        },
        {
          id: 'fullstack',
          label: '2. 接入自建后端（票据 + 快照）',
          filename: 'sync-fullstack.ts',
          summary: '推荐生产方案：注入服务端身份票据校验与 CRDT 快照接口，并绑定 useSyncRoomRuntime 管理完整生命周期。',
          code: `import {
  configureSyncNamespace,
  configureSyncHostAdapters,
  getOrCreateEventCrdt,
  useSyncRoomRuntime
} from 'prometheus-sync'

configureSyncNamespace('my-scouting-app')

configureSyncHostAdapters({
  identity: {
    getIdentity: () => ({ userId: 'u-1', username: 'Alice', token: 'jwt' }),
    getAuthToken: () => 'jwt',
    getHandshakeTicket: async (roomCode, ecdhPublicKey) => {
      const r = await fetch('/api/webrtc/ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode, ecdhPublicKey })
      })
      return r.ok ? r.json() : null
    },
    verifyTicket: async (ticket, roomCode, ecdhPublicKey) => {
      const r = await fetch('/api/webrtc/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket, roomCode, ecdhPublicKey })
      })
      return r.json()
    },
    verifyToken: async () => ({ valid: true, userId: 'u-1', username: 'Alice' })
  },
  snapshot: {
    fetchSnapshot: async (roomId) => {
      const r = await fetch(\`/api/rooms/\${roomId}/crdt-state\`)
      return r.ok ? r.json() : null
    },
    pushSnapshot: async (roomId, payload, opts) => {
      const r = await fetch(\`/api/rooms/\${roomId}/crdt-state\`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: opts?.keepalive
      })
      return r.json()
    }
  }
})`
        },
        {
          id: 'plugin',
          label: '3. 挂载自定义 DataChannel 插件',
          filename: 'sync-plugin.ts',
          summary: '通过 registerWebRtcMessageHandler 扩展业务消息（如二进制分片、实时白板指令），同时拦截它们误入信令频道。',
          code: `import {
  configureSyncHostAdapters,
  registerWebRtcMessageHandler,
  type WebRtcCustomMessageHandler
} from 'prometheus-sync'

const assetChunkPlugin: WebRtcCustomMessageHandler = {
  id: 'custom-asset-chunk',
  canHandle: (type) => type === 'ASSET_CHUNK' || type === 'ASSET_ACK',
  handle: async (ctx, msg, senderId) => {
    if (msg.type === 'ASSET_CHUNK' && ctx.isHostMode()) {
      // 落盘后向发送方回执
      await ctx.sendMessage({ type: 'ASSET_ACK', assetId: msg.assetId }, senderId)
      return true
    }
    return false
  }
}

// 注册插件 + 将业务消息类型加入信令黑名单防止泄漏到 MQTT
const unregister = registerWebRtcMessageHandler(assetChunkPlugin)
configureSyncHostAdapters({
  webrtc: {
    blockedSignalingTypes: ['CRDT_SYNC_MSG', 'CRDT_SYNC_CHUNK', 'ASSET_CHUNK', 'ASSET_ACK']
  }
})`
        }
      ]
)

const shellRef = ref<HTMLElement | null>(null)
const tablistRef = ref<HTMLElement | null>(null)
const tabRefs = ref<HTMLButtonElement[]>([])
const activeId = ref<string>('pwa')
const indicatorStyle = ref({ left: '0px', width: '0px', ready: false })
let resizeObserver: ResizeObserver | null = null

useCardSpotlight(shellRef)

const activeBlueprint = computed<Blueprint>(
  () => blueprints.value.find((b) => b.id === activeId.value) ?? blueprints.value[0]
)

const codeLines = computed(() =>
  activeBlueprint.value.code.split('\n').map((line) => tokenizeTypeScript(line))
)

function syncTabIndicator(): void {
  const idx = blueprints.value.findIndex((b) => b.id === activeId.value)
  const btn = tabRefs.value[idx]
  if (!btn) return
  indicatorStyle.value = {
    left: `${btn.offsetLeft}px`,
    width: `${btn.offsetWidth}px`,
    ready: true
  }
}

function onTabKeyDown(event: KeyboardEvent, index: number): void {
  const list = blueprints.value
  let nextIdx = index
  if (event.key === 'ArrowRight') nextIdx = (index + 1) % list.length
  else if (event.key === 'ArrowLeft') nextIdx = (index - 1 + list.length) % list.length
  else if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = list.length - 1
  else return

  event.preventDefault()
  activeId.value = list[nextIdx].id
  nextTick(() => {
    tabRefs.value[nextIdx]?.focus()
    tabRefs.value[nextIdx]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

watch([activeId, isEn], () => {
  nextTick(syncTabIndicator)
})

onMounted(() => {
  nextTick(syncTabIndicator)
  if (tablistRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      syncTabIndicator()
    })
    resizeObserver.observe(tablistRef.value)
  }
})

onBeforeUnmount(() => {
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})
</script>

<template>
  <div ref="shellRef" class="pm-wb-shell pm-card pm-spotlight-card">
    <div class="pm-spotlight-layer" aria-hidden="true"></div>

    <div class="pm-spotlight-content pm-wb-inner">
      <div class="pm-wb-top">
        <div>
          <h3 class="pm-wb-title">{{ isEn ? 'Developer Quickstart Workbench' : '开发者集成模板工作台' }}</h3>
          <p class="pm-wb-sub">
            {{ isEn ? 'Pick your deployment shape and copy the production-ready TypeScript bootstrap' : '选择你的项目形态，一键复制对应的 TypeScript 启动配置' }}
          </p>
        </div>
        <div class="pm-install-pill">
          <span class="pm-install-prompt" aria-hidden="true">$</span>
          <code>npm install prometheus-sync mqtt tinybase</code>
          <CopyCodeButton
            text="npm install prometheus-sync mqtt tinybase"
            :label="isEn ? 'Copy npm install command' : '复制 npm 安装命令'"
          />
        </div>
      </div>

      <div ref="tablistRef" class="pm-tablist" role="tablist" :aria-label="isEn ? 'Integration blueprints' : '集成模式模板切换'">
        <button
          v-for="(bp, idx) in blueprints"
          :key="bp.id"
          :ref="(el) => { if (el) tabRefs[idx] = el as HTMLButtonElement }"
          type="button"
          role="tab"
          class="pm-tab"
          :id="`wb-tab-${bp.id}`"
          :aria-selected="activeId === bp.id"
          :tabindex="activeId === bp.id ? 0 : -1"
          @click="activeId = bp.id"
          @keydown="onTabKeyDown($event, idx)"
        >
          {{ bp.label }}
        </button>
        <span
          v-if="indicatorStyle.ready"
          class="pm-tab-indicator"
          aria-hidden="true"
          :style="{
            transform: `translateX(${indicatorStyle.left})`,
            width: indicatorStyle.width
          }"
        ></span>
      </div>

      <div
        role="tabpanel"
        :aria-labelledby="`wb-tab-${activeBlueprint.id}`"
        tabindex="0"
        class="pm-tabpanel-outer"
      >
        <Transition name="pm-wb-fade" mode="out-in">
          <div :key="`${activeBlueprint.id}-${isEn ? 'en' : 'zh'}`" class="pm-wb-panel">
            <div class="pm-wb-bar">
              <p class="pm-wb-desc">{{ activeBlueprint.summary }}</p>
            </div>
            <div class="pm-code-frame">
              <div class="pm-code-chrome">
                <div class="pm-code-dots" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <span class="pm-code-filename">{{ activeBlueprint.filename }}</span>
                <CopyCodeButton
                  :text="activeBlueprint.code"
                  :label="isEn ? `Copy ${activeBlueprint.label} template` : `复制 ${activeBlueprint.label} 代码示例`"
                />
              </div>
              <pre class="pm-wb-pre"><code><span
                v-for="(lineTokens, lIdx) in codeLines"
                :key="lIdx"
                class="pm-code-line"
              ><span class="pm-line-no" aria-hidden="true">{{ String(lIdx + 1).padStart(2, ' ') }}</span><span class="pm-line-body"><span
                v-for="(tok, tIdx) in lineTokens"
                :key="tIdx"
                :class="`pm-tok-${tok.kind}`"
              >{{ tok.text }}</span></span></span></code></pre>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-wb-inner {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pm-wb-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.pm-wb-title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-wb-sub {
  margin: 4px 0 0;
  font-size: 0.88rem;
  color: var(--pm-text-muted);
}

.pm-install-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 6px 10px 6px 14px;
  border-radius: 999px;
  background: rgba(3, 4, 7, 0.92);
  border: 1px solid rgba(251, 191, 36, 0.3);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.pm-install-prompt {
  font-family: var(--vp-font-family-mono);
  font-size: 0.84rem;
  font-weight: 700;
  color: var(--pm-gold);
}

.pm-install-pill code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.84rem;
  color: var(--pm-cyan-bright);
}

.pm-tablist {
  position: relative;
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.09);
  scroll-snap-type: inline proximity;
  padding-bottom: 4px;
}

.pm-tab {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  padding: 10px 16px;
  border: none;
  border-radius: 10px 10px 0 0;
  background: transparent;
  color: var(--pm-text-muted);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.16s ease, background-color 0.16s ease;
}

.pm-tab:hover {
  color: var(--pm-text-strong);
  background: rgba(255, 255, 255, 0.03);
}

.pm-tab[aria-selected='true'] {
  color: var(--pm-gold);
}

.pm-tab-indicator {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 2px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--pm-gold), var(--pm-cyan));
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.65);
  pointer-events: none;
  transition:
    transform 0.3s ease-out,
    width 0.3s ease-out;
  transition-timing-function: linear(0, 0.45 18%, 1.05 55%, 0.99 82%, 1);
}

@media (prefers-reduced-motion: reduce) {
  .pm-tab-indicator {
    transition: none;
  }
}

.pm-tab:focus-visible,
.pm-tabpanel-outer:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
  border-radius: 8px;
}

.pm-wb-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pm-wb-desc {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.6;
  color: var(--pm-text-body);
}

.pm-code-frame {
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: var(--pm-code-bg);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.pm-code-chrome {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 14px;
  background: rgba(255, 255, 255, 0.025);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.pm-code-dots {
  display: inline-flex;
  gap: 5px;
}

.pm-code-dots span {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.pm-code-dots span:nth-child(1) {
  background: rgba(251, 113, 133, 0.72);
}
.pm-code-dots span:nth-child(2) {
  background: rgba(251, 191, 36, 0.72);
}
.pm-code-dots span:nth-child(3) {
  background: rgba(52, 211, 153, 0.72);
}

.pm-code-filename {
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--pm-text-muted);
  margin-right: auto;
}

.pm-wb-pre {
  margin: 0;
  padding: 16px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.82rem;
  line-height: 1.62;
  color: var(--pm-code-fg);
}

.pm-code-line {
  display: flex;
  gap: 14px;
}

.pm-line-no {
  user-select: none;
  color: #475569;
  min-width: 22px;
  text-align: right;
}

.pm-line-body {
  white-space: pre;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-wb-fade-enter-active,
  .pm-wb-fade-leave-active {
    transition: opacity 0.18s ease, transform 0.2s ease;
  }
  .pm-wb-fade-enter-from {
    opacity: 0;
    transform: translateY(6px);
  }
  .pm-wb-fade-leave-to {
    opacity: 0;
    transform: translateY(-6px);
  }
}

@media (forced-colors: active) {
  .pm-tab-indicator {
    background: Highlight;
  }
}
</style>
