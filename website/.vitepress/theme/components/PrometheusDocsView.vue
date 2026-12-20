<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import TerminalNavbar from './TerminalNavbar.vue'
import {
  DOC_PAGES,
  findLocalizedDocPage,
  getDocGroups,
  type DocGroup
} from '../data/apiDocsData'
import {
  AI_GUIDE_DOWNLOAD_PATH,
  AI_GUIDE_FILENAME,
  AI_GUIDE_MARKDOWN,
  AI_GUIDE_STATS
} from '../data/aiGuideMarkdown'
import { copyToClipboard, uniqueStatusMessage } from '../utils/clipboard'
import { usePrometheusLocale } from '../utils/locale'

const props = withDefaults(
  defineProps<{
    initialPage?: string
  }>(),
  { initialPage: 'ai-guide' }
)

const { locale, isZh } = usePrometheusLocale()

const activeId = ref(props.initialPage || 'ai-guide')
const filterQuery = ref('')
const sidebarOpen = ref(false)
const filterInputEl = ref<HTMLInputElement | null>(null)
const contentTopEl = ref<HTMLElement | null>(null)

const aiCopyState = ref<'idle' | 'ok' | 'fail'>('idle')
const aiCopyStatus = ref('')
const snippetCopyId = ref<string | null>(null)
const snippetStatus = ref('')
let aiCopyTimer: ReturnType<typeof setTimeout> | null = null
let snippetTimer: ReturnType<typeof setTimeout> | null = null

const aiCopyLabel = computed(() => {
  if (aiCopyState.value === 'ok') return isZh.value ? '[ 已复制 ✓ ]' : '[ copied ✓ ]'
  if (aiCopyState.value === 'fail') return isZh.value ? '[ 复制失败 ]' : '[ copy failed ]'
  return isZh.value ? '[ 复制 Markdown ]' : '[ copy markdown ]'
})

const localizedGroups = computed<DocGroup[]>(() => getDocGroups(locale.value))
const activePage = computed(() => findLocalizedDocPage(activeId.value, locale.value))
const activeIndex = computed(() => DOC_PAGES.findIndex((p) => p.id === activePage.value.id))
const prevPage = computed(() =>
  activeIndex.value > 0 ? findLocalizedDocPage(DOC_PAGES[activeIndex.value - 1]!.id, locale.value) : null
)
const nextPage = computed(() =>
  activeIndex.value >= 0 && activeIndex.value < DOC_PAGES.length - 1
    ? findLocalizedDocPage(DOC_PAGES[activeIndex.value + 1]!.id, locale.value)
    : null
)

const filteredGroups = computed<DocGroup[]>(() => {
  const q = filterQuery.value.trim().toLowerCase()
  if (!q) return localizedGroups.value
  return localizedGroups.value
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        const pageEn = findLocalizedDocPage(item.id, 'en')
        const pageLoc = findLocalizedDocPage(item.id, locale.value)
        const haystack = [
          item.title,
          group.label,
          pageEn.title,
          pageEn.module ?? '',
          pageEn.lead,
          pageLoc.lead,
          ...pageEn.sections.map((s) => `${s.heading} ${s.signature ?? ''} ${s.summary}`),
          ...pageLoc.sections.map((s) => `${s.heading} ${s.summary}`)
        ]
          .join(' ')
          .toLowerCase()
        return haystack.includes(q)
      })
    }))
    .filter((g) => g.items.length > 0)
})

const aiSizeKb = computed(() => (AI_GUIDE_STATS.bytes / 1024).toFixed(1))

const quickJumps = computed(() =>
  isZh.value
    ? [
        { id: 'quickstart', module: 'setup', title: '快速开始', desc: '安装运行时依赖并挂载首个 CRDT 房间。' },
        { id: 'adapters', module: 'sync', title: '宿主适配器（8 组端口）', desc: '接入鉴权、快照、平台探测与自定义插件。' },
        { id: 'runtime', module: 'sync', title: '房间运行时', desc: '编排 WebRTC 会话、SAS 门禁与弱网恢复。' },
        { id: 'webrtc-service', module: 'webrtc', title: 'WebRTC 服务', desc: '直接控制会话生命周期、选举与传输诊断。' }
      ]
    : [
        { id: 'quickstart', module: 'setup', title: 'Quickstart', desc: 'Install dependencies and mount your first CRDT room.' },
        { id: 'adapters', module: 'sync', title: 'Host Adapters (8 Ports)', desc: 'Plug in auth, snapshots, platform checks, and plugins.' },
        { id: 'runtime', module: 'sync', title: 'Room Runtime', desc: 'Coordinate WebRTC sessions, SAS gates, and recovery.' },
        { id: 'webrtc-service', module: 'webrtc', title: 'WebRTC Service', desc: 'Direct session lifecycle, election, and transport APIs.' }
      ]
)

function selectPage(id: string): void {
  activeId.value = id
  sidebarOpen.value = false
  if (typeof window !== 'undefined') {
    window.history.replaceState(null, '', `#${id}`)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
}

function handleHashChange(): void {
  if (typeof window === 'undefined') return
  const hash = window.location.hash.replace(/^#/, '').trim()
  if (hash && DOC_PAGES.some((p) => p.id === hash)) {
    activeId.value = hash
  }
}

function handleGlobalKeydown(e: KeyboardEvent): void {
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const tag = (document.activeElement?.tagName || '').toLowerCase()
    if (tag === 'input' || tag === 'textarea') return
    e.preventDefault()
    sidebarOpen.value = true
    filterInputEl.value?.focus()
  } else if (e.key === 'Escape' && sidebarOpen.value) {
    sidebarOpen.value = false
  }
}

async function copyAiMarkdown(): Promise<void> {
  const ok = await copyToClipboard(AI_GUIDE_MARKDOWN)
  if (aiCopyTimer) clearTimeout(aiCopyTimer)
  aiCopyState.value = ok ? 'ok' : 'fail'
  aiCopyStatus.value = uniqueStatusMessage(
    ok ? (isZh.value ? '已复制 AI 指南 Markdown' : 'Copied AI guide markdown') : isZh.value ? '复制失败' : 'Copy failed'
  )
  aiCopyTimer = setTimeout(() => {
    aiCopyState.value = 'idle'
    aiCopyStatus.value = ''
  }, 1800)
}

function downloadAiMarkdown(): void {
  if (typeof window === 'undefined') return
  const blob = new Blob([AI_GUIDE_MARKDOWN], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = AI_GUIDE_FILENAME
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function copyCodeBlock(id: string, text: string): Promise<void> {
  const ok = await copyToClipboard(text)
  if (snippetTimer) clearTimeout(snippetTimer)
  snippetCopyId.value = ok ? id : null
  snippetStatus.value = uniqueStatusMessage(ok ? 'Copied code' : 'Copy failed')
  snippetTimer = setTimeout(() => {
    snippetCopyId.value = null
    snippetStatus.value = ''
  }, 1500)
}

onMounted(() => {
  handleHashChange()
  window.addEventListener('hashchange', handleHashChange)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onUnmounted(() => {
  window.removeEventListener('hashchange', handleHashChange)
  window.removeEventListener('keydown', handleGlobalKeydown)
  if (aiCopyTimer) clearTimeout(aiCopyTimer)
  if (snippetTimer) clearTimeout(snippetTimer)
})
</script>

<template>
  <div class="prom-docs-shell">
    <TerminalNavbar
      mode="docs"
      @toggle-sidebar="sidebarOpen = !sidebarOpen"
      @jump-ai-guide="selectPage('ai-guide')"
    />

    <div class="prom-docs-layout">
      <!-- Mobile backdrop -->
      <div
        v-if="sidebarOpen"
        class="prom-docs-backdrop"
        aria-hidden="true"
        @click="sidebarOpen = false"
      ></div>

      <!-- LEFT DIRECTORY SIDEBAR -->
      <aside
        class="prom-docs-sidebar prom-scroller"
        :class="{ 'is-open': sidebarOpen }"
        :aria-label="isZh ? 'API 目录' : 'API directory'"
      >
        <div class="prom-sidebar-top">
          <div class="prom-filter-box">
            <span class="prom-filter-prefix" aria-hidden="true">/</span>
            <input
              ref="filterInputEl"
              v-model="filterQuery"
              type="search"
              class="prom-filter-input"
              :placeholder="isZh ? '筛选 API...' : 'Filter APIs...'"
              :aria-label="isZh ? '筛选 API 文档' : 'Filter API documentation'"
            />
          </div>
          <button
            type="button"
            class="prom-sidebar-close"
            :aria-label="isZh ? '关闭目录' : 'Close directory'"
            @click="sidebarOpen = false"
          >
            [×]
          </button>
        </div>

        <nav class="prom-sidebar-nav">
          <div v-if="filteredGroups.length === 0" class="prom-sidebar-empty">
            {{ isZh ? `未找到匹配 "${filterQuery}" 的条目。` : `No matching symbols for "${filterQuery}".` }}
          </div>

          <section v-for="group in filteredGroups" :key="group.id" class="prom-nav-group">
            <div class="prom-group-label">{{ group.label }}</div>
            <ul class="prom-group-list">
              <li v-for="item in group.items" :key="item.id">
                <button
                  type="button"
                  class="prom-doc-link"
                  :class="{ 'is-active': activePage.id === item.id }"
                  :aria-current="activePage.id === item.id ? 'page' : undefined"
                  @click="selectPage(item.id)"
                >
                  {{ item.title }}
                </button>
              </li>
            </ul>
          </section>
        </nav>
      </aside>

      <!-- RIGHT PURE-TEXT API CONTENT PANE -->
      <main ref="contentTopEl" class="prom-docs-main">
        <article class="prom-doc-article">
          <header class="prom-doc-header">
            <div v-if="activePage.module" class="prom-doc-module">
              {{ activePage.module }}
            </div>
            <h1 class="prom-doc-h1">{{ activePage.title }}</h1>
            <p class="prom-doc-lead">{{ activePage.lead }}</p>
          </header>

          <!-- DOCS HOME: PURE-ENGLISH AI MARKDOWN -->
          <template v-if="activePage.isAiHome">
            <section class="prom-ai-panel" :aria-label="isZh ? '供 AI 读取的纯英文 Markdown 指南' : 'AI-ready Markdown guide'">
              <div class="prom-ai-toolbar">
                <div class="prom-ai-meta">
                  <span class="prom-ai-file">{{ AI_GUIDE_FILENAME }}</span>
                  <span class="prom-ai-dot" aria-hidden="true">·</span>
                  <span>{{ isZh ? '纯英文 · 供 AI 读取' : 'pure english' }}</span>
                  <span class="prom-ai-dot" aria-hidden="true">·</span>
                  <span>{{ AI_GUIDE_STATS.lines }} {{ isZh ? '行' : 'lines' }} / {{ aiSizeKb }} KB</span>
                </div>

                <div class="prom-ai-actions">
                  <button
                    type="button"
                    class="prom-ai-btn is-primary"
                    @click="copyAiMarkdown"
                  >
                    {{ aiCopyLabel }}
                  </button>
                  <button
                    type="button"
                    class="prom-ai-btn"
                    @click="downloadAiMarkdown"
                  >
                    {{ isZh ? '[ 下载 .md ]' : '[ download .md ]' }}
                  </button>
                  <a
                    :href="withBase(AI_GUIDE_DOWNLOAD_PATH)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="prom-ai-btn prom-ai-raw-link"
                  >
                    {{ isZh ? '[ 源文件 ]' : '[ raw ]' }}
                  </a>
                  <span class="sr-only" role="status">{{ aiCopyStatus }}</span>
                </div>
              </div>

              <pre class="prom-ai-pre prom-scroller" tabindex="0"><code>{{ AI_GUIDE_MARKDOWN }}</code></pre>
            </section>

            <section class="prom-quickjump-wrap" :aria-label="isZh ? '核心 API 入口' : 'Core API sections'">
              <div class="prom-section-label">{{ isZh ? '快速跳转参考文档' : 'Jump into the reference' }}</div>
              <div class="prom-quickjump-grid">
                <button
                  v-for="item in quickJumps"
                  :key="item.id"
                  type="button"
                  class="prom-quickjump-card"
                  @click="selectPage(item.id)"
                >
                  <span class="prom-qj-mod">{{ item.module }}</span>
                  <span class="prom-qj-title">{{ item.title }}</span>
                  <span class="prom-qj-desc">{{ item.desc }}</span>
                </button>
              </div>
            </section>
          </template>

          <!-- PURE-TEXT API REFERENCE PAGES -->
          <template v-else>
            <div class="sr-only" role="status">{{ snippetStatus }}</div>

            <section
              v-for="sec in activePage.sections"
              :id="sec.id"
              :key="sec.id"
              class="prom-api-section"
            >
              <div class="prom-api-head">
                <h2 class="prom-api-h2">{{ sec.heading }}</h2>
                <span v-if="sec.kind && sec.kind !== 'guide'" class="prom-api-kind">
                  {{ sec.kind }}
                </span>
              </div>

              <div v-if="sec.signature" class="prom-sig-box">
                <pre class="prom-sig-pre prom-scroller"><code>{{ sec.signature }}</code></pre>
                <button
                  type="button"
                  class="prom-inline-copy"
                  :aria-label="`${isZh ? '复制签名' : 'Copy signature for'} ${sec.heading}`"
                  @click="copyCodeBlock(`sig-${sec.id}`, sec.signature)"
                >
                  {{ snippetCopyId === `sig-${sec.id}` ? (isZh ? '已复制' : 'copied') : isZh ? '复制' : 'copy' }}
                </button>
              </div>

              <p class="prom-api-summary">{{ sec.summary }}</p>

              <!-- Pure-text parameter/property definitions -->
              <div v-if="sec.params && sec.params.length" class="prom-param-block">
                <div class="prom-sub-heading">{{ isZh ? '参数与字段' : 'Parameters & Fields' }}</div>
                <dl class="prom-param-list">
                  <div v-for="param in sec.params" :key="param.name" class="prom-param-row">
                    <dt class="prom-param-term">
                      <code class="prom-param-name">{{ param.name }}</code>
                      <span class="prom-param-type">{{ param.type }}</span>
                      <span v-if="param.required" class="prom-param-req">{{ isZh ? '必填' : 'required' }}</span>
                      <span v-if="param.defaultValue" class="prom-param-def">
                        {{ isZh ? '默认' : 'default' }}: {{ param.defaultValue }}
                      </span>
                    </dt>
                    <dd class="prom-param-desc">{{ param.description }}</dd>
                  </div>
                </dl>
              </div>

              <!-- Structured pure-text table -->
              <div v-if="sec.table" class="prom-table-wrap prom-scroller">
                <table class="prom-api-table">
                  <thead>
                    <tr>
                      <th v-for="h in sec.table.headers" :key="h">{{ h }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, rIdx) in sec.table.rows" :key="rIdx">
                      <td v-for="(cell, cIdx) in row" :key="cIdx">{{ cell }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div v-if="sec.returns" class="prom-returns-block">
                <div class="prom-sub-heading">{{ isZh ? '返回值' : 'Returns' }}</div>
                <p class="prom-api-summary">{{ sec.returns }}</p>
              </div>

              <ul v-if="sec.notes && sec.notes.length" class="prom-notes-list">
                <li v-for="note in sec.notes" :key="note">{{ note }}</li>
              </ul>

              <div v-if="sec.code" class="prom-code-box">
                <div class="prom-code-head">
                  <span>{{ isZh ? '示例' : 'example' }}</span>
                  <button
                    type="button"
                    class="prom-inline-copy"
                    :aria-label="`${isZh ? '复制示例代码' : 'Copy example code for'} ${sec.heading}`"
                    @click="copyCodeBlock(`code-${sec.id}`, sec.code)"
                  >
                    {{ snippetCopyId === `code-${sec.id}` ? (isZh ? '已复制' : 'copied') : isZh ? '复制' : 'copy' }}
                  </button>
                </div>
                <pre class="prom-code-pre prom-scroller"><code>{{ sec.code }}</code></pre>
              </div>
            </section>
          </template>

          <!-- Prev / Next footer -->
          <footer class="prom-doc-pager">
            <button
              v-if="prevPage"
              type="button"
              class="prom-pager-btn is-prev"
              @click="selectPage(prevPage.id)"
            >
              <span class="prom-pager-label">&larr; {{ isZh ? '上一篇' : 'previous' }}</span>
              <span class="prom-pager-title">{{ prevPage.title }}</span>
            </button>
            <div v-else></div>

            <button
              v-if="nextPage"
              type="button"
              class="prom-pager-btn is-next"
              @click="selectPage(nextPage.id)"
            >
              <span class="prom-pager-label">{{ isZh ? '下一篇' : 'next' }} &rarr;</span>
              <span class="prom-pager-title">{{ nextPage.title }}</span>
            </button>
          </footer>
        </article>
      </main>
    </div>
  </div>
</template>

<style scoped>
.prom-docs-shell {
  min-height: 100svh;
  background: var(--bg);
  color: var(--fg);
}

.prom-docs-layout {
  max-width: 1400px;
  margin-inline: auto;
  padding-top: 56px;
  display: grid;
  grid-template-columns: 276px minmax(0, 1fr);
  min-height: calc(100svh - 56px);
}

/* LEFT SIDEBAR */
.prom-docs-sidebar {
  position: sticky;
  top: 56px;
  height: calc(100dvh - 56px);
  overflow-y: auto;
  border-right: 1px solid var(--line);
  background: var(--bg);
  padding: 20px 16px 96px;
}

.prom-sidebar-top {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 20px;
}

.prom-filter-box {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--line);
  background: var(--bg-2);
  padding: 0 10px;
  min-width: 0;
}

.prom-filter-box:focus-within {
  border-color: var(--accent);
}

.prom-filter-prefix {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--accent);
}

.prom-filter-input {
  width: 100%;
  min-width: 0;
  padding: 8px 0;
  border: 0;
  background: transparent;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 12px;
  outline: none;
}

.prom-filter-input::placeholder {
  color: var(--muted);
}

.prom-sidebar-close {
  display: none;
  padding: 6px 8px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 12px;
  cursor: pointer;
}

.prom-sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.prom-sidebar-empty {
  padding: 12px 4px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--muted);
}

.prom-group-label {
  margin-bottom: 8px;
  padding-inline: 10px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-group-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.prom-doc-link {
  width: 100%;
  text-align: left;
  padding: 6px 10px;
  border: 0;
  border-left: 2px solid transparent;
  background: transparent;
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.4;
  cursor: pointer;
  opacity: 0.82;
  transition: color 140ms ease, border-color 140ms ease, background-color 140ms ease, opacity 140ms ease;
}

.prom-doc-link:hover {
  opacity: 1;
  color: var(--accent);
  background: var(--bg-2);
}

.prom-doc-link.is-active {
  opacity: 1;
  color: var(--accent);
  border-left-color: var(--accent);
  background: var(--bg-2);
  font-weight: 500;
}

/* RIGHT CONTENT PANE */
.prom-docs-main {
  min-width: 0;
  padding: 40px 44px 120px;
}

.prom-doc-article {
  max-width: 840px;
}

.prom-doc-header {
  padding-bottom: 28px;
  border-bottom: 1px solid var(--line);
}

.prom-doc-module {
  margin-bottom: 12px;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--accent);
}

.prom-doc-h1 {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(1.75rem, 3vw, 2.5rem);
  font-weight: 500;
  line-height: 1.12;
  letter-spacing: -0.05em;
  color: var(--fg);
}

.prom-doc-lead {
  margin: 16px 0 0;
  max-width: 68ch;
  font-family: var(--font-sans);
  font-size: 17px;
  line-height: 1.62;
  color: var(--muted);
}

/* AI GUIDE MARKDOWN PANEL */
.prom-ai-panel {
  margin-top: 28px;
  border: 1px solid var(--line);
  background: var(--bg-2);
}

.prom-ai-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
}

.prom-ai-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.prom-ai-file {
  color: var(--fg);
}

.prom-ai-dot {
  opacity: 0.5;
}

.prom-ai-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.prom-ai-btn {
  display: inline-flex;
  align-items: center;
  padding: 6px 10px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 140ms ease, color 140ms ease, background-color 140ms ease;
}

.prom-ai-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.prom-ai-btn.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
}

.prom-ai-btn.is-primary:hover {
  color: var(--bg);
  filter: brightness(1.1);
}

.prom-ai-pre {
  margin: 0;
  padding: 20px;
  max-height: 68vh;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--fg);
  white-space: pre-wrap;
  word-break: break-word;
}

.prom-quickjump-wrap {
  margin-top: 38px;
}

.prom-section-label {
  margin-bottom: 14px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-quickjump-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--line);
  border-left: 1px solid var(--line);
}

.prom-quickjump-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 18px 20px;
  border: 0;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.prom-quickjump-card:hover {
  background: var(--bg-2);
}

.prom-qj-mod {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--accent);
}

.prom-qj-title {
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 500;
  letter-spacing: -0.02em;
  color: var(--fg);
}

.prom-qj-desc {
  font-family: var(--font-sans);
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--muted);
}

/* PURE-TEXT API SECTIONS */
.prom-api-section {
  padding-block: 32px;
  border-bottom: 1px solid var(--line);
}

.prom-api-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.prom-api-h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 500;
  letter-spacing: -0.03em;
  color: var(--fg);
}

.prom-api-kind {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-sig-box {
  margin-top: 16px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  background: var(--bg-2);
}

.prom-sig-pre {
  margin: 0;
  min-width: 0;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--accent);
}

.prom-inline-copy {
  flex-shrink: 0;
  padding: 3px 8px;
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--muted);
  font-family: var(--font-mono);
  font-size: 11px;
  cursor: pointer;
  transition: color 140ms ease, border-color 140ms ease;
}

.prom-inline-copy:hover {
  color: var(--accent);
  border-color: var(--accent);
}

.prom-api-summary {
  margin: 14px 0 0;
  max-width: 72ch;
  font-family: var(--font-sans);
  font-size: 15.5px;
  line-height: 1.65;
  color: var(--fg);
  opacity: 0.9;
}

.prom-param-block,
.prom-returns-block {
  margin-top: 22px;
}

.prom-sub-heading {
  margin-bottom: 10px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-param-list {
  margin: 0;
  border-top: 1px solid var(--line);
}

.prom-param-row {
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.prom-param-term {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px 12px;
}

.prom-param-name {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--fg);
  font-weight: 500;
}

.prom-param-type {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--accent);
}

.prom-param-req,
.prom-param-def {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--muted);
}

.prom-param-desc {
  margin: 6px 0 0;
  font-family: var(--font-sans);
  font-size: 14.5px;
  line-height: 1.55;
  color: var(--muted);
}

.prom-table-wrap {
  margin-top: 18px;
  overflow-x: auto;
  border: 1px solid var(--line);
}

.prom-api-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}

.prom-api-table th {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-2);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
  white-space: nowrap;
}

.prom-api-table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
  line-height: 1.5;
  color: var(--fg);
}

.prom-api-table tr:last-child td {
  border-bottom: 0;
}

.prom-api-table td:first-child {
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: var(--accent);
  white-space: nowrap;
}

.prom-notes-list {
  margin: 16px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-family: var(--font-sans);
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--muted);
}

.prom-code-box {
  margin-top: 18px;
  border: 1px solid var(--line);
  background: var(--bg-2);
}

.prom-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.prom-code-pre {
  margin: 0;
  padding: 16px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.62;
  color: var(--fg);
}

/* PAGER */
.prom-doc-pager {
  margin-top: 38px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.prom-pager-btn {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  background: transparent;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}

.prom-pager-btn:hover {
  border-color: var(--accent);
  background: var(--bg-2);
}

.prom-pager-btn.is-prev {
  align-items: flex-start;
  text-align: left;
}

.prom-pager-btn.is-next {
  align-items: flex-end;
  text-align: right;
}

.prom-pager-label {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.prom-pager-title {
  font-family: var(--font-display);
  font-size: 14px;
  font-weight: 500;
  color: var(--fg);
}

.prom-docs-backdrop {
  display: none;
}

/* RESPONSIVE */
@media (max-width: 960px) {
  .prom-docs-layout {
    grid-template-columns: 1fr;
  }

  .prom-docs-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 69;
    background: rgba(0, 0, 0, 0.58);
  }

  .prom-docs-sidebar {
    position: fixed;
    top: 56px;
    left: 0;
    width: min(300px, 86vw);
    height: calc(100dvh - 56px);
    z-index: 70;
    transform: translateX(-100%);
    transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .prom-docs-sidebar.is-open {
    transform: translateX(0);
  }

  .prom-sidebar-close {
    display: inline-flex;
  }

  .prom-docs-main {
    padding: 28px 20px 116px;
  }
}

@media (max-width: 640px) {
  .prom-quickjump-grid {
    grid-template-columns: 1fr;
  }

  .prom-doc-pager {
    grid-template-columns: 1fr;
  }

  .prom-pager-btn.is-next {
    align-items: flex-start;
    text-align: left;
  }

  .prom-ai-pre {
    padding: 14px;
    font-size: 11.5px;
    max-height: 60vh;
  }
}
</style>
