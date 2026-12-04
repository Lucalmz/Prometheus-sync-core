<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'

const props = defineProps<{
  text: string
  label: string
}>()

const state = ref<'idle' | 'copied' | 'failed'>('idle')
const announcement = ref('')
let resetTimer: ReturnType<typeof setTimeout> | null = null
let lastAnnouncement = ''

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

  let msg = ok ? '已复制' : '复制失败'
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
        <svg v-if="state === 'copied'" viewBox="0 0 20 20" width="16" height="16" fill="none">
          <path d="M4.5 10.5L8.2 14.2L15.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <svg v-else-if="state === 'failed'" viewBox="0 0 20 20" width="16" height="16" fill="none">
          <path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        <svg v-else viewBox="0 0 20 20" width="16" height="16" fill="none">
          <rect x="7" y="7" width="9" height="10" rx="2" stroke="currentColor" stroke-width="1.7" />
          <path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.7" />
        </svg>
      </span>
      <span class="pm-copy-text">{{ state === 'copied' ? '已复制' : state === 'failed' ? '复制失败' : '复制代码' }}</span>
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
  border-radius: 8px;
  border: 1px solid var(--pm-border-strong);
  background: var(--pm-surface-elevated);
  color: var(--pm-text-strong);
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
}

.pm-copy-btn:hover {
  border-color: var(--vp-c-brand-1);
}

.pm-copy-btn:focus-visible {
  outline: 3px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.pm-copy-btn[data-copied] {
  border-color: var(--pm-ok);
  color: var(--pm-ok);
}

.pm-copy-btn[data-failed] {
  border-color: var(--pm-danger);
  color: var(--pm-danger);
}

.pm-copy-icon {
  display: inline-flex;
  align-items: center;
}

.pm-copy-tip {
  font-size: 0.78rem;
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
