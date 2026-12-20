<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { useIsEn, useLocalePath } from '../utils/i18n'

const { isDark } = useData()
const isEn = useIsEn()
const localePath = useLocalePath()

const scrolled = ref(false)
const mobileOpen = ref(false)
let rafPending = false

const navLinks = computed(() =>
  isEn.value
    ? [
        { label: 'Features', href: '#features' },
        { label: 'Guide', href: localePath('/guide/getting-started') },
        { label: 'Architecture', href: localePath('/architecture/overview') },
        { label: 'API Docs', href: localePath('/api') }
      ]
    : [
        { label: '核心特性', href: '#features' },
        { label: '快速上手', href: localePath('/guide/getting-started') },
        { label: '原理解析', href: localePath('/architecture/overview') },
        { label: 'API 文档', href: localePath('/api') }
      ]
)

function updateScrolled(): void {
  rafPending = false
  scrolled.value = window.scrollY > 40
}

function onScroll(): void {
  if (rafPending) return
  rafPending = true
  window.requestAnimationFrame(updateScrolled)
}

function openSearch(): void {
  const trigger = document.querySelector<HTMLButtonElement>('#local-search button, .VPNavBarSearch button')
  if (trigger) {
    trigger.click()
    return
  }
  const event = new KeyboardEvent('keydown', {
    key: 'k',
    ctrlKey: true,
    metaKey: navigator.platform.toLowerCase().includes('mac'),
    bubbles: true
  })
  window.dispatchEvent(event)
}

function toggleTheme(): void {
  isDark.value = !isDark.value
}

onMounted(() => {
  if (typeof window === 'undefined') return
  updateScrolled()
  window.addEventListener('scroll', onScroll, { passive: true })
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('scroll', onScroll)
  }
})
</script>

<template>
  <header class="nexa-navbar-wrap">
    <nav
      class="nexa-nav-capsule"
      :class="{ 'is-scrolled': scrolled }"
      :aria-label="isEn ? 'Primary Navigation' : '主导航'"
    >
      <div class="nexa-nav-row" :class="{ 'is-scrolled': scrolled }">
        <!-- Brand Logo & Wordmark -->
        <a :href="localePath('/')" class="nexa-brand">
          <svg class="nexa-brand-svg" width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="nexa-nav-logo" x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
                <stop stop-color="#1c4eff" />
                <stop offset="0.52" stop-color="#ac24ff" />
                <stop offset="1" stop-color="#fe881b" />
              </linearGradient>
            </defs>
            <circle cx="14" cy="14" r="10.5" stroke="url(#nexa-nav-logo)" stroke-width="2.5" />
            <circle cx="14" cy="14" r="3.2" fill="url(#nexa-nav-logo)" />
          </svg>
          <span class="nexa-brand-text">Prometheus Sync</span>
        </a>

        <!-- Desktop Center Links -->
        <div class="nexa-nav-links" :class="{ 'is-scrolled': scrolled }">
          <a
            v-for="link in navLinks"
            :key="link.label"
            :href="link.href"
            class="nexa-nav-link"
            :class="{ 'is-scrolled': scrolled }"
          >
            {{ link.label }}
          </a>
        </div>

        <!-- Right Utility Actions -->
        <div class="nexa-nav-actions">
          <button
            type="button"
            class="nexa-icon-btn"
            :aria-label="isEn ? 'Search documentation' : '搜索文档'"
            :title="isEn ? 'Search (Ctrl+K)' : '搜索文档 (Ctrl+K)'"
            @click="openSearch"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </button>

          <a
            class="nexa-lang-btn"
            :href="isEn ? withBase('/') : withBase('/en/')"
            :aria-label="isEn ? '切换到简体中文版' : 'Switch to English'"
          >
            {{ isEn ? '中文' : 'EN' }}
          </a>

          <!-- Render both icons and switch via CSS (.dark) so SSR HTML matches client hydration 1:1 -->
          <button
            type="button"
            class="nexa-icon-btn nexa-theme-btn"
            :aria-label="isEn ? 'Toggle color theme' : '切换深浅色主题'"
            @click="toggleTheme"
          >
            <svg class="nexa-theme-sun" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
            <svg class="nexa-theme-moon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
          </button>

          <a :href="localePath('/guide/getting-started')" class="nexa-cta-btn nexa-desktop-cta">
            <span class="nexa-cta-btn-inner nexa-nav-cta-inner">
              {{ isEn ? 'Get Started' : '开始使用' }}
            </span>
          </a>

          <button
            type="button"
            class="nexa-icon-btn nexa-mobile-menu-btn"
            :aria-label="mobileOpen ? (isEn ? 'Close menu' : '关闭菜单') : isEn ? 'Open menu' : '打开菜单'"
            :aria-expanded="mobileOpen"
            aria-controls="nexa-mobile-menu"
            @click="mobileOpen = !mobileOpen"
          >
            <svg v-if="mobileOpen" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
            <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="4" x2="20" y1="7" y2="7" />
              <line x1="4" x2="20" y1="12" y2="12" />
              <line x1="4" x2="20" y1="17" y2="17" />
            </svg>
          </button>
        </div>
      </div>

      <!-- Mobile Dropdown Drawer -->
      <div v-if="mobileOpen" id="nexa-mobile-menu" class="nexa-mobile-drawer">
        <a
          v-for="link in navLinks"
          :key="link.label"
          :href="link.href"
          class="nexa-mobile-link"
          @click="mobileOpen = false"
        >
          {{ link.label }}
        </a>
        <div class="nexa-mobile-footer">
          <a
            class="nexa-mobile-lang-btn"
            :href="isEn ? withBase('/') : withBase('/en/')"
            @click="mobileOpen = false"
          >
            {{ isEn ? '简体中文' : 'English' }}
          </a>
          <a :href="localePath('/guide/getting-started')" class="nexa-cta-btn nexa-mobile-cta" @click="mobileOpen = false">
            <span class="nexa-cta-btn-inner nexa-nav-cta-inner">
              {{ isEn ? 'Get Started' : '开始使用' }}
            </span>
          </a>
        </div>
      </div>
    </nav>
  </header>
</template>

<style scoped>
.nexa-navbar-wrap {
  position: fixed;
  inset-inline: 0;
  inset-block-start: 16px;
  z-index: 50;
  display: flex;
  justify-content: center;
  padding-inline: 16px;
  box-sizing: border-box;
  pointer-events: none;
}

/* Exact NexaCore 500ms ease-in-out synchronized capsule shrink */
.nexa-nav-capsule {
  pointer-events: auto;
  box-sizing: border-box;
  width: 100%;
  max-width: 1152px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid rgba(26, 11, 84, 0.08);
  box-shadow:
    0 10px 30px rgba(26, 11, 84, 0.1),
    0 2px 8px rgba(26, 11, 84, 0.05);
  backdrop-filter: blur(20px) saturate(140%);
  -webkit-backdrop-filter: blur(20px) saturate(140%);
  transition:
    max-width 500ms cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 500ms cubic-bezier(0.4, 0, 0.2, 1),
    background-color 250ms ease,
    border-color 250ms ease;
}

.dark .nexa-nav-capsule {
  background: rgba(16, 11, 36, 0.88);
  border-color: rgba(189, 174, 231, 0.16);
  box-shadow:
    0 14px 36px rgba(0, 0, 0, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.nexa-nav-capsule.is-scrolled {
  max-width: 780px;
  box-shadow:
    0 16px 40px rgba(26, 11, 84, 0.16),
    0 3px 10px rgba(26, 11, 84, 0.08);
}

.dark .nexa-nav-capsule.is-scrolled {
  box-shadow:
    0 18px 44px rgba(0, 0, 0, 0.62),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
}

.nexa-nav-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px 6px 14px;
  transition: padding 500ms cubic-bezier(0.4, 0, 0.2, 1);
}

@media (min-width: 640px) {
  .nexa-nav-row {
    gap: 16px;
    padding: 6px 8px 6px 20px;
  }

  .nexa-nav-row.is-scrolled {
    padding-inline-start: 16px;
  }
}

.nexa-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  text-decoration: none;
  flex-shrink: 1;
}

.nexa-brand-svg {
  flex-shrink: 0;
}

.nexa-brand-text {
  font-size: 1.05rem;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--vp-c-text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (min-width: 640px) {
  .nexa-brand-text {
    font-size: 1.2rem;
  }
}

.nexa-nav-links {
  display: none;
  align-items: center;
  gap: 4px;
  transition: gap 500ms cubic-bezier(0.4, 0, 0.2, 1);
}

.nexa-nav-links.is-scrolled {
  gap: 0px;
}

.nexa-nav-link {
  padding: 8px 16px;
  border-radius: 12px;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--vp-c-text-1);
  text-decoration: none;
  white-space: nowrap;
  transition:
    padding 500ms cubic-bezier(0.4, 0, 0.2, 1),
    background-color 180ms ease,
    color 180ms ease;
}

.nexa-nav-link.is-scrolled {
  padding: 6px 10px;
}

.nexa-nav-link:hover {
  background-color: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.nexa-nav-link:focus-visible {
  outline: 2px solid var(--nexa-blue);
  outline-offset: 2px;
}

.nexa-nav-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

@media (min-width: 640px) {
  .nexa-nav-actions {
    gap: 6px;
  }
}

.nexa-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 11px;
  border: none;
  background: transparent;
  color: var(--vp-c-text-1);
  cursor: pointer;
  transition: background-color 180ms ease, color 180ms ease;
}

@media (min-width: 640px) {
  .nexa-icon-btn {
    width: 38px;
    height: 38px;
  }
}

.nexa-icon-btn:hover {
  background-color: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.nexa-icon-btn:focus-visible {
  outline: 2px solid var(--nexa-blue);
  outline-offset: 2px;
}

/* Theme icon visibility rules live in global style.css so Vue scoped CSS never rewrites .dark */

/* Keep top-bar language toggle visible from tablet upward; inside drawer on mobile (<640px) */
.nexa-lang-btn {
  display: none;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding-inline: 10px;
  border-radius: 10px;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--vp-c-text-2);
  text-decoration: none;
  transition: background-color 180ms ease, color 180ms ease;
}

@media (min-width: 640px) {
  .nexa-lang-btn {
    display: inline-flex;
  }
}

.nexa-lang-btn:hover {
  background-color: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.nexa-desktop-cta {
  display: none;
}

.nexa-nav-cta-inner {
  padding: 9px 20px;
  font-size: 0.875rem;
  white-space: nowrap;
}

.nexa-mobile-drawer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 14px 14px;
  border-top: 1px solid var(--vp-c-divider);
}

.nexa-mobile-link {
  display: block;
  padding: 10px 12px;
  border-radius: 11px;
  text-align: center;
  font-size: 0.92rem;
  font-weight: 500;
  color: var(--vp-c-text-1);
  text-decoration: none;
  transition: background-color 160ms ease, color 160ms ease;
}

.nexa-mobile-link:hover {
  background-color: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}

.nexa-mobile-footer {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.nexa-mobile-lang-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  padding-inline: 14px;
  border-radius: 12px;
  border: 1px solid var(--vp-c-border);
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--vp-c-text-1);
  text-decoration: none;
  white-space: nowrap;
}

.nexa-mobile-cta {
  flex: 1;
}

@media (min-width: 860px) {
  .nexa-nav-links {
    display: flex;
  }

  .nexa-desktop-cta {
    display: inline-flex;
  }

  .nexa-mobile-menu-btn,
  .nexa-mobile-drawer {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nexa-nav-capsule,
  .nexa-nav-row,
  .nexa-nav-links,
  .nexa-nav-link {
    transition: none;
  }
}
</style>
