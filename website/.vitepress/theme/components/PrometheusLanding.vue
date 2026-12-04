<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import PrometheusHeroVisual from './PrometheusHeroVisual.vue'
import ProtocolSimulator from './ProtocolSimulator.vue'
import DualLaneVisualizer from './DualLaneVisualizer.vue'
import QuickstartWorkbench from './QuickstartWorkbench.vue'
import { useCardSpotlight } from '../utils/spotlight'
import { useIsEn, useLocalePath } from '../utils/i18n'

const isEn = useIsEn()
const localePath = useLocalePath()

const shellRef = ref<HTMLElement | null>(null)
const metricCard0 = ref<HTMLElement | null>(null)
const metricCard1 = ref<HTMLElement | null>(null)
const metricCard2 = ref<HTMLElement | null>(null)
const metricCard3 = ref<HTMLElement | null>(null)
const boundaryYesRef = ref<HTMLElement | null>(null)
const boundaryNoRef = ref<HTMLElement | null>(null)
const ctaBannerRef = ref<HTMLElement | null>(null)

useCardSpotlight(metricCard0)
useCardSpotlight(metricCard1)
useCardSpotlight(metricCard2)
useCardSpotlight(metricCard3)
useCardSpotlight(boundaryYesRef)
useCardSpotlight(boundaryNoRef)
useCardSpotlight(ctaBannerRef)

const ambientPaused = ref(false)
let revealObserver: IntersectionObserver | null = null

function toggleAmbient(): void {
  ambientPaused.value = !ambientPaused.value
}

onMounted(() => {
  if (typeof window === 'undefined') return

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    ambientPaused.value = true
  }

  const supportsViewTimeline =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('(animation-timeline: view()) and (animation-range: entry)')

  const noReducedMotion = window.matchMedia('(prefers-reduced-motion: no-preference)').matches

  if (!supportsViewTimeline && noReducedMotion && shellRef.value && typeof IntersectionObserver !== 'undefined') {
    const targets = shellRef.value.querySelectorAll('.pm-reveal')
    revealObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            revealObserver?.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.12 }
    )

    targets.forEach((el) => {
      el.classList.add('pm-reveal-fallback')
      revealObserver?.observe(el)
    })
  }
})

onBeforeUnmount(() => {
  if (revealObserver) {
    revealObserver.disconnect()
    revealObserver = null
  }
})
</script>

<template>
  <div ref="shellRef" class="pm-landing-root" :class="{ 'is-ambient-paused': ambientPaused }">
    <!-- Deep-Space Obsidian Backdrop (Grid + Aurora Glows) -->
    <div class="pm-obsidian-backdrop" aria-hidden="true">
      <div class="pm-dot-grid"></div>
      <div class="pm-aurora pm-aurora-ember"></div>
      <div class="pm-aurora pm-aurora-ice"></div>
    </div>

    <div class="pm-page-shell pm-landing-shell">
      <!-- Top Utility Bar: Quick Locale Switch + Ambient Motion Toggle -->
      <div class="pm-top-utility">
        <a
          class="pm-lang-pill"
          :href="isEn ? withBase('/') : withBase('/en/')"
          :aria-label="isEn ? '切换到简体中文版' : 'Switch to English'"
        >
          <span class="pm-lang-active">{{ isEn ? 'EN' : '中' }}</span>
          <span class="pm-lang-sep" aria-hidden="true">/</span>
          <span class="pm-lang-target">{{ isEn ? '简体中文' : 'English' }}</span>
        </a>
        <button type="button" class="pm-ambient-toggle" @click="toggleAmbient">
          {{
            ambientPaused
              ? isEn
                ? 'Play Ambient'
                : '开启氛围动效'
              : isEn
                ? 'Pause Ambient'
                : '暂停氛围动效'
          }}
        </button>
      </div>

      <!-- Hero Section -->
      <section class="pm-hero-grid" :aria-label="isEn ? 'Project Overview' : '项目概览'">
        <div class="pm-hero-copy">
          <div class="pm-badge-row pm-stagger pm-stagger-1">
            <span class="pm-eyebrow">
              <span class="pm-live-dot" aria-hidden="true"></span>
              {{ isEn ? 'v0.1.1 · Published on npm' : 'v0.1.1 · npm 公共包已发布' }}
            </span>
            <span class="pm-pill-verified">
              <span aria-hidden="true">✓</span>
              {{ isEn ? 'SLSA Provenance Verified' : 'SLSA Provenance 已验证' }}
            </span>
          </div>

          <h1 class="pm-hero-title pm-stagger pm-stagger-2">
            <span class="pm-hero-brand">Prometheus Sync</span>
            <span class="pm-hero-subline">
              {{
                isEn
                  ? 'Universal P2P Sync Kernel for Weak Networks & Offline-First Collaboration'
                  : '为弱网现场与离线优先协作而生的通用 P2P 同步内核'
              }}
            </span>
          </h1>

          <p class="pm-hero-lead pm-stagger pm-stagger-3">
            <template v-if="isEn">
              <strong>Prometheus Sync</strong> is a standalone, pure TypeScript synchronization SDK with zero UI framework coupling. It unifies
              <strong>MQTT / LAN WebSocket dual-stack signaling</strong>, <strong>deterministic host-backup split-brain prevention</strong>,
              <strong>ECDH + SAS verification gates</strong>, <strong>AES-GCM virtual tunnel fallback</strong>, and
              <strong>calibrated monotonic clock + TinyBase CRDT chunking</strong> into clean ports so any web or desktop app ships tournament-grade offline sync in 1–2 weeks.
            </template>
            <template v-else>
              <strong>普罗米修斯 (Prometheus Sync)</strong> 是一个独立、零 UI 框架依赖的纯 TypeScript 同步 SDK。它将
              <strong>MQTT / LAN WebSocket 双栈信令</strong>、<strong>确定性主备防脑裂</strong>、<strong>ECDH + SAS 信任门禁</strong>、
              <strong>AES-GCM 虚拟隧道兜底</strong> 与 <strong>单调校准时钟 + TinyBase CRDT 分片同步</strong> 收口为标准接口，让任意 Web 或桌面端在 1～2 周内拥有赛场级抗造的离线协同能力。
            </template>
          </p>

          <div class="pm-hero-cta pm-stagger pm-stagger-4">
            <a class="pm-btn pm-btn-primary" :href="localePath('/guide/getting-started')">
              {{ isEn ? 'Quick Start Guide' : '快速上手指南' }}
            </a>
            <a class="pm-btn pm-btn-ghost" :href="localePath('/api')">
              {{ isEn ? 'API Reference' : '查阅完整 API 文档' }}
            </a>
            <a class="pm-btn pm-btn-ghost" :href="localePath('/architecture/overview')">
              {{ isEn ? 'Deep-Dive Architecture' : '深入原理剖析' }}
            </a>
          </div>
        </div>

        <div class="pm-stagger pm-stagger-3">
          <PrometheusHeroVisual />
        </div>
      </section>

      <!-- Verified Metrics Bento Strip -->
      <section class="pm-section pm-reveal" :aria-label="isEn ? 'Core Engineering Metrics' : '核心工程指标'">
        <div class="pm-grid-4">
          <div ref="metricCard0" class="pm-card pm-spotlight-card pm-metric-card pm-hover-lift">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content pm-metric-inner">
              <div class="pm-metric-val pm-val-gold">{{ isEn ? '0 UI Lock-in' : '0 UI 耦合' }}</div>
              <div class="pm-metric-key">{{ isEn ? 'Pure TypeScript Kernel' : '纯 TypeScript 内核' }}</div>
              <p class="pm-metric-note">
                <template v-if="isEn">
                  No Vue / React / Pinia dependency. Runtime requires only <code>mqtt</code> and <code>tinybase</code>.
                </template>
                <template v-else>
                  不绑定 Vue / React / Pinia，运行时仅依赖 <code>mqtt</code> 与 <code>tinybase</code>。
                </template>
              </p>
            </div>
          </div>

          <div ref="metricCard1" class="pm-card pm-spotlight-card pm-metric-card pm-hover-lift">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content pm-metric-inner">
              <div class="pm-metric-val pm-val-emerald">226 Tests</div>
              <div class="pm-metric-key">{{ isEn ? '21 Kernel Test Suites Green' : '21 组内核单测全绿' }}</div>
              <p class="pm-metric-note">
                {{
                  isEn
                    ? 'Full coverage across host election, Epoch Fencing, SAS gates, virtual tunnels, and dual-lane backpressure.'
                    : '完整覆盖主备选举、Epoch Fencing、SAS 门禁、虚拟隧道与双车道背压。'
                }}
              </p>
            </div>
          </div>

          <div ref="metricCard2" class="pm-card pm-spotlight-card pm-metric-card pm-hover-lift">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content pm-metric-inner">
              <div class="pm-metric-val pm-val-cyan">16 KiB</div>
              <div class="pm-metric-key">{{ isEn ? 'Safe CRDT Frame Cap' : 'CRDT 安全分片上限' }}</div>
              <p class="pm-metric-note">
                {{
                  isEn
                    ? '12 KiB UTF-8 safe chunking paired with a preemptive high-priority lane so large snapshots never starve pings.'
                    : '按 12 KiB UTF-8 安全切分，结合高优先级车道确保大快照不堵死心跳。'
                }}
              </p>
            </div>
          </div>

          <div ref="metricCard3" class="pm-card pm-spotlight-card pm-metric-card pm-hover-lift">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content pm-metric-inner">
              <div class="pm-metric-val pm-val-gold">{{ isEn ? '8 Ports' : '8 端口' }}</div>
              <div class="pm-metric-key">Ports &amp; Adapters</div>
              <p class="pm-metric-note">
                {{
                  isEn
                    ? 'Pluggable identity, snapshots, trust, notifications & plugins — or zero-backend launch with built-in defaults.'
                    : '身份、快照、信任、通知与插件全部可插拔，也可靠内置默认实现零后端启动。'
                }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- Positioning & Boundaries -->
      <section class="pm-section pm-reveal" aria-labelledby="pos-heading">
        <div class="pm-section-head">
          <span class="pm-eyebrow">Architecture Positioning</span>
          <h2 id="pos-heading" class="pm-section-title">
            {{
              isEn
                ? 'Crisp Boundaries: The Kernel Guarantees Connectivity & Consistency; Business Logic Stays Yours'
                : '清晰的架构定位：内核负责“连得上且不冲突”，业务边界彻底留白'
            }}
          </h2>
          <p class="pm-section-desc">
            <template v-if="isEn">
              Extracted from <a href="https://github.com/Lucalmz/ScoutingPro27" target="_blank" rel="noopener noreferrer">ScoutingPro27</a> and battle-tested across 116 test files and 931 integration tests. The boundary between kernel and host is cleanly defined via <code>SyncNamespaceConfig</code> and <code>SyncHostAdapters</code>:
            </template>
            <template v-else>
              在 <a href="https://github.com/Lucalmz/ScoutingPro27" target="_blank" rel="noopener noreferrer">ScoutingPro27</a> 的实际演进中，我们将同步内核彻底剥离并经受了 116 组测试文件、931 条集成单测验证。内核与宿主之间通过 <code>SyncNamespaceConfig</code> 与 <code>SyncHostAdapters</code> 划出清晰边界：
            </template>
          </p>
        </div>

        <div class="pm-grid-2">
          <div ref="boundaryYesRef" class="pm-card pm-spotlight-card pm-boundary-card pm-boundary-yes">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content">
              <h3 class="pm-card-h">
                <span class="pm-marker-ok" aria-hidden="true">●</span>
                {{ isEn ? 'Handled by Kernel (Out of the Box)' : '内核全权接管（开箱即用）' }}
              </h3>
              <ul class="pm-list">
                <template v-if="isEn">
                  <li><strong>Dual-Stack Signaling &amp; Replay Defense</strong>: EMQX/HiveMQ/Mosquitto failover + LAN <code>/ws/signal/{room}</code>, PBKDF2-derived HMAC-SHA256 signatures, and <code>NonceLruCache(5000)</code>.</li>
                  <li><strong>Deterministic Host Arbitration</strong>: <code>1500ms</code> probe window + <code>compareHostAuthority</code> total-order election + retained <code>epoch_beacon</code> to fence returning stale hosts.</li>
                  <li><strong>Zero-Trust Gate &amp; Firewall Fallback</strong>: ECDH P-256 + SAS verification gate; seamless AES-256-GCM virtual tunnel when UDP is blocked with lossless <code>startDrain</code> hot cutback.</li>
                  <li><strong>Calibrated Monotonic Clock &amp; CRDT Guard</strong>: Neutralizes skewed tablet clocks (<code>MAX_CLOCK_SKEW_MS = 300s</code>) and coordinates IndexedDB cache with debounced HTTP snapshots.</li>
                </template>
                <template v-else>
                  <li><strong>双栈信令与防重放</strong>：EMQX/HiveMQ/Mosquitto Failover + 局域网 <code>/ws/signal/{room}</code>，PBKDF2 衍生 HMAC-SHA256 签名与 <code>NonceLruCache(5000)</code>。</li>
                  <li><strong>确定性主备仲裁</strong>：<code>1500ms</code> 探测窗 + <code>compareHostAuthority</code> 全序裁决 + Retained <code>epoch_beacon</code> 防旧主复活回滚。</li>
                  <li><strong>零信任握手与防火墙兜底</strong>：ECDH P-256 + SAS 验证码挂起门禁；UDP 封锁时自动切换 AES-256-GCM 虚拟隧道并支持 <code>startDrain</code> 热切回。</li>
                  <li><strong>单调校准时钟与 CRDT 护栏</strong>：抵御平板系统时间错乱（<code>MAX_CLOCK_SKEW_MS = 300s</code>），协调 IndexedDB 离线缓存与防抖 HTTP 快照。</li>
                </template>
              </ul>
            </div>
          </div>

          <div ref="boundaryNoRef" class="pm-card pm-spotlight-card pm-boundary-card pm-boundary-no">
            <div class="pm-spotlight-layer" aria-hidden="true"></div>
            <div class="pm-spotlight-content">
              <h3 class="pm-card-h">
                <span class="pm-marker-cyan" aria-hidden="true">◆</span>
                {{ isEn ? 'Owned by Host (Zero Business Intrusion)' : '刻意留给宿主（不侵入业务）' }}
              </h3>
              <ul class="pm-list">
                <template v-if="isEn">
                  <li><strong>UI Components &amp; State Containers</strong>: Never prescribes Vue, React, Pinia, Redux, or any CSS framework.</li>
                  <li><strong>Domain Table Schemas</strong>: TinyBase table definitions, field types, and relational projections remain 100% under host control.</li>
                  <li><strong>Authorization &amp; Record Signing</strong>: Domain rules like ECDSA record verification, read-only table sanitization, and formula evaluators are injected through host hooks.</li>
                  <li><strong>Backend Auth &amp; Persistence</strong>: Run pure client-side PWA with built-in in-memory TOFU, or wire lightweight WS relay and JSON snapshot endpoints.</li>
                </template>
                <template v-else>
                  <li><strong>UI 组件与状态容器</strong>：不强制使用 Vue、React、Pinia 或任何 CSS 框架。</li>
                  <li><strong>业务表 Schema 设计</strong>：TinyBase 存几张表、字段如何定义、如何投影到关系数据库完全由宿主决定。</li>
                  <li><strong>业务权限与数据验签</strong>：如比赛记录 ECDSA 签名、非 Host 成员字段只读清洗、公式求值器等业务策略由宿主通过钩子注入。</li>
                  <li><strong>后端鉴权与存储实现</strong>：可用内置内存 TOFU 跑纯前端 PWA，也可在后端提供几十行 WS 转发与 JSON 快照持久化。</li>
                </template>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <!-- Interactive Protocol Simulator -->
      <section class="pm-section pm-reveal" aria-labelledby="sim-heading">
        <div class="pm-section-head">
          <span class="pm-eyebrow">Interactive Protocol Walkthrough</span>
          <h2 id="sim-heading" class="pm-section-title">
            {{ isEn ? 'Interactive Protocol State Machine & Weak-Network Self-Healing' : '交互式协议演进与弱网自愈演示' }}
          </h2>
          <p class="pm-section-desc">
            {{
              isEn
                ? 'Switch between four real-world resilience scenarios or enable Auto-Play to inspect state transitions, hop routes, and live wire JSON frames:'
                : '点击上方标签切换四大真实工程场景，支持开启自动演练，逐步查看状态机迁移、链路路径以及线协议 JSON 载荷：'
            }}
          </p>
        </div>
        <ProtocolSimulator />
      </section>

      <!-- Dual-Lane Flow Control -->
      <section class="pm-section pm-reveal" aria-labelledby="dl-heading">
        <div class="pm-section-head">
          <span class="pm-eyebrow pm-eyebrow-cyan">Congestion &amp; Backpressure</span>
          <h2 id="dl-heading" class="pm-section-title">
            {{ isEn ? 'Why Large Snapshots Never Drop Connections Over Hotspots or VPNs' : '为什么在热点/VPN 下传大包依然不掉线？' }}
          </h2>
          <p class="pm-section-desc">
            <template v-if="isEn">
              Dual-lane priority queuing in <code>DataChannelSender</code> paired with <code>clientHeartbeat</code> drain protection ensures control frames are never starved by bulky payload chunks.
            </template>
            <template v-else>
              基于 <code>DataChannelSender</code> 的双车道优先级队列与 <code>clientHeartbeat</code> 排水保护机制，确保控制帧永不被大体积业务分片饿死。
            </template>
          </p>
        </div>
        <DualLaneVisualizer />
      </section>

      <!-- Quickstart Workbench -->
      <section class="pm-section pm-reveal" aria-labelledby="qs-heading">
        <div class="pm-section-head">
          <span class="pm-eyebrow">Developer Experience</span>
          <h2 id="qs-heading" class="pm-section-title">
            {{ isEn ? 'Integrate Into Your Project in 3 Minutes' : '3 分钟接入你的项目' }}
          </h2>
          <p class="pm-section-desc">
            {{
              isEn
                ? 'Whether validating a zero-backend offline PWA or shipping a full-stack app with ticket auth and binary plugins, start from the templates below:'
                : '无论你要快速验证一个无后端离线 PWA，还是构建带服务端票据鉴权与大文件扩展通道的完整产品，都可以直接套用下方模板：'
            }}
          </p>
        </div>
        <QuickstartWorkbench />
      </section>

      <!-- Bottom Luxury Callout Banner -->
      <section class="pm-section pm-reveal" :aria-label="isEn ? 'Get Started' : '开始构建'">
        <div ref="ctaBannerRef" class="pm-card pm-spotlight-card pm-cta-banner">
          <div class="pm-spotlight-layer" aria-hidden="true"></div>
          <div class="pm-spotlight-content pm-cta-banner-inner">
            <div>
              <span class="pm-eyebrow">Ready for Production</span>
              <h2 class="pm-cta-title">
                {{ isEn ? 'Bring Tournament-Grade Offline Sync to Your Next App' : '将赛场级离线协同内核注入你的下一款应用' }}
              </h2>
              <p class="pm-cta-sub">
                <template v-if="isEn">
                  Explore the integration guide, Ports &amp; Adapters backend contract, or the real-world <code>ScoutingPro27</code> decoupling blueprint.
                </template>
                <template v-else>
                  阅读完整接入指南、Ports &amp; Adapters 后端契约或 <code>ScoutingPro27</code> 实战解耦案例。
                </template>
              </p>
            </div>
            <div class="pm-cta-actions">
              <a class="pm-btn pm-btn-primary" :href="localePath('/guide/getting-started')">
                {{ isEn ? 'Start Building' : '立即开始接入' }}
              </a>
              <a class="pm-btn pm-btn-ghost" :href="localePath('/guide/build-from-scratch')">
                {{ isEn ? 'Build from Scratch' : '从零构建实战' }}
              </a>
              <a
                class="pm-btn pm-btn-ghost"
                href="https://github.com/Lucalmz/Prometheus-sync-core"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{ isEn ? 'GitHub Repo' : 'GitHub 仓库' }}
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.pm-landing-root {
  position: relative;
  min-height: 100vh;
  overflow-x: clip;
  background: var(--pm-bg);
}

.pm-obsidian-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 0;
}

.pm-dot-grid {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(148, 163, 184, 0.16) 1px, transparent 1px);
  background-size: 28px 28px;
  -webkit-mask-image: radial-gradient(ellipse 85% 65% at 50% 18%, black 30%, transparent 100%);
  mask-image: radial-gradient(ellipse 85% 65% at 50% 18%, black 30%, transparent 100%);
  opacity: 0.55;
}

.pm-aurora {
  position: absolute;
  border-radius: 50%;
  filter: blur(110px);
  opacity: 0.24;
  will-change: transform, opacity;
}

.pm-aurora-ember {
  width: 680px;
  height: 520px;
  top: -160px;
  left: -120px;
  background: radial-gradient(circle, rgba(245, 158, 11, 0.55), rgba(251, 191, 36, 0.14) 55%, transparent 75%);
}

.pm-aurora-ice {
  width: 640px;
  height: 520px;
  top: -80px;
  right: -140px;
  background: radial-gradient(circle, rgba(56, 189, 248, 0.42), rgba(103, 232, 249, 0.12) 55%, transparent 75%);
}

@media (prefers-reduced-motion: no-preference) {
  .pm-landing-root:not(.is-ambient-paused) .pm-aurora-ember {
    animation: pm-aurora-drift-a 16s ease-in-out infinite alternate;
  }

  .pm-landing-root:not(.is-ambient-paused) .pm-aurora-ice {
    animation: pm-aurora-drift-b 19s ease-in-out infinite alternate;
  }

  .pm-landing-root:not(.is-ambient-paused) .pm-live-dot {
    animation: pm-live-pulse 2.2s ease-in-out infinite;
  }
}

@keyframes pm-aurora-drift-a {
  from {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 0.22;
  }
  to {
    transform: translate3d(42px, 28px, 0) scale(1.08);
    opacity: 0.3;
  }
}

@keyframes pm-aurora-drift-b {
  from {
    transform: translate3d(0, 0, 0) scale(1);
    opacity: 0.2;
  }
  to {
    transform: translate3d(-46px, 24px, 0) scale(1.07);
    opacity: 0.28;
  }
}

@keyframes pm-live-pulse {
  0%,
  100% {
    opacity: 0.8;
    transform: scale(1);
  }
  50% {
    opacity: 1;
    transform: scale(1.3);
  }
}

.pm-landing-shell {
  position: relative;
  z-index: 1;
}

.pm-top-utility {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.pm-lang-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid rgba(251, 191, 36, 0.34);
  background: rgba(12, 14, 22, 0.82);
  color: var(--pm-text-body);
  font-size: 0.74rem;
  font-weight: 600;
  text-decoration: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, color 0.16s ease;
}

.pm-lang-pill:hover {
  border-color: var(--pm-gold);
  background: rgba(251, 191, 36, 0.1);
  color: var(--pm-text-strong);
}

.pm-lang-pill:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
}

.pm-lang-active {
  color: var(--pm-gold);
  font-weight: 700;
}

.pm-lang-sep {
  color: rgba(148, 163, 184, 0.45);
}

.pm-lang-target {
  color: var(--pm-cyan-bright);
}

.pm-ambient-toggle {
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(12, 14, 22, 0.72);
  color: var(--pm-text-muted);
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease;
}

.pm-ambient-toggle:hover {
  border-color: var(--pm-gold);
  color: var(--pm-gold);
}

.pm-ambient-toggle:focus-visible {
  outline: 2px solid var(--pm-gold);
  outline-offset: 2px;
}

.pm-hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr);
  gap: 36px;
  align-items: center;
  padding-top: 6px;
}

.pm-badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.pm-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--pm-gold);
  box-shadow: 0 0 8px rgba(251, 191, 36, 0.9);
}

.pm-pill-verified {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--pm-ok);
  background: var(--pm-ok-bg);
  border: 1px solid rgba(52, 211, 153, 0.45);
  border-radius: 999px;
  padding: 5px 12px;
}

.pm-hero-title {
  margin: 20px 0 16px;
  font-size: clamp(2.35rem, 4.4vw, 3.45rem);
  font-weight: 900;
  line-height: 1.08;
  letter-spacing: -0.025em;
}

.pm-hero-brand {
  display: inline-block;
  background: linear-gradient(125deg, #ffffff 10%, #fde68a 52%, #38bdf8 96%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.pm-hero-subline {
  display: block;
  margin-top: 12px;
  font-size: clamp(1.06rem, 1.85vw, 1.38rem);
  font-weight: 700;
  line-height: 1.38;
  color: var(--pm-text-strong);
}

.pm-hero-lead {
  margin: 0 0 28px;
  font-size: 1.02rem;
  line-height: 1.75;
  color: var(--pm-text-muted);
}

.pm-hero-lead strong {
  color: var(--pm-text-strong);
  font-weight: 700;
}

.pm-hero-cta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-stagger {
    animation: pm-hero-in 0.38s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  .pm-stagger-1 {
    animation-delay: 0s;
  }
  .pm-stagger-2 {
    animation-delay: 0.04s;
  }
  .pm-stagger-3 {
    animation-delay: 0.08s;
  }
  .pm-stagger-4 {
    animation-delay: 0.12s;
  }
}

@keyframes pm-hero-in {
  from {
    opacity: 0.92;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.pm-metric-card {
  border-top: 2px solid rgba(255, 255, 255, 0.14);
}

.pm-metric-inner {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.pm-metric-val {
  font-size: 1.65rem;
  font-weight: 900;
  font-family: var(--vp-font-family-mono);
  letter-spacing: -0.02em;
}

.pm-val-gold {
  color: var(--pm-gold);
}
.pm-val-emerald {
  color: var(--pm-ok);
}
.pm-val-cyan {
  color: var(--pm-cyan-bright);
}

.pm-metric-key {
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-metric-note {
  margin: 6px 0 0;
  font-size: 0.84rem;
  line-height: 1.58;
  color: var(--pm-text-muted);
}

.pm-boundary-yes {
  border-top: 3px solid var(--pm-ok);
}

.pm-boundary-no {
  border-top: 3px solid var(--pm-cyan);
}

.pm-card-h {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 14px;
  font-size: 1.06rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-marker-ok {
  color: var(--pm-ok);
}

.pm-marker-cyan {
  color: var(--pm-cyan-bright);
}

.pm-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 11px;
  font-size: 0.92rem;
  line-height: 1.65;
  color: var(--pm-text-muted);
}

.pm-list strong {
  color: var(--pm-text-strong);
}

.pm-cta-banner {
  border-color: rgba(251, 191, 36, 0.34);
  background: radial-gradient(circle at 85% 20%, rgba(56, 189, 248, 0.1), rgba(14, 16, 24, 0.92) 55%),
    linear-gradient(135deg, rgba(245, 158, 11, 0.08), rgba(7, 8, 13, 0.96));
}

.pm-cta-banner-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
}

.pm-cta-title {
  margin: 12px 0 6px;
  font-size: clamp(1.35rem, 2.2vw, 1.8rem);
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-cta-sub {
  margin: 0;
  font-size: 0.94rem;
  color: var(--pm-text-muted);
}

.pm-cta-sub code {
  font-family: var(--vp-font-family-mono);
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--pm-cyan-bright);
}

.pm-cta-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

@media (max-width: 960px) {
  .pm-hero-grid {
    grid-template-columns: 1fr;
  }
}

@media (forced-colors: active) {
  .pm-hero-brand {
    background: none;
    color: CanvasText;
  }
  .pm-obsidian-backdrop {
    display: none;
  }
}
</style>
