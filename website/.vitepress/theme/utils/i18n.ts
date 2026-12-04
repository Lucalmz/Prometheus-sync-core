import { computed, type ComputedRef } from 'vue'
import { useData, withBase } from 'vitepress'

/**
 * Returns a reactive boolean indicating whether the active VitePress locale is English.
 */
export function useIsEn(): ComputedRef<boolean> {
  const { lang } = useData()
  return computed(() => lang.value.toLowerCase().startsWith('en'))
}

/**
 * Resolves an internal route path respecting the active locale (/en prefix for English)
 * and VitePress base path.
 */
export function useLocalePath() {
  const isEn = useIsEn()
  return (path: string): string => {
    const normalized = path.startsWith('/') ? path : `/${path}`
    const localized = isEn.value
      ? normalized === '/'
        ? '/en/'
        : `/en${normalized}`
      : normalized
    return withBase(localized)
  }
}
