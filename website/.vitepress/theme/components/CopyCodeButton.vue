<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useIsEn } from '../utils/i18n'

const props = defineProps<{
  text: string
  label: string
}>()

const isEn = useIsEn()
const state = ref<'idle' | 'copied' | 'failed'>('idle')
const announcement = ref('')
let resetTimer: ReturnType<typeof setTimeout> | null = null
let lastAnnouncement = ''

const buttonText = computed(() => {
  if (state.value === 'copied') return isEn.value ? 'Copied' : '已复制'
  if (state.value === 'failed') return isEn.value ? 'Failed' : '复制失败'
  return isEn.value ? 'Copy' : '复制代码'
})

async function handleCopy(): Promise<void> {
  if (!props.text.trim()) return

  let ok = false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(props.text)
      ok = true
    } else {
      throw new Error('Clipboard API unavailable')
    }
  } catch {
    ok = false
  }

  if (resetTimer) clearTimeout(resetTimer)
  state.value = ok ? 'copied' : 'failed'

  let msg = ok ? (isEn.value ? 'Copied' : '已复制') : isEn.value ? 'Copy failed' : '复制失败'
  if (msg === lastAnnouncement) {
    msg += '\u00A0'
  }
  lastAnnouncement = msg
  announcement.value = msg

  resetTimer = setTimeout(() => {
    state.value = 'idle'
    announcement.value = ''
  }, 2000)
}

onBeforeUnmount(() => {
  if (resetTimer) clearTimeout(resetTimer)
})
</script>

<template>
  <span class="pm-copy-wrap">
    <button
      type="button"
      class="pm-copy-btn"
      :data-copied="state === 'copied' ? '' : undefined"
      :data-failed="state === 'failed' ? '' : undefined"
      :aria-label="label"
      @click="handleCopy"
    >
      <span class="pm-copy-icon" aria-hidden="true">
        <svg v-if="state === 'copied'" viewBox="0 0 20 20" width="15" height="15" fill="none">
          <path d="M4.5 10.5L8.2 14.2L15.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg v-else-if="state === 'failed'" viewBox="0 0 20 20" width="15" height="15" fill="none">
          <path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        <svg v-else viewBox="0 0 20 20" width="15" height="15" fill="none">
          <rect x="7" y="7" width="9" height="10" rx="2" stroke="currentColor" stroke-width="1.7" />
          <path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.7" />
        </svg>
      </span>
      <span class="pm-copy-text">{{ buttonText }}</span>
    </button>
    <span class="pm-copy-tip" role="status" :data-visible="announcement ? 'true' : 'false'">
      {{ announcement }}
    </span>
  </span>
</template>

<style scoped>
.pm-copy-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pm-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-inline-size: 32px;
  min-block-size: 32px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--pm-border-strong);
  background: var(--pm-surface-elevated);
  color: var(--pm-text-strong);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(26, 11, 84, 0.08);
  transition:
    border-color 0.16s ease-out,
    background-color 0.16s ease-out,
    color 0.16s ease-out,
    box-shadow 0.16s ease-out,
    scale 0.15s ease-out;
}

.pm-copy-btn:hover {
  border-color: var(--pm-gold);
  background: var(--pm-gold-soft);
  color: var(--pm-gold);
  box-shadow: 0 0 14px rgba(28, 78, 255, 0.18);
}

.pm-copy-btn:active {
  scale: 0.96;
}

.pm-copy-btn:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
}

.pm-copy-btn[data-copied] {
  border-color: var(--pm-ok);
  background: var(--pm-ok-bg);
  color: var(--pm-ok);
  box-shadow: 0 0 16px rgba(52, 211, 153, 0.22);
}

.pm-copy-btn[data-failed] {
  border-color: var(--pm-danger);
  background: var(--pm-danger-bg);
  color: var(--pm-danger);
}

.pm-copy-icon {
  display: inline-flex;
  align-items: center;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-copy-btn[data-copied] .pm-copy-icon {
    animation: pm-copy-pop 280ms ease-out both;
    animation-timing-function: linear(0, 0.45 15%, 1.15 45%, 0.96 72%, 1);
  }
}

@keyframes pm-copy-pop {
  from {
    scale: 0.65;
    opacity: 0.5;
  }
  to {
    scale: 1;
    opacity: 1;
  }
}

.pm-copy-tip {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--pm-ok);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease;
}

.pm-copy-tip[data-visible='true'] {
  opacity: 1;
}

@media (forced-colors: active) {
  .pm-copy-btn {
    border: 2px solid ButtonText;
    background: ButtonFace;
    color: ButtonText;
  }
}
</style>
