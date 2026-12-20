<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { copyToClipboard, uniqueStatusMessage } from '../utils/clipboard'
import { usePrometheusLocale } from '../utils/locale'
import PrometheusLogo from './PrometheusLogo.vue'

const props = withDefaults(
  defineProps<{
    mode?: 'home' | 'docs'
  }>(),
  { mode: 'home' }
)

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void
  (e: 'jump-ai-guide'): void
}>()

const { isZh, toggleLocale } = usePrometheusLocale()

const scrolled = ref(false)
const copiedState = ref<'idle' | 'ok' | 'fail'>('idle')
const statusText = ref('')
let copyTimer: ReturnType<typeof setTimeout> | null = null

const installLabel = computed(() => {
  if (copiedState.value === 'ok') return isZh.value ? '已复制' : 'copied'
  if (copiedState.value === 'fail') return isZh.value ? '失败' : 'failed'
  return 'npm i'
})

function onScroll(): void {
  if (typeof window === 'undefined') return
  scrolled.value = window.scrollY > 10
}

async function copyInstall(): Promise<void> {
  const ok = await copyToClipboard('npm i prometheus-sync')
  if (copyTimer) clearTimeout(copyTimer)
  copiedState.value = ok ? 'ok' : 'fail'
  statusText.value = uniqueStatusMessage(
    ok ? (isZh.value ? '已复制安装命令' : 'Copied install command') : isZh.value ? '复制失败' : 'Copy failed'
  )
  copyTimer = setTimeout(() => {
    copiedState.value = 'idle'
    statusText.value = ''
  }, 1600)
}

onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
})

onUnmounted(() => {
  window.removeEventListener('scroll', onScroll)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <header class="prom-nav" :class="{ 'is-scrolled': scrolled, 'is-docs': props.mode === 'docs' }">
    <div class="prom-nav-inner">
      <a
        :href="withBase('/')"
        class="prom-brand"
        :aria-label="isZh ? 'Prometheus Sync 首页' : 'Prometheus Sync home'"
      >
        <PrometheusLogo class="prom-brand-mark" :size="22" />
        <span class="prom-brand-name">prometheus</span>
      </a>

      <nav class="prom-nav-links" :aria-label="isZh ? '主导航' : 'Primary navigation'">
        <template v-if="props.mode === 'home'">
          <a
            :href="withBase('/docs')"
            target="_blank"
            rel="noopener noreferrer"
            class="prom-nav-link"
          >
            {{ isZh ? '[文档]' : '[docs]' }}
          </a>
          <a href="#workflow" class="prom-nav-link">{{ isZh ? '[工作流]' : '[workflow]' }}</a>
          <a href="#kernel" class="prom-nav-link">{{ isZh ? '[内核]' : '[kernel]' }}</a>
          <a href="#modes" class="prom-nav-link">{{ isZh ? '[模式]' : '[modes]' }}</a>
        </template>
        <template v-else>
          <a :href="withBase('/')" class="prom-nav-link">{{ isZh ? '[首页]' : '[home]' }}</a>
          <a
            :href="withBase('/docs')"
            class="prom-nav-link is-current"
            aria-current="page"
          >
            {{ isZh ? '[文档]' : '[docs]' }}
          </a>
          <button
            type="button"
            class="prom-nav-link prom-nav-link-btn"
            @click="emit('jump-ai-guide')"
          >
            {{ isZh ? '[AI 指南]' : '[ai guide]' }}
          </button>
          <a
            href="https://github.com/Lucalmz/Prometheus-sync-core"
            target="_blank"
            rel="noopener noreferrer"
            class="prom-nav-link"
          >
            [github]
          </a>
        </template>
      </nav>

      <div class="prom-nav-actions">
        <button
          type="button"
          class="prom-lang-btn"
          :aria-label="isZh ? '切换为英文' : 'Switch language to Chinese'"
          @click="toggleLocale"
        >
          <span class="prom-lang-full">
            <span :class="{ 'is-active': !isZh }">EN</span>
            <span class="prom-lang-sep" aria-hidden="true">/</span>
            <span :class="{ 'is-active': isZh }">中</span>
          </span>
          <span class="prom-lang-compact">{{ isZh ? 'EN' : '中' }}</span>
        </button>

        <template v-if="props.mode === 'home'">
          <a href="#start" class="prom-nav-cta">{{ isZh ? '快速开始' : 'get started' }}</a>
        </template>
        <template v-else>
          <button
            type="button"
            class="prom-nav-menu-btn"
            :aria-label="isZh ? '打开 API 目录' : 'Toggle API directory'"
            @click="emit('toggle-sidebar')"
          >
            {{ isZh ? '[目录]' : '[menu]' }}
          </button>
          <span class="prom-nav-copy-wrap">
            <button
              type="button"
              class="prom-nav-cta"
              :aria-label="isZh ? '复制 npm 安装命令' : 'Copy npm install command'"
              @click="copyInstall"
            >
              {{ installLabel }}
            </button>
            <span class="sr-only" role="status">{{ statusText }}</span>
          </span>
        </template>
      </div>
    </div>
  </header>
</template>

<style scoped>
.prom-nav {
  position: fixed;
  inset-inline: 0;
  top: 0;
  z-index: 50;
  height: 56px;
  border-bottom: 1px solid transparent;
  background-color: transparent;
  transition: background-color 200ms ease, border-color 200ms ease;
}

.prom-nav.is-scrolled,
.prom-nav.is-docs {
  border-bottom-color: var(--line);
  background-color: var(--nav-bg);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}

.prom-nav-inner {
  display: flex;
  align-items: center;
  gap: 24px;
  height: 100%;
  max-width: var(--container-max);
  margin-inline: auto;
  padding-inline: 20px;
}

.prom-nav.is-docs .prom-nav-inner {
  max-width: 1400px;
}

@media (min-width: 1024px) {
  .prom-nav-inner {
    padding-inline: 32px;
  }
}

.prom-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.04em;
  white-space: nowrap;
  flex-shrink: 0;
}

.prom-brand-mark {
  width: 22px;
  height: 22px;
}

@media (prefers-reduced-motion: no-preference) {
  .prom-brand:hover .prom-brand-mark :deep(.prom-logo-core) {
    transform: scale(1.08);
  }
}

.prom-brand-name {
  color: var(--fg);
}

.prom-nav-links {
  display: flex;
  align-items: center;
  gap: 20px;
  min-width: 0;
}

.prom-nav-link {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--muted);
  white-space: nowrap;
  transition: color 160ms ease;
}

.prom-nav-link-btn {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.prom-nav-link:hover,
.prom-nav-link.is-current {
  color: var(--accent);
}

.prom-nav-actions {
  margin-inline-start: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.prom-lang-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 10px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.1;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 160ms ease, color 160ms ease;
}

.prom-lang-btn:hover {
  border-color: var(--accent);
  color: var(--fg);
}

.prom-lang-full {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.prom-lang-full .is-active {
  color: var(--accent);
  font-weight: 600;
}

.prom-lang-sep {
  opacity: 0.45;
}

.prom-lang-compact {
  display: none;
  color: var(--accent);
  font-weight: 500;
}

.prom-nav-copy-wrap {
  position: relative;
}

.prom-nav-cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 14px;
  border: 1px solid var(--accent);
  background: transparent;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 160ms ease, color 160ms ease;
}

.prom-nav-cta:hover {
  background: var(--accent);
  color: var(--bg);
}

.prom-nav-menu-btn {
  display: none;
  padding: 6px 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.1;
  cursor: pointer;
  transition: border-color 160ms ease, color 160ms ease;
}

.prom-nav-menu-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}

@media (max-width: 960px) {
  .prom-nav.is-docs .prom-nav-menu-btn {
    display: inline-flex;
  }
}

@media (max-width: 720px) {
  .prom-nav-inner {
    gap: 10px;
    padding-inline: 14px;
  }

  .prom-nav-links {
    gap: 8px;
  }

  /* Keep mobile header cleanly single-line with zero collision next to lang toggle + CTA. */
  .prom-nav:not(.is-docs) .prom-nav-link:nth-child(n + 2) {
    display: none;
  }

  .prom-nav.is-docs .prom-nav-links {
    display: none;
  }

  .prom-lang-full {
    display: none;
  }

  .prom-lang-compact {
    display: inline;
  }

  .prom-lang-btn {
    padding: 5px 8px;
    font-size: 11px;
  }

  .prom-nav-cta {
    padding: 5px 10px;
    font-size: 11px;
  }

  .prom-nav-menu-btn {
    padding: 5px 8px;
    font-size: 11px;
  }
}

@media (max-width: 400px) {
  .prom-brand {
    font-size: 12.5px;
    gap: 5px;
  }

  .prom-brand-mark {
    width: 18px;
    height: 18px;
  }

  .prom-nav:not(.is-docs) .prom-nav-link {
    font-size: 11.5px;
  }

  .prom-nav-cta {
    padding: 5px 8px;
  }
}
</style>
