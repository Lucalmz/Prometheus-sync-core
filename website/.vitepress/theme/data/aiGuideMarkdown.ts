import rawAiGuide from '../../../public/prometheus-sync-ai-guide.md?raw'

export const AI_GUIDE_FILENAME = 'prometheus-sync-ai-guide.md'
export const AI_GUIDE_DOWNLOAD_PATH = '/prometheus-sync-ai-guide.md'
export const AI_GUIDE_MARKDOWN: string = rawAiGuide.trim()

export const AI_GUIDE_STATS = {
  lines: AI_GUIDE_MARKDOWN.split(/\r?\n/).length,
  bytes: AI_GUIDE_MARKDOWN.length
}
