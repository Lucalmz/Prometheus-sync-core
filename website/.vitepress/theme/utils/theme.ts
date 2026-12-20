import { ref } from 'vue'
import { buildFaviconDataUri } from './logo'

export type PrometheusThemeId = 'amber' | 'phosphor' | 'ice' | 'magenta' | 'mono' | 'paper'

export interface PrometheusThemeOption {
  id: PrometheusThemeId
  label: string
  swatch: string
  borderSwatch?: string
}

export const PROMETHEUS_THEME_KEY = 'prometheus-theme'

export const PROMETHEUS_THEMES: PrometheusThemeOption[] = [
  { id: 'amber', label: 'Amber', swatch: '#ffb547' },
  { id: 'phosphor', label: 'Phosphor', swatch: '#7dff9a' },
  { id: 'ice', label: 'Ice', swatch: '#6cc8ff' },
  { id: 'magenta', label: 'Magenta', swatch: '#ff5fd2' },
  { id: 'mono', label: 'Mono', swatch: '#f5f5f5' },
  { id: 'paper', label: 'Paper', swatch: '#ecebe4', borderSwatch: '#666459' }
]

const VALID_THEME_IDS = new Set<PrometheusThemeId>(PROMETHEUS_THEMES.map((t) => t.id))

const activeTheme = ref<PrometheusThemeId>('amber')

function isValidTheme(value: unknown): value is PrometheusThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as PrometheusThemeId)
}

function applyThemeToDom(theme: PrometheusThemeId): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) {
    const bgMap: Record<PrometheusThemeId, string> = {
      amber: '#0b0805',
      phosphor: '#070907',
      ice: '#05080c',
      magenta: '#0a060b',
      mono: '#0a0a0a',
      paper: '#ecebe4'
    }
    meta.content = bgMap[theme]
  }
  // Keep browser tab icon synchronized with the active terminal palette across Home and Docs.
  let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!iconLink) {
    iconLink = document.createElement('link')
    iconLink.rel = 'icon'
    document.head.appendChild(iconLink)
  }
  iconLink.type = 'image/svg+xml'
  iconLink.href = buildFaviconDataUri(theme)
}

export function usePrometheusTheme() {
  function initTheme(): void {
    if (typeof window === 'undefined') return
    let resolved: PrometheusThemeId = 'amber'
    try {
      const fromDom = document.documentElement.dataset.theme
      const stored = window.localStorage.getItem(PROMETHEUS_THEME_KEY)
      if (isValidTheme(stored)) {
        resolved = stored
      } else if (isValidTheme(fromDom)) {
        resolved = fromDom
      }
    } catch {
      // Ignore storage failures in restricted browsing modes.
    }
    activeTheme.value = resolved
    applyThemeToDom(resolved)
  }

  function setTheme(theme: PrometheusThemeId): void {
    activeTheme.value = theme
    applyThemeToDom(theme)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PROMETHEUS_THEME_KEY, theme)
      } catch {
        // Ignore storage write failures.
      }
    }
  }

  // Sync palette changes across browser tabs so switching theme on Home also updates Docs.
  function bindCrossTabSync(): () => void {
    if (typeof window === 'undefined') return () => {}
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PROMETHEUS_THEME_KEY) return
      if (isValidTheme(event.newValue)) {
        activeTheme.value = event.newValue
        applyThemeToDom(event.newValue)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }

  return {
    activeTheme,
    themes: PROMETHEUS_THEMES,
    initTheme,
    setTheme,
    bindCrossTabSync
  }
}
