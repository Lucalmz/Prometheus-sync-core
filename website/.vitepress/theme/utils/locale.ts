import { computed, ref } from 'vue'

export type PrometheusLocale = 'en' | 'zh'

export const PROMETHEUS_LOCALE_KEY = 'prometheus-locale'

const activeLocale = ref<PrometheusLocale>('en')

function isValidLocale(value: unknown): value is PrometheusLocale {
  return value === 'en' || value === 'zh'
}

function applyLocaleToDom(locale: PrometheusLocale): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.locale = locale
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en-US'
}

export function usePrometheusLocale() {
  const isZh = computed(() => activeLocale.value === 'zh')

  function initLocale(): void {
    if (typeof window === 'undefined') return
    let resolved: PrometheusLocale = 'en'
    try {
      const fromDom = document.documentElement.dataset.locale
      const stored = window.localStorage.getItem(PROMETHEUS_LOCALE_KEY)
      if (isValidLocale(stored)) {
        resolved = stored
      } else if (isValidLocale(fromDom)) {
        resolved = fromDom
      }
    } catch {
      // Ignore storage access errors in restricted browsing modes.
    }
    activeLocale.value = resolved
    applyLocaleToDom(resolved)
  }

  function setLocale(locale: PrometheusLocale): void {
    activeLocale.value = locale
    applyLocaleToDom(locale)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PROMETHEUS_LOCALE_KEY, locale)
      } catch {
        // Ignore storage write errors.
      }
    }
  }

  function toggleLocale(): void {
    setLocale(activeLocale.value === 'en' ? 'zh' : 'en')
  }

  // Sync language selection across browser tabs so switching on Home updates an open Docs tab.
  function bindCrossTabLocaleSync(): () => void {
    if (typeof window === 'undefined') return () => {}
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PROMETHEUS_LOCALE_KEY) return
      if (isValidLocale(event.newValue)) {
        activeLocale.value = event.newValue
        applyLocaleToDom(event.newValue)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }

  return {
    locale: activeLocale,
    isZh,
    initLocale,
    setLocale,
    toggleLocale,
    bindCrossTabLocaleSync
  }
}
