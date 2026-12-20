let lastAnnouncedMessage = ''

// Track repeated screen-reader announcements with a trailing non-breaking space so
// VoiceOver announces consecutive "Copied" events instead of suppressing duplicates.
export function uniqueStatusMessage(message: string): string {
  let out = message
  if (out === lastAnnouncedMessage) {
    out += '\u00A0'
  }
  lastAnnouncedMessage = out
  return out
}

function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.cssText = 'position:fixed;inset-block-start:0;inset-inline-start:0;opacity:0;pointer-events:none;'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
    previousFocus?.focus({ preventScroll: true })
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return legacyCopyText(text)
    }
  }
  return legacyCopyText(text)
}
