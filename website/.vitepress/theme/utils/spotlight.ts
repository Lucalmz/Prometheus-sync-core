import { onBeforeUnmount, onMounted, type Ref } from 'vue'

/**
 * Tracks pointer coordinates inside a card as percentage CSS custom properties
 * (--mouse-x, --mouse-y) for GPU-composited radial spotlight masks.
 * SSR-safe: binds DOM listeners and ResizeObserver only inside onMounted.
 */
export function useCardSpotlight(targetRef: Ref<HTMLElement | null>): void {
  let rect: DOMRect | null = null
  let resizeObserver: ResizeObserver | null = null
  let rafId: number | null = null
  let pendingX = 50
  let pendingY = 50

  function refreshRect(): void {
    if (targetRef.value) {
      rect = targetRef.value.getBoundingClientRect()
    }
  }

  function flushCoords(): void {
    rafId = null
    if (!targetRef.value) return
    targetRef.value.style.setProperty('--mouse-x', `${pendingX.toFixed(2)}%`)
    targetRef.value.style.setProperty('--mouse-y', `${pendingY.toFixed(2)}%`)
  }

  function onPointerEnter(): void {
    refreshRect()
  }

  function onPointerMove(event: PointerEvent): void {
    const el = targetRef.value
    if (!el) return
    if (!rect || rect.width === 0 || rect.height === 0) {
      refreshRect()
    }
    if (!rect || rect.width === 0 || rect.height === 0) return

    pendingX = ((event.clientX - rect.left) / rect.width) * 100
    pendingY = ((event.clientY - rect.top) / rect.height) * 100

    if (rafId === null) {
      rafId = window.requestAnimationFrame(flushCoords)
    }
  }

  onMounted(() => {
    const el = targetRef.value
    if (!el) return

    refreshRect()
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        refreshRect()
      })
      resizeObserver.observe(el)
    }

    el.addEventListener('pointerenter', onPointerEnter, { passive: true })
    el.addEventListener('pointermove', onPointerMove, { passive: true })
  })

  onBeforeUnmount(() => {
    const el = targetRef.value
    if (el) {
      el.removeEventListener('pointerenter', onPointerEnter)
      el.removeEventListener('pointermove', onPointerMove)
    }
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
  })
}
