<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import NexaNavbar from './NexaNavbar.vue'
import NexaHeroBeams from './NexaHeroBeams.vue'
import NexaCoreOrb from './NexaCoreOrb.vue'
import NexaFeatureCard from './NexaFeatureCard.vue'
import CopyCodeButton from './CopyCodeButton.vue'
import { useIsEn, useLocalePath } from '../utils/i18n'

const isEn = useIsEn()
const localePath = useLocalePath()
const motionPaused = ref(false)

onMounted(() => {
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    motionPaused.value = true
  }
})

function toggleMotion(): void {
  motionPaused.value = !motionPaused.value
}

interface FeatureCardItem {
  label: string
  level: 1 | 2 | 3 | 4
  title: string
  bullets: string[]
  href: string
}

interface PillarItem {
  label: string
  href: string
  start: number
  bottom: number
  items: string[]
}

const featureCards = computed<FeatureCardItem[]>(() =>
  isEn.value
    ? [
        {
          label: 'Dual-Stack Signaling',
          level: 1,
          title: 'MQTT failover & LAN WebSocket with split-brain fencing.',
          bullets: ['PBKDF2-HMAC topic-v2 & fail-closed HMAC', 'Bounded Epoch Fencing & seamless takeover'],
          href: localePath('/architecture/signaling-and-election')
        },
        {
          label: 'Zero-Trust Security',
          level: 2,
          title: 'P-256 ECDH gates & AES-GCM virtual tunnel fallback.',
          bullets: ['Strict local SAS gate (no remote bypass)', 'Anti-replay encrypted tunnel hot cutback'],
          href: localePath('/guide/adapters')
        },
        {
          label: 'CRDT & Clock',
          level: 3,
          title: 'Chunked TinyBase CRDT & calibrated monotonic clock.',
          bullets: ['16 KiB safe chunks + dual-lane backpressure', 'HLC skew guard + IndexedDB cache'],
          href: localePath('/architecture/crdt-and-clock')
        },
        {
          label: 'Host-Agnostic Ports',
          level: 4,
          title: 'Zero framework lock-in via 8 clean host adapters.',
          bullets: ['Namespace-isolated topics & storage', 'Fits React, Vue, Electron & PWA'],
          href: localePath('/guide/getting-started')
        }
      ]
    : [
        {
          label: '双栈信令与仲裁',
          level: 1,
          title: 'MQTT + 局域网双发与确定性防脑裂选举',
          bullets: ['PBKDF2-HMAC topic-v2 与 fail-closed 验签', '有界 Epoch Fencing 与主备无感接管'],
          href: localePath('/architecture/signaling-and-election')
        },
        {
          label: '零信任加密门禁',
          level: 2,
          title: 'ECDH 密钥协商与虚拟隧道热切回',
          bullets: ['严格本地 SAS 门禁（禁远端自批准）', '防重放加密虚拟隧道与无感热切回'],
          href: localePath('/guide/adapters')
        },
        {
          label: 'CRDT 与校准时钟',
          level: 3,
          title: 'TinyBase 分片同步与单调防漂移时钟',
          bullets: ['16 KiB 安全分片 + 双车道背压流控', 'HLC 未来偏移拦截与 IndexedDB 落库'],
          href: localePath('/architecture/crdt-and-clock')
        },
        {
          label: '宿主解耦装配',
          level: 4,
          title: '零框架锁定，8 组端口快速嵌入',
          bullets: ['独立命名空间彻底隔离多应用', '适配 React / Vue / Electron / PWA'],
          href: localePath('/guide/getting-started')
        }
      ]
)

const negativePoints = computed(() =>
  isEn.value
    ? [
        'Fragile NAT hole punching silently drops weak-network peers',
        'Drifting client wall clocks corrupt CRDT LWW merge order',
        'Mobile backgrounding kills active hosts and splits rooms',
        'Large payload bursts starve pings and trigger false drops',
        'Business tables tightly coupled to WebRTC signaling glue'
      ]
    : [
        '弱网环境下 WebRTC NAT 穿透不稳定，易发生静默断连',
        '端侧系统时钟漂移直接破坏 CRDT LWW 最终一致顺序',
        '移动端切后台挂起套接字，导致主机掉线与房间脑裂',
        '大块业务分片阻塞心跳包，触发误判重连风暴',
        '业务状态代码与底层信令逻辑强耦合，难以跨项目复用'
      ]
)

const positivePoints = computed(() =>
  isEn.value
    ? [
        'IPv6-first ICE routing + AES-256-GCM virtual tunnel fallback',
        'RTT-calibrated monotonic clock + HLC future-skew guard',
        'Desktop Host-Star topology + retained Epoch Fencing locks',
        'Dual-lane priority queue lets heartbeats preempt bulk chunks',
        'Hexagonal Ports & Adapters backed by 260 passing kernel tests'
      ]
    : [
        'IPv6 直连优先优化 + AES-256-GCM 虚拟隧道自动兜底',
        'RTT 单调校准时钟 + HLC 超前偏移拦截守卫',
        '桌面端 Host-Star 拓扑 + 保留信标 Epoch Fencing 锁定',
        '双车道背压流控队列让心跳帧绝对抢占大块分片',
        'Ports & Adapters 六边形解耦，260 项内核测试全绿护航'
      ]
)

const pillars = computed<PillarItem[]>(() =>
  isEn.value
    ? [
        {
          label: 'L1 Signaling',
          href: localePath('/architecture/signaling-and-election'),
          start: 2.5,
          bottom: 7,
          items: ['MQTT Failover', 'LAN WebSocket', 'HMAC-SHA256', 'Epoch Fencing']
        },
        {
          label: 'L2 Transport',
          href: localePath('/architecture/overview'),
          start: 22.2,
          bottom: 9.08,
          items: ['P-256 ECDH + SAS', 'ICE Optimizer', 'AES-GCM Tunnel', 'Dual-Lane Queue']
        },
        {
          label: 'L3 State & Clock',
          href: localePath('/architecture/crdt-and-clock'),
          start: 41.8,
          bottom: 11.16,
          items: ['MergeableStore', '16 KiB Chunker', 'Calibrated Clock', 'IDB + HTTP Sync']
        },
        {
          label: 'L4 Host Ports',
          href: localePath('/guide/adapters'),
          start: 61.4,
          bottom: 13.24,
          items: ['Namespace Config', '8 Host Adapters', 'Room Runtime', 'Full TS Types']
        }
      ]
    : [
        {
          label: 'L1 信令与仲裁',
          href: localePath('/architecture/signaling-and-election'),
          start: 2.5,
          bottom: 7,
          items: ['MQTT Failover', 'LAN WebSocket', 'HMAC-SHA256', 'Epoch Fencing']
        },
        {
          label: 'L2 传输与安全',
          href: localePath('/architecture/overview'),
          start: 22.2,
          bottom: 9.08,
          items: ['P-256 ECDH + SAS', 'ICE 优先级优化', 'AES-GCM 虚拟隧道', '双车道背压流控']
        },
        {
          label: 'L3 状态与时间',
          href: localePath('/architecture/crdt-and-clock'),
          start: 41.8,
          bottom: 11.16,
          items: ['MergeableStore', '16 KiB 安全分片', '单调校准时钟', 'IDB + HTTP 快照']
        },
        {
          label: 'L4 宿主装配',
          href: localePath('/guide/adapters'),
          start: 61.4,
          bottom: 13.24,
          items: ['独立命名空间', '8 组宿主适配器', 'useSyncRoomRuntime', '完整 TypeScript API']
        }
      ]
)
</script>

<template>
  <div class="nexa-landing">
    <NexaNavbar />

    <main>
      <!-- =================================================================
           BAND 1: Full-Screen Dark Hero
           ================================================================= -->
      <section id="home" class="nexa-hero">
        <img
          class="nexa-hero-bg"
          :src="withBase('/images/hero-bg.jpg')"
          alt=""
          aria-hidden="true"
          fetchpriority="high"
        />
        <NexaHeroBeams :paused="motionPaused" />
        <div class="nexa-hero-fade" aria-hidden="true"></div>

        <button
          type="button"
          class="nexa-motion-toggle"
          @click="toggleMotion"
        >
          {{
            motionPaused
              ? isEn
                ? 'Play motion'
                : '播放背景动效'
              : isEn
                ? 'Pause motion'
                : '暂停背景动效'
          }}
        </button>

        <div class="nexa-hero-inner">
          <span class="nexa-grad-text nexa-hero-kicker">
            {{ isEn ? 'P2P WebRTC + TinyBase CRDT Sync Kernel' : 'P2P WebRTC + TinyBase CRDT 同步内核' }}
          </span>

          <h1 class="nexa-hero-title">
            {{ isEn ? 'Deterministic offline sync, built for weak networks.' : '弱网离线协同，由确定性内核驱动。' }}
          </h1>

          <p class="nexa-hero-desc">
            {{
              isEn
                ? 'A zero-framework TypeScript SDK unifying dual-stack signaling, host-backup election, ECDH security gates, and CRDT convergence.'
                : '零 UI 框架依赖的纯 TypeScript 同步 SDK。统一双栈信令、主备防脑裂、ECDH 安全门禁与 CRDT 状态收敛。'
            }}
          </p>

          <a :href="localePath('/guide/getting-started')" class="nexa-cta-btn nexa-hero-cta">
            <span class="nexa-cta-btn-inner nexa-hero-cta-inner">
              <span>{{ isEn ? 'Start Building' : '阅读快速上手' }}</span>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </span>
          </a>
        </div>
      </section>

      <!-- =================================================================
           BAND 2: Dark Hover-Expanding Feature Cards
           ================================================================= -->
      <section id="features" class="nexa-trusted">
        <img
          class="nexa-section-bg"
          :src="withBase('/images/features-bg.jpg')"
          alt=""
          aria-hidden="true"
          loading="lazy"
        />

        <div class="nexa-trusted-header">
          <h2 class="nexa-trusted-title">
            <span>{{ isEn ? 'Four core engines working in concert' : '四项核心引擎协同运转' }}</span>
            <br />
            <span class="nexa-grad-text">
              {{ isEn ? 'from first handshake to offline recovery.' : '覆盖断网到重连全链路。' }}
            </span>
          </h2>
          <p class="nexa-trusted-sub">
            {{
              isEn
                ? 'Framework-agnostic TypeScript kernel verified across 23 test suites and 260 kernel assertions. Select any module to open its docs.'
                : '不绑定任何前端框架，通过 23 组内核测试套、260 项工程验证。点击任意卡片直接进入对应技术文档。'
            }}
          </p>
        </div>

        <div class="nexa-cards-grid">
          <NexaFeatureCard
            v-for="card in featureCards"
            :key="card.label"
            :label="card.label"
            :level="card.level"
            :title="card.title"
            :bullets="card.bullets"
            :href="card.href"
          />
        </div>

        <div aria-hidden="true" class="nexa-trusted-bottom-fade"></div>
      </section>

      <!-- =================================================================
           BAND 3: Light Contrast Comparison (Freedom Cadence)
           ================================================================= -->
      <section id="compare" class="nexa-freedom">
        <div class="nexa-freedom-head">
          <span class="nexa-pill-label">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="9" stroke="#1c4eff" stroke-width="2" />
              <circle cx="12" cy="12" r="3.5" fill="#1c4eff" />
            </svg>
            <span>{{ isEn ? 'Deterministic Control' : '确定性控制' }}</span>
          </span>

          <h2 class="nexa-freedom-title">
            <span>{{ isEn ? 'Stop maintaining fragile sync glue.' : '告别脆弱的手写同步胶水。' }}</span>
            <br />
            <span class="nexa-grad-text nexa-grad-pb">
              {{ isEn ? 'Run on a verified kernel.' : '用工业级内核稳态运行。' }}
            </span>
          </h2>
        </div>

        <div class="nexa-freedom-grid">
          <div class="nexa-points-col nexa-points-neg">
            <div v-for="text in negativePoints" :key="text" class="nexa-point-row">
              <span class="nexa-point-icon nexa-icon-neg" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </span>
              <span class="nexa-point-text nexa-text-neg">{{ text }}</span>
            </div>
          </div>

          <div class="nexa-orb-col">
            <div class="nexa-orb-frame" :aria-label="isEn ? 'Rotating Prometheus Sync core lattice' : 'Prometheus Sync 旋转内核晶格'">
              <NexaCoreOrb :paused="motionPaused" />
            </div>
          </div>

          <div class="nexa-points-col nexa-points-pos">
            <div v-for="text in positivePoints" :key="text" class="nexa-point-row">
              <span class="nexa-point-icon nexa-icon-pos" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </span>
              <span class="nexa-point-text nexa-text-pos">{{ text }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- =================================================================
           BAND 4: Light 4-Layer Architecture Staircase (Precision Cadence)
           ================================================================= -->
      <section id="architecture" class="nexa-precision">
        <img
          class="nexa-section-bg"
          :src="withBase('/images/architecture-bg.svg')"
          alt=""
          aria-hidden="true"
          loading="lazy"
        />
        <div class="nexa-precision-overlay" aria-hidden="true"></div>

        <div class="nexa-precision-head">
          <span class="nexa-pill-label">
            <svg width="18" height="18" viewBox="0 0 17 16" fill="none" aria-hidden="true">
              <circle cx="8.5" cy="8" r="6.5" stroke="#1c4eff" stroke-width="1.4" />
              <rect x="8" y="0" width="1" height="3" fill="#1c4eff" />
              <rect x="8" y="13" width="1" height="3" fill="#1c4eff" />
              <rect x="0" y="7.5" width="3" height="1" fill="#1c4eff" />
              <rect x="14" y="7.5" width="3" height="1" fill="#1c4eff" />
            </svg>
            <span>{{ isEn ? 'Hexagonal Architecture' : '六边形分层架构' }}</span>
          </span>

          <h2 class="nexa-precision-title">
            <span class="nexa-precision-line">{{ isEn ? 'Four strict layers, zero upward coupling.' : '四层严格解耦，单向依赖。' }}</span>
            <span class="nexa-grad-text nexa-grad-pb">
              {{ isEn ? 'Jump straight into every layer.' : '点击任意层级直达深度文档。' }}
            </span>
          </h2>

          <p class="nexa-precision-sub">
            {{
              isEn
                ? 'Every boundary from encrypted signaling to host adapters is documented with wire contracts and runnable recipes.'
                : '从签名信令、安全门禁、CRDT 分片到宿主适配器，每一层都有清晰边界、线协议定义与可运行示例。'
            }}
          </p>
        </div>

        <!-- Desktop 4-Step Ascending Staircase -->
        <div class="nexa-staircase-wrap">
          <div class="nexa-desktop-staircase">
            <div
              v-for="pillar in pillars"
              :key="pillar.label"
              class="nexa-pillar-col"
              :style="{
                insetInlineStart: `${pillar.start}%`,
                bottom: `${pillar.bottom}vw`
              }"
            >
              <a :href="pillar.href" class="nexa-pillar-chip">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="nexa-chip-mark">
                  <circle cx="12" cy="12" r="8.5" stroke="#1c4eff" stroke-width="1.9" />
                  <circle cx="12" cy="12" r="3.2" fill="#ac24ff" />
                </svg>
                <span>{{ pillar.label }}</span>
              </a>

              <div class="nexa-pillar-stem-wrap">
                <div class="nexa-grad-line-bg nexa-pillar-stem"></div>
                <div class="nexa-pillar-items">
                  <span v-for="item in pillar.items" :key="item" class="nexa-pillar-item">
                    {{ item }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Mobile Alternating Stack -->
          <div class="nexa-mobile-staircase">
            <div
              v-for="(pillar, idx) in pillars"
              :key="pillar.label"
              class="nexa-mobile-pillar"
              :class="{ 'is-end': idx % 2 === 1 }"
            >
              <a :href="pillar.href" class="nexa-pillar-chip nexa-pillar-chip-sm">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class="nexa-chip-mark">
                  <circle cx="12" cy="12" r="8.5" stroke="#1c4eff" stroke-width="1.9" />
                  <circle cx="12" cy="12" r="3.2" fill="#ac24ff" />
                </svg>
                <span>{{ pillar.label }}</span>
              </a>
              <div class="nexa-mobile-stem-row" :class="{ 'is-reverse': idx % 2 === 1 }">
                <div class="nexa-grad-line-bg nexa-mobile-stem"></div>
                <div class="nexa-mobile-items" :class="{ 'is-end': idx % 2 === 1 }">
                  <span v-for="item in pillar.items" :key="item" class="nexa-mobile-item">
                    {{ item }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- =================================================================
           BAND 5: Dark Closing CTA & Docs Footer
           ================================================================= -->
      <section class="nexa-closing">
        <div class="nexa-closing-glow" aria-hidden="true"></div>
        <div class="nexa-closing-inner">
          <h2 class="nexa-closing-title">
            {{ isEn ? 'Ready to ship offline-first P2P sync?' : '准备为你的应用接入离线协同内核？' }}
          </h2>
          <p class="nexa-closing-desc">
            {{
              isEn
                ? 'Install the runtime dependencies and follow the step-by-step integration guide or full API reference.'
                : '安装运行时依赖，按照集成指南或完整 API 参考文档在数小时内完成接入。'
            }}
          </p>

          <div class="nexa-install-box">
            <span class="nexa-install-dollar" aria-hidden="true">$</span>
            <code class="nexa-install-cmd">npm i prometheus-sync</code>
            <CopyCodeButton
              text="npm i prometheus-sync"
              :label="isEn ? 'Copy install command' : '复制安装命令'"
            />
          </div>

          <div class="nexa-closing-actions">
            <a :href="localePath('/guide/getting-started')" class="nexa-cta-btn">
              <span class="nexa-cta-btn-inner nexa-closing-cta-inner">
                {{ isEn ? 'Read Getting Started' : '进入快速上手' }}
              </span>
            </a>
          </div>

          <footer class="nexa-closing-footer">
            <nav class="nexa-footer-links" :aria-label="isEn ? 'Documentation links' : '文档导航'">
              <a :href="localePath('/guide/getting-started')">{{ isEn ? 'Getting Started' : '快速上手' }}</a>
              <a :href="localePath('/guide/adapters')">{{ isEn ? 'Host Adapters' : '宿主适配器' }}</a>
              <a :href="localePath('/guide/build-from-scratch')">{{ isEn ? 'Build from Scratch' : '从零实战' }}</a>
              <a :href="localePath('/architecture/overview')">{{ isEn ? 'Architecture' : '架构原理解析' }}</a>
              <a :href="localePath('/api')">{{ isEn ? 'API Reference' : 'API 文档' }}</a>
              <a href="https://github.com/Lucalmz/Prometheus-sync-core" target="_blank" rel="noreferrer">GitHub</a>
              <a href="https://www.npmjs.com/package/prometheus-sync" target="_blank" rel="noreferrer">npm</a>
            </nav>
            <p class="nexa-footer-meta">
              {{
                isEn
                  ? 'MIT Licensed · prometheus-sync@0.2.0 · Verified SLSA Provenance'
                  : 'MIT 开源协议 · prometheus-sync@0.2.0 · SLSA Provenance 已验证'
              }}
            </p>
          </footer>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.nexa-landing {
  position: relative;
  min-height: 100svh;
  font-family: var(--vp-font-family-base);
  overflow-x: clip;
}

/* --------------------------------------------------------------------------
   BAND 1: Full-Screen Hero
   -------------------------------------------------------------------------- */
.nexa-hero {
  position: relative;
  display: flex;
  min-height: 100svh;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 104px 20px 80px;
  background-color: #05020d;
}

.nexa-hero-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.nexa-hero-fade {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  z-index: 1;
  height: 200px;
  background: linear-gradient(to bottom, transparent, #05020d);
  pointer-events: none;
}

.nexa-hero-inner {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22px;
  max-width: 780px;
  text-align: center;
}

.nexa-hero-kicker {
  font-size: clamp(15px, 1.3vw, 19px);
  font-weight: 500;
  letter-spacing: -0.01em;
}

.nexa-hero-title {
  margin: 0;
  font-size: clamp(34px, 4.4vw, 60px);
  line-height: 1.12;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: #ffffff;
}

.nexa-hero-desc {
  margin: 0;
  max-width: 58ch;
  font-size: clamp(15px, 1.2vw, 19px);
  line-height: 1.6;
  color: #c2b6e6;
}

.nexa-hero-cta {
  margin-top: 8px;
}

.nexa-hero-cta-inner {
  padding: 13px 28px;
  font-size: 0.98rem;
}

.nexa-motion-toggle {
  position: absolute;
  inset-inline-end: 20px;
  inset-block-end: 20px;
  z-index: 4;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(189, 174, 231, 0.24);
  background: rgba(10, 5, 22, 0.58);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #cfc4ee;
  font-size: 0.76rem;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 180ms ease, color 180ms ease, background-color 180ms ease;
}

.nexa-motion-toggle:hover {
  border-color: rgba(200, 111, 255, 0.55);
  color: #ffffff;
  background: rgba(20, 12, 42, 0.8);
}

.nexa-motion-toggle:focus-visible {
  outline: 2px solid #5c82ff;
  outline-offset: 2px;
}

/* --------------------------------------------------------------------------
   BAND 2: Dark Feature Cards Showcase
   -------------------------------------------------------------------------- */
.nexa-trusted {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(56px, 7vw, 104px);
  padding: clamp(92px, 11vw, 160px) clamp(16px, 4vw, 40px) clamp(110px, 12vw, 170px);
  background-color: #060312;
  overflow: hidden;
}

.nexa-section-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}

.nexa-trusted-header {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  width: 100%;
  max-width: 1200px;
  text-align: center;
}

.nexa-trusted-title {
  margin: 0;
  font-size: clamp(30px, 4vw, 54px);
  line-height: 1.18;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: #ffffff;
}

.nexa-trusted-sub {
  margin: 0;
  max-width: 60ch;
  font-size: clamp(15px, 1.2vw, 18px);
  line-height: 1.6;
  color: #cfc4ee;
}

.nexa-cards-grid {
  position: relative;
  z-index: 2;
  display: grid;
  width: 100%;
  max-width: 1220px;
  grid-template-columns: 1fr;
  gap: 16px;
}

@media (min-width: 640px) {
  .nexa-cards-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1080px) {
  .nexa-cards-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.nexa-trusted-bottom-fade {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  z-index: 1;
  height: 180px;
  background: linear-gradient(to bottom, transparent, var(--nexa-band-light-bg));
  pointer-events: none;
}

/* --------------------------------------------------------------------------
   BAND 3: Light Contrast Comparison (Freedom Cadence)
   -------------------------------------------------------------------------- */
.nexa-freedom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 44px;
  background-color: var(--nexa-band-light-bg);
  padding: clamp(56px, 7vw, 96px) clamp(16px, 3vw, 40px);
  transition: background-color 0.25s ease;
}

.nexa-freedom-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  text-align: center;
}

.nexa-pill-label {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  border-radius: 999px;
  background-color: var(--nexa-band-light-chip-bg);
  border: 1px solid var(--nexa-band-light-border);
  padding: 10px 20px;
  font-size: clamp(14px, 1.1vw, 17px);
  font-weight: 500;
  color: var(--nexa-band-light-text);
}

.nexa-freedom-title {
  margin: 0;
  font-size: clamp(30px, 4vw, 54px);
  line-height: 1.15;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--nexa-band-light-text);
}

.nexa-grad-pb {
  display: inline-block;
  padding-bottom: 4px;
}

.nexa-freedom-grid {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px 36px;
  width: 100%;
  max-width: 1320px;
  padding-inline: clamp(0px, 2vw, 32px);
}

@media (min-width: 1024px) {
  .nexa-freedom-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
  }
}

.nexa-points-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.nexa-points-neg {
  order: 2;
}

.nexa-orb-col {
  order: 1;
  display: flex;
  justify-content: center;
}

.nexa-points-pos {
  order: 3;
}

@media (min-width: 1024px) {
  .nexa-points-neg,
  .nexa-orb-col,
  .nexa-points-pos {
    order: initial;
  }
}

.nexa-point-row {
  display: flex;
  align-items: center;
  gap: 12px;
  border-radius: 18px;
  background-color: var(--nexa-band-light-card);
  border: 1px solid var(--nexa-band-light-border);
  box-shadow: var(--nexa-band-light-shadow);
  padding: clamp(12px, 1vw, 16px) clamp(14px, 1.3vw, 20px);
}

.nexa-point-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: clamp(18px, 1.3vw, 20px);
  height: clamp(18px, 1.3vw, 20px);
  flex-shrink: 0;
}

.nexa-icon-neg {
  color: var(--nexa-band-light-muted);
}

.nexa-icon-pos {
  color: var(--vp-c-brand-1);
}

.nexa-point-text {
  font-size: clamp(13.5px, 1.08vw, 16px);
  line-height: 1.48;
}

.nexa-text-neg {
  color: var(--nexa-band-light-muted);
}

.nexa-text-pos {
  color: var(--nexa-band-light-text);
  font-weight: 500;
}

.nexa-orb-frame {
  position: relative;
  width: clamp(230px, 23.5vw, 390px);
  height: clamp(230px, 23.5vw, 390px);
  border-radius: 50%;
  overflow: visible;
}

/* --------------------------------------------------------------------------
   BAND 4: Light 4-Layer Architecture Staircase (Precision Cadence)
   -------------------------------------------------------------------------- */
.nexa-precision {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(36px, 4.5vw, 58px);
  padding: clamp(64px, 8vw, 120px) clamp(16px, 4vw, 60px) clamp(64px, 6vw, 96px);
  background-color: var(--nexa-band-light-bg);
  text-align: center;
  overflow: hidden;
}

.nexa-precision-overlay {
  position: absolute;
  inset: 0;
  background: var(--nexa-arch-overlay);
  pointer-events: none;
}

.nexa-precision-head {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.nexa-precision-title {
  margin: 22px 0 0;
  max-width: clamp(680px, 62vw, 920px);
  font-size: clamp(28px, 4vw, 54px);
  line-height: 1.15;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: var(--nexa-band-light-text);
}

.nexa-precision-line {
  display: block;
}

.nexa-precision-sub {
  margin: 20px 0 0;
  max-width: 58ch;
  font-size: clamp(15px, 1.2vw, 18.5px);
  line-height: 1.6;
  color: var(--nexa-band-light-muted);
}

.nexa-staircase-wrap {
  position: relative;
  z-index: 2;
  width: 100%;
  max-width: 1180px;
}

.nexa-desktop-staircase {
  position: relative;
  display: none;
  width: 100%;
  height: clamp(360px, 31vw, 460px);
}

@media (min-width: 760px) {
  .nexa-desktop-staircase {
    display: block;
  }
}

.nexa-pillar-col {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.nexa-pillar-chip {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  border-radius: 20px;
  background: var(--nexa-band-light-pill-bg);
  border: 1px solid var(--nexa-band-light-border);
  box-shadow: var(--nexa-band-light-shadow);
  padding: clamp(10px, 1vw, 14px) clamp(16px, 1.6vw, 24px);
  font-size: clamp(14px, 1.15vw, 17px);
  font-weight: 600;
  color: var(--nexa-band-light-text);
  text-decoration: none;
  white-space: nowrap;
  transition:
    transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.22s ease,
    box-shadow 0.22s ease;
}

.nexa-pillar-chip:hover {
  transform: translateY(-2px);
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 12px 30px rgba(28, 78, 255, 0.16);
}

.nexa-pillar-chip:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 3px;
}

.nexa-chip-mark {
  width: 17px;
  height: 17px;
  flex-shrink: 0;
}

.nexa-pillar-stem-wrap {
  position: relative;
  margin-top: 8px;
}

.nexa-pillar-stem {
  width: 1px;
  height: clamp(140px, 14vw, 200px);
}

.nexa-pillar-items {
  position: absolute;
  inset-inline-start: clamp(16px, 1.8vw, 26px);
  inset-block-start: 6px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  color: var(--nexa-band-light-text);
}

.nexa-pillar-item {
  padding: 6px 10px;
  font-size: clamp(13.5px, 1.05vw, 15.5px);
  font-weight: 500;
  white-space: nowrap;
}

.nexa-mobile-staircase {
  display: flex;
  flex-direction: column;
  gap: 32px;
  width: 100%;
}

@media (min-width: 760px) {
  .nexa-mobile-staircase {
    display: none;
  }
}

.nexa-mobile-pillar {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.nexa-mobile-pillar.is-end {
  align-items: flex-end;
}

.nexa-pillar-chip-sm {
  font-size: 15px;
  padding: 10px 18px;
}

.nexa-mobile-stem-row {
  display: flex;
  gap: 16px;
  margin-top: 14px;
}

.nexa-mobile-stem-row.is-reverse {
  flex-direction: row-reverse;
}

.nexa-mobile-stem {
  width: 1px;
  min-height: 120px;
  flex-shrink: 0;
}

.nexa-mobile-items {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.nexa-mobile-items.is-end {
  align-items: flex-end;
}

.nexa-mobile-item {
  padding-block: 7px;
  font-size: 14.5px;
  font-weight: 500;
  color: var(--nexa-band-light-text);
}

/* --------------------------------------------------------------------------
   BAND 5: Dark Closing CTA & Docs Footer
   -------------------------------------------------------------------------- */
.nexa-closing {
  position: relative;
  overflow: hidden;
  background: #060312;
  padding: clamp(72px, 8vw, 112px) 20px 56px;
  color: #ffffff;
  text-align: center;
}

.nexa-closing-glow {
  position: absolute;
  inset-inline: 50%;
  inset-block-start: -120px;
  width: min(860px, 120vw);
  height: 360px;
  transform: translateX(-50%);
  background: radial-gradient(ellipse at center, rgba(28, 78, 255, 0.28), rgba(172, 36, 255, 0.16) 45%, transparent 72%);
  pointer-events: none;
}

.nexa-closing-inner {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22px;
  max-width: 820px;
  margin-inline: auto;
}

.nexa-closing-title {
  margin: 0;
  font-size: clamp(28px, 3.6vw, 46px);
  line-height: 1.18;
  font-weight: 600;
  letter-spacing: -0.025em;
  color: #ffffff;
}

.nexa-closing-desc {
  margin: 0;
  max-width: 54ch;
  font-size: clamp(15px, 1.15vw, 18px);
  line-height: 1.6;
  color: #cfc4ee;
}

.nexa-install-box {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  padding: 9px 12px 9px 18px;
  border-radius: 999px;
  background: rgba(20, 14, 42, 0.9);
  border: 1px solid rgba(189, 174, 231, 0.22);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}

.nexa-install-dollar {
  font-family: var(--vp-font-family-mono);
  font-size: 0.9rem;
  font-weight: 700;
  color: #c86fff;
}

.nexa-install-cmd {
  font-family: var(--vp-font-family-mono);
  font-size: 0.88rem;
  color: #e9e4ff;
}

.nexa-closing-actions {
  margin-top: 6px;
}

.nexa-closing-cta-inner {
  padding: 13px 30px;
  font-size: 0.98rem;
}

.nexa-closing-footer {
  width: 100%;
  margin-top: 44px;
  padding-top: 28px;
  border-top: 1px solid rgba(189, 174, 231, 0.14);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.nexa-footer-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px 24px;
}

.nexa-footer-links a {
  font-size: 0.9rem;
  font-weight: 500;
  color: #cfc4ee;
  text-decoration: none;
  transition: color 0.16s ease;
}

.nexa-footer-links a:hover {
  color: #ffffff;
}

.nexa-footer-meta {
  margin: 0;
  font-size: 0.82rem;
  color: #8f82b8;
}

@media (prefers-reduced-motion: reduce) {
  .nexa-pillar-chip {
    transition: none;
  }
}
</style>
