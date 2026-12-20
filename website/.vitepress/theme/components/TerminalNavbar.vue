<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { copyToClipboard, uniqueStatusMessage } from '../utils/clipboard'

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

const scrolled = ref(false)
const installLabel = ref('npm i')
const statusText = ref('')
let copyTimer: ReturnType<typeof setTimeout> | null = null

function onScroll(): void {
  if (typeof window === 'undefined') return
  scrolled.value = window.scrollY > 10
}

async function copyInstall(): Promise<void> {
  const ok = await copyToClipboard('npm i prometheus-sync')
  if (copyTimer) clearTimeout(copyTimer)
  installLabel.value = ok ? 'copied' : 'failed'
  statusText.value = uniqueStatusMessage(ok ? 'Copied install command' : 'Copy failed')
  copyTimer = setTimeout(() => {
    installLabel.value = 'npm i'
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
      <a :href="withBase('/')" class="prom-brand" aria-label="Prometheus Sync home">
        <span class="prom-brand-prompt" aria-hidden="true">&gt;_</span>
        <span class="prom-brand-name">prometheus</span>
      </a>

      <nav class="prom-nav-links" aria-label="Primary navigation">
        <template v-if="props.mode === 'home'">
          <a
            :href="withBase('/docs')"
            target="_blank"
            rel="noopener noreferrer"
            class="prom-nav-link"
          >
            [docs]
          </a>
          <a href="#workflow" class="prom-nav-link">[workflow]</a>
          <a href="#kernel" class="prom-nav-link">[kernel]</a>
          <a href="#modes" class="prom-nav-link">[modes]</a>
        </template>
        <template v-else>
          <a :href="withBase('/')" class="prom-nav-link">[home]</a>
          <a
            :href="withBase('/docs')"
            class="prom-nav-link is-current"
            aria-current="page"
          >
            [docs]
          </a>
          <button
            type="button"
            class="prom-nav-link prom-nav-link-btn"
            @click="emit('jump-ai-guide')"
          >
            [ai guide]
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
        <template v-if="props.mode === 'home'">
          <a href="#start" class="prom-nav-cta">get started</a>
        </template>
        <template v-else>
          <button
            type="button"
            class="prom-nav-menu-btn"
            aria-label="Toggle API directory"
            @click="emit('toggle-sidebar')"
          >
            [menu]
          </button>
          <span class="prom-nav-copy-wrap">
            <button
              type="button"
              class="prom-nav-cta"
              :aria-label="'Copy npm install command'"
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
  gap: 28px;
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
  gap: 6px;
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.04em;
  white-space: nowrap;
  flex-shrink: 0;
}

.prom-brand-prompt {
  color: var(--accent);
}

.prom-brand-name {
  color: var(--fg);
}

.prom-nav-links {
  display: flex;
  align-items: center;
  gap: 22px;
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
  gap: 10px;
  flex-shrink: 0;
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
    gap: 12px;
    padding-inline: 14px;
  }

  .prom-nav-links {
    gap: 10px;
  }

  /* Keep mobile header comfortably single-line without colliding with the right CTA. */
  .prom-nav:not(.is-docs) .prom-nav-link:nth-child(n + 2) {
    display: none;
  }

  .prom-nav.is-docs .prom-nav-links {
    display: none;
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
</style>
