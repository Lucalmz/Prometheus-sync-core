<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import CopyCodeButton from './CopyCodeButton.vue'

interface Blueprint {
  id: string
  label: string
  summary: string
  code: string
}

const blueprints: Blueprint[] = [
  {
    id: 'pwa',
    label: '1. 零后端纯前端 / PWA',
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

const activeId = ref<string>(blueprints[0].id)
const tabRefs = ref<HTMLButtonElement[]>([])

const activeBlueprint = computed<Blueprint>(
  () => blueprints.find((b) => b.id === activeId.value) ?? blueprints[0]
)

function onTabKeyDown(event: KeyboardEvent, index: number): void {
  let nextIdx = index
  if (event.key === 'ArrowRight') nextIdx = (index + 1) % blueprints.length
  else if (event.key === 'ArrowLeft') nextIdx = (index - 1 + blueprints.length) % blueprints.length
  else if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = blueprints.length - 1
  else return

  event.preventDefault()
  activeId.value = blueprints[nextIdx].id
  nextTick(() => {
    tabRefs.value[nextIdx]?.focus()
    tabRefs.value[nextIdx]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
</script>

<template>
  <div class="pm-wb-shell pm-card">
    <div class="pm-wb-top">
      <div>
        <h3 class="pm-wb-title">开发者集成模板工作台</h3>
        <p class="pm-wb-sub">选择你的项目形态，一键复制对应的 TypeScript 启动配置</p>
      </div>
      <div class="pm-install-pill">
        <code>npm install prometheus-sync mqtt tinybase</code>
        <CopyCodeButton text="npm install prometheus-sync mqtt tinybase" label="复制 npm 安装命令" />
      </div>
    </div>

    <div class="pm-tablist" role="tablist" aria-label="集成模式模板切换">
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
    </div>

    <div
      role="tabpanel"
      :aria-labelledby="`wb-tab-${activeBlueprint.id}`"
      tabindex="0"
      class="pm-tabpanel-outer"
    >
      <div class="pm-wb-panel">
        <div class="pm-wb-bar">
          <p class="pm-wb-desc">{{ activeBlueprint.summary }}</p>
          <CopyCodeButton
            :text="activeBlueprint.code"
            :label="`复制 ${activeBlueprint.label} 代码示例`"
          />
        </div>
        <pre class="pm-wb-pre"><code>{{ activeBlueprint.code }}</code></pre>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm-wb-shell {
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
  font-size: 1.12rem;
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
  padding: 6px 10px;
  border-radius: 10px;
  background: var(--pm-surface);
  border: 1px solid var(--pm-border);
}

.pm-install-pill code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.84rem;
  color: var(--pm-text-strong);
}

.pm-tablist {
  display: flex;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 4px;
  border-bottom: 1px solid var(--pm-border);
  scroll-snap-type: inline proximity;
  padding-bottom: 2px;
}

.pm-tab {
  position: relative;
  flex: none;
  scroll-snap-align: start;
  padding: 10px 16px;
  border: none;
  background: transparent;
  color: var(--pm-text-muted);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pm-tab[aria-selected='true'] {
  color: var(--vp-c-brand-2);
}

.dark .pm-tab[aria-selected='true'] {
  color: var(--vp-c-brand-1);
}

.pm-tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 8px -2px 8px;
  border-block-end: 3px solid var(--vp-c-brand-1);
}

.pm-tab:focus-visible,
.pm-tabpanel-outer:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
  border-radius: 8px;
}

.pm-wb-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pm-wb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.pm-wb-desc {
  margin: 0;
  font-size: 0.9rem;
  color: var(--pm-text-strong);
}

.pm-wb-pre {
  margin: 0;
  padding: 16px;
  border-radius: 12px;
  overflow-x: auto;
  background: var(--pm-code-bg);
  color: var(--pm-code-fg);
  border: 1px solid var(--pm-border-strong);
  font-family: var(--vp-font-family-mono);
  font-size: 0.82rem;
  line-height: 1.55;
}

@media (forced-colors: active) {
  .pm-tab[aria-selected='true']::after {
    border-block-end-color: Highlight;
  }
}
</style>
