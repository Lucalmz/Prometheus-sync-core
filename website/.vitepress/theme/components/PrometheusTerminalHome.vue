<script setup lang="ts">
import { computed, ref } from 'vue'
import { withBase } from 'vitepress'
import TerminalNavbar from './TerminalNavbar.vue'
import ScrambleText from './ScrambleText.vue'
import PrometheusHandCanvas from './PrometheusHandCanvas.vue'
import WorkflowTerminal from './WorkflowTerminal.vue'
import KernelFeatureWidgets from './KernelFeatureWidgets.vue'
import DitherScrollBanner from './DitherScrollBanner.vue'
import { copyToClipboard, uniqueStatusMessage } from '../utils/clipboard'
import { usePrometheusLocale } from '../utils/locale'

const { isZh } = usePrometheusLocale()

const INSTALL_CMD = 'npm i prometheus-sync'
const heroState = ref<'idle' | 'ok' | 'fail'>('idle')
const heroCopyStatus = ref('')
const bottomState = ref<'idle' | 'ok' | 'fail'>('idle')
const bottomCopyStatus = ref('')
let heroTimer: ReturnType<typeof setTimeout> | null = null
let bottomTimer: ReturnType<typeof setTimeout> | null = null

const heroCopyLabel = computed(() => {
  if (heroState.value === 'ok') return isZh.value ? '已复制' : 'COPIED'
  if (heroState.value === 'fail') return isZh.value ? '失败' : 'FAILED'
  return isZh.value ? '复制' : 'COPY'
})

const bottomCopyLabel = computed(() => {
  if (bottomState.value === 'ok') return isZh.value ? '已复制' : 'COPIED'
  if (bottomState.value === 'fail') return isZh.value ? '失败' : 'FAILED'
  return isZh.value ? '复制' : 'COPY'
})

async function copyHeroCmd(): Promise<void> {
  const ok = await copyToClipboard(INSTALL_CMD)
  if (heroTimer) clearTimeout(heroTimer)
  heroState.value = ok ? 'ok' : 'fail'
  heroCopyStatus.value = uniqueStatusMessage(ok ? (isZh.value ? '已复制' : 'Copied') : isZh.value ? '复制失败' : 'Copy failed')
  heroTimer = setTimeout(() => {
    heroState.value = 'idle'
    heroCopyStatus.value = ''
  }, 1600)
}

async function copyBottomCmd(): Promise<void> {
  const ok = await copyToClipboard(INSTALL_CMD)
  if (bottomTimer) clearTimeout(bottomTimer)
  bottomState.value = ok ? 'ok' : 'fail'
  bottomCopyStatus.value = uniqueStatusMessage(ok ? (isZh.value ? '已复制' : 'Copied') : isZh.value ? '复制失败' : 'Copy failed')
  bottomTimer = setTimeout(() => {
    bottomState.value = 'idle'
    bottomCopyStatus.value = ''
  }, 1600)
}

const features = computed(() =>
  isZh.value
    ? [
        {
          index: '01',
          widget: 'signaling' as const,
          title: '双栈混合信令 (v2)',
          body: '公网 MQTT 故障切换与局域网 WebSocket 双发，PBKDF2-HMAC 派生主题哈希（topic-v2），fail-closed 验签配合 Nonce LRU 防重放。'
        },
        {
          index: '02',
          widget: 'election' as const,
          title: '确定性主备选举',
          body: '全序权威仲裁、保留任期信标与优雅 HOST_LEAVING 退场，彻底把脑裂挡在房间外面。'
        },
        {
          index: '03',
          widget: 'queue' as const,
          title: '双车道背压流控',
          body: '心跳与时钟探测帧抢占 16 KiB CRDT 大包分片，慢网突发流量也不会把在线节点误踢下线。'
        },
        {
          index: '04',
          widget: 'sas' as const,
          title: 'ECDH + SAS 信任门禁',
          body: 'P-256 密钥交换配严格本地 SAS 确认队列，禁止远端自批准与指纹篡改。未核验对端全程隔离。'
        },
        {
          index: '05',
          widget: 'tunnel' as const,
          title: '虚拟隧道自动兜底',
          body: '无 TURN 且 UDP 受限时自动切入 AES-256-GCM 隧道（带方向标签与 IV/序号防重放），直连恢复后静默热切回。'
        },
        {
          index: '06',
          widget: 'clock' as const,
          title: '校准时钟 + HLC 守卫',
          body: '基于 performance.now() 单调递增并由 Host RTT 锚定。越过 MAX_CLOCK_SKEW_MS 的未来时间戳直接拦截。'
        }
      ]
    : [
        {
          index: '01',
          widget: 'signaling' as const,
          title: 'Dual-stack signaling (v2)',
          body: 'Public MQTT failover and LAN WebSocket fire together using PBKDF2-HMAC topic-v2 hashes, fail-closed HMAC checks, and a nonce LRU.'
        },
        {
          index: '02',
          widget: 'election' as const,
          title: 'Deterministic election',
          body: 'Total-order authority arbitration, retained epoch beacons and graceful HOST_LEAVING keep split-brain out of your room.'
        },
        {
          index: '03',
          widget: 'queue' as const,
          title: 'Dual-lane backpressure',
          body: 'Heartbeats and clock sync frames jump straight ahead of 16 KiB CRDT chunks so large bursts never drop a live peer.'
        },
        {
          index: '04',
          widget: 'sas' as const,
          title: 'ECDH + SAS trust gate',
          body: 'P-256 key exchange with strict local-only SAS confirmation. Remote self-approval and fingerprint spoofing are blocked.'
        },
        {
          index: '05',
          widget: 'tunnel' as const,
          title: 'Virtual tunnel fallback',
          body: 'When strict Wi-Fi blocks UDP without TURN, traffic drops into an anti-replay, direction-tagged AES-256-GCM tunnel and cuts back silently.'
        },
        {
          index: '06',
          widget: 'clock' as const,
          title: 'Calibrated clock + HLC guard',
          body: 'Monotonic performance.now() time anchored by Host RTT. Inbound timestamps past MAX_CLOCK_SKEW_MS get quarantined.'
        }
      ]
)

const changelog = computed(() =>
  isZh.value
    ? [
        {
          tag: 'v0.3.1',
          text: '强制 ECDSA 控制面完整签名防去签绕过、发现期即时心跳签名与客户端防跳变护盾，24 组 / 275 项内核测试全绿。',
          time: '当前'
        },
        {
          tag: 'v0.3.0',
          text: 'Host 控制面 ECDSA P-256 签名、防劫持 Epoch Fencing、QR 指纹钉扎（&hp=）与旧码见证迁移。',
          time: '历史'
        },
        {
          tag: 'v0.2.1',
          text: 'CRDT 60 KiB keepalive 字节守卫、持久化冲刷安全与 Fail-Closed 入站鉴权钩子。',
          time: '历史'
        },
        {
          tag: 'v0.2.0',
          text: '全面底层安全加固（R1–R17）、Wire Protocol v2 PBKDF2-HMAC 主题哈希升级。',
          time: '历史'
        },
        {
          tag: 'v0.1.1',
          text: '接入 npm OIDC 可信发布并附带独立 API.md 接口文档。',
          time: '历史'
        },
        {
          tag: 'v0.1.0',
          text: '零框架依赖同步内核 SDK 首次公开发布。',
          time: '发布'
        }
      ]
    : [
        {
          tag: 'v0.3.1',
          text: 'Enforced full ECDSA signatures against pin-stripping, signed discovery heartbeats, and client jump bounds (24 suites / 275 tests).',
          time: 'now'
        },
        {
          tag: 'v0.3.0',
          text: 'ECDSA P-256 host authority signing, anti-hijack epoch fencing, QR key pinning (&hp=), and witness migration.',
          time: 'prev'
        },
        {
          tag: 'v0.2.1',
          text: '60 KiB CRDT keepalive byte guard, safe persistence flush, and fail-closed inbound auth hook.',
          time: 'prev'
        },
        {
          tag: 'v0.2.0',
          text: 'Kernel security hardening (R1–R17) and Wire Protocol v2 PBKDF2-HMAC topic derivation.',
          time: 'prev'
        },
        {
          tag: 'v0.1.1',
          text: 'OIDC trusted publishing on npm and standalone API.md reference.',
          time: 'prev'
        },
        {
          tag: 'v0.1.0',
          text: 'Initial public release of the standalone zero-framework sync kernel.',
          time: 'release'
        }
      ]
)

const modes = computed(() =>
  isZh.value
    ? [
        {
          name: 'offline-first',
          price: '0',
          unit: '后端路由',
          recommended: false,
          items: [
            '公网 MQTT 自动故障切换',
            'IndexedDB 离线冷启动',
            '纯客户端 P2P + CRDT'
          ],
          cta: '[ 查看快速开始 ]',
          href: '/docs#quickstart'
        },
        {
          name: 'host-star',
          price: '3',
          unit: '可选后端接口',
          recommended: true,
          items: [
            '局域网 WS /ws/signal/{room}',
            '短期绑定公钥的握手票据',
            'CRDT 快照 + 409 任期围栏',
            '零前端 UI 框架锁定'
          ],
          cta: '[ 阅读 API 文档 ]',
          href: '/docs#backend-contract'
        },
        {
          name: 'custom ports',
          price: '8',
          unit: '宿主适配器',
          recommended: false,
          items: [
            '接入自有鉴权与 JWT 体系',
            '自定义 DataChannel 插件',
            '差量同步排除表规则',
            '完整 TypeScript .d.ts 导出'
          ],
          cta: '[ 查看端口定义 ]',
          href: '/docs#adapters'
        }
      ]
    : [
        {
          name: 'offline-first',
          price: '0',
          unit: 'backend routes',
          recommended: false,
          items: [
            'public MQTT failover',
            'IndexedDB cold hydration',
            'pure client P2P + CRDT'
          ],
          cta: '[ read quickstart ]',
          href: '/docs#quickstart'
        },
        {
          name: 'host-star',
          price: '3',
          unit: 'optional endpoints',
          recommended: true,
          items: [
            'LAN WS /ws/signal/{room}',
            'short-lived handshake tickets',
            'CRDT snapshot + 409 fencing',
            'zero UI framework lock-in'
          ],
          cta: '[ read api docs ]',
          href: '/docs#backend-contract'
        },
        {
          name: 'custom ports',
          price: '8',
          unit: 'host adapters',
          recommended: false,
          items: [
            'bring your own auth & JWT',
            'custom DataChannel plugins',
            'excluded diff table rules',
            'full TypeScript .d.ts surface'
          ],
          cta: '[ inspect ports ]',
          href: '/docs#adapters'
        }
      ]
)

const asciiLogo = ` ____  ____   ___  __  __ _____ _____ _   _ _____ _   _  ____
|  _ \\|  _ \\ / _ \\|  \\/  | ____|_   _| | | | ____| | | |/ ___|
| |_) | |_) | | | | |\\/| |  _|   | | | |_| |  _| | | | |\\___ \\
|  __/|  _ <| |_| | |  | | |___  | | |  _  | |___| |_| | ___) |
|_|   |_| \\_\\\\___/|_|  |_|_____| |_| |_| |_|_____|\\___/ |____/`
</script>

<template>
  <div class="prom-home">
    <TerminalNavbar mode="home" />

    <main id="top">
      <!-- HERO -->
      <section class="prom-hero prom-container">
        <div class="prom-hero-left">
          <div class="prom-status-badge">
            <span class="prom-status-sq" aria-hidden="true"></span>
            <span>{{ isZh ? 'V0.3.1 — 已发布 NPM · MIT 开源' : 'V0.3.1 — ON NPM · MIT LICENSED' }}</span>
          </div>

          <h1 class="prom-hero-h1">
            <span class="prom-h1-line"><ScrambleText :text="isZh ? '无需服务器' : 'Sync P2P state'" :delay="40" /></span>
            <span class="prom-h1-line"><ScrambleText :text="isZh ? '直接同步' : 'without a'" :delay="140" /></span>
            <span class="prom-h1-line prom-h1-accent">
              <ScrambleText :text="isZh ? 'P2P 状态。' : 'server.'" :delay="240" /><span class="prom-caret" aria-hidden="true"></span>
            </span>
          </h1>

          <p class="prom-hero-lead">
            {{
              isZh
                ? 'Prometheus 把 WebRTC、TinyBase CRDT、主备选举和单调校准时钟收进一个纯 TypeScript 内核。零框架锁定，也不用养一台中心状态服务器。'
                : 'Prometheus wires WebRTC, TinyBase CRDTs, host election and calibrated clocks into one TypeScript kernel. Zero framework lock-in, no central state server to babysit.'
            }}
          </p>

          <div class="prom-hero-ctas">
            <div class="prom-copy-cta-wrap">
              <button
                type="button"
                class="prom-btn-solid"
                :aria-label="isZh ? '复制 npm 安装命令' : 'Copy npm install command'"
                @click="copyHeroCmd"
              >
                <span class="prom-btn-cmd">$ {{ INSTALL_CMD }}</span>
                <span class="prom-btn-sep" aria-hidden="true"></span>
                <span class="prom-btn-tag">{{ heroCopyLabel }}</span>
              </button>
              <span class="sr-only" role="status">{{ heroCopyStatus }}</span>
            </div>

            <a
              :href="withBase('/docs')"
              target="_blank"
              rel="noopener noreferrer"
              class="prom-btn-outline"
            >
              {{ isZh ? '[ 阅读文档 ]' : '[ read the docs ]' }}
            </a>
          </div>
        </div>

        <div class="prom-hero-right">
          <PrometheusHandCanvas />
        </div>
      </section>

      <div class="prom-container">
        <div class="dither-line" aria-hidden="true"></div>
      </div>

      <!-- SECTION 01: WORKFLOW -->
      <section id="workflow" class="prom-section prom-container">
        <div class="prom-split">
          <div class="prom-split-left">
            <div class="prom-eyebrow">{{ isZh ? '// 01 — 工作流' : '// 01 — workflow' }}</div>
            <h2 class="prom-h2">
              <ScrambleText :text="isZh ? '三行调用，就是全部手册。' : `Three calls. That's the whole kernel.`" />
            </h2>
            <p class="prom-body">
              {{
                isZh
                  ? '隔离命名空间，插上你关心的宿主端口，挂载房间运行时。信令自动容灾切换，时钟向主机校准，通道连上的那一秒 CRDT 就开始收敛。'
                  : 'Isolate a namespace, plug in the host ports you care about and attach a room runtime. Signaling fails over quietly, clocks calibrate against the host and CRDTs converge the second a socket opens.'
              }}
            </p>
          </div>

          <div class="prom-split-right">
            <WorkflowTerminal />
          </div>
        </div>
      </section>

      <!-- SECTION 02: KERNEL -->
      <section id="kernel" class="prom-section prom-container">
        <div class="prom-eyebrow">{{ isZh ? '// 02 — 内核' : '// 02 — kernel' }}</div>
        <h2 class="prom-h2 prom-h2-wide">
          <ScrambleText :text="isZh ? '同步层该有的都在，多余的一个没有。' : `Everything your sync layer needs. Nothing it doesn't.`" />
        </h2>

        <div class="prom-feature-grid">
          <article v-for="feat in features" :key="feat.index" class="prom-feature-cell">
            <KernelFeatureWidgets :variant="feat.widget" />
            <div class="prom-feature-idx">{{ feat.index }}</div>
            <h3 class="prom-feature-title">{{ feat.title }}</h3>
            <p class="prom-feature-body">{{ feat.body }}</p>
          </article>
        </div>
      </section>

      <!-- SCROLL-LINKED 1-BIT DITHER BANNER -->
      <DitherScrollBanner text="SYNC IT." />

      <!-- SECTION 03: CHANGELOG -->
      <section id="changelog" class="prom-section prom-container">
        <div class="prom-split">
          <div class="prom-split-left">
            <div class="prom-eyebrow">{{ isZh ? '// 03 — 更新日志' : '// 03 — changelog' }}</div>
            <h2 class="prom-h2">
              <ScrambleText :text="isZh ? '公开迭代，现场打磨。' : 'Shipping, in public.'" />
            </h2>
          </div>

          <div class="prom-split-right">
            <div class="prom-changelog-table">
              <div v-for="row in changelog" :key="row.tag" class="prom-changelog-row">
                <span class="prom-cl-tag">{{ row.tag }}</span>
                <span class="prom-cl-text">{{ row.text }}</span>
                <span class="prom-cl-time">{{ row.time }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 04: MODES -->
      <section id="modes" class="prom-section prom-container">
        <div class="prom-eyebrow">{{ isZh ? '// 04 — 拓扑与模式' : '// 04 — topology & modes' }}</div>
        <h2 class="prom-h2 prom-h2-modes">
          <ScrambleText :text="isZh ? '零后端起步，需要时再加。' : 'Zero backend until you actually want one.'" />
        </h2>

        <div class="prom-modes-grid">
          <article
            v-for="mode in modes"
            :key="mode.name"
            class="prom-mode-card"
            :class="{ 'is-recommended': mode.recommended }"
          >
            <span v-if="mode.recommended" class="prom-mode-badge">{{ isZh ? '推荐' : 'recommended' }}</span>
            <div class="prom-mode-top">┌─ {{ mode.name }} {{ '─'.repeat(Math.max(4, 15 - mode.name.length)) }}</div>
            <div class="prom-mode-num">{{ mode.price }}</div>
            <div class="prom-mode-unit">{{ mode.unit }}</div>

            <ul class="prom-mode-list">
              <li v-for="item in mode.items" :key="item">
                <span class="prom-mode-plus" aria-hidden="true">+</span>
                <span>{{ item }}</span>
              </li>
            </ul>

            <a
              :href="withBase(mode.href)"
              target="_blank"
              rel="noopener noreferrer"
              class="prom-mode-cta"
              :class="{ 'is-solid': mode.recommended }"
            >
              {{ mode.cta }}
            </a>
          </article>
        </div>
      </section>

      <!-- BOTTOM CTA -->
      <section id="start" class="prom-start">
        <div class="prom-start-pattern dither-fill" aria-hidden="true"></div>
        <div class="prom-start-inner prom-container">
          <h2 class="prom-start-h2">
            <ScrambleText :text="isZh ? '实时 P2P 同步，一行引入即可。' : 'Your real-time P2P sync is one import away.'" />
          </h2>
          <p class="prom-start-sub">
            {{
              isZh
                ? 'MIT 开源协议。零前端框架锁定，无需自建中心状态服务。'
                : 'MIT licensed. Zero UI framework lock-in, no central state server to run.'
            }}
          </p>

          <div class="prom-copy-cta-wrap">
            <button
              type="button"
              class="prom-btn-solid"
              :aria-label="isZh ? '复制 npm 安装命令' : 'Copy npm install command'"
              @click="copyBottomCmd"
            >
              <span class="prom-btn-cmd">$ {{ INSTALL_CMD }}</span>
              <span class="prom-btn-sep" aria-hidden="true"></span>
              <span class="prom-btn-tag">{{ bottomCopyLabel }}</span>
            </button>
            <span class="sr-only" role="status">{{ bottomCopyStatus }}</span>
          </div>
        </div>
      </section>
    </main>

    <!-- FOOTER -->
    <footer class="prom-footer prom-container">
      <pre class="prom-ascii-logo" aria-label="Prometheus">{{ asciiLogo }}</pre>

      <nav class="prom-footer-links" :aria-label="isZh ? '页脚导航' : 'Footer navigation'">
        <a :href="withBase('/docs')" target="_blank" rel="noopener noreferrer">/docs</a>
        <a :href="withBase('/docs#adapters')" target="_blank" rel="noopener noreferrer">/adapters</a>
        <a :href="withBase('/docs#ai-guide')" target="_blank" rel="noopener noreferrer">/ai-guide</a>
        <a href="https://github.com/Lucalmz/Prometheus-sync-core" target="_blank" rel="noopener noreferrer">/github</a>
        <a href="https://www.npmjs.com/package/prometheus-sync" target="_blank" rel="noopener noreferrer">/npm</a>
      </nav>

      <div class="prom-footer-copy">
        {{ isZh ? 'prometheus-sync v0.3.1 — MIT 开源协议' : 'prometheus-sync v0.3.1 — MIT licensed' }}
      </div>
    </footer>
  </div>
</template>

<style scoped>
.prom-home {
  position: relative;
  min-height: 100svh;
  background-color: var(--bg);
  color: var(--fg);
}

.prom-container {
  max-width: var(--container-max);
  margin-inline: auto;
  padding-inline: 20px;
}

@media (min-width: 1024px) {
  .prom-container {
    padding-inline: 32px;
  }
}

/* HERO */
.prom-hero {
  min-height: 100svh;
  padding-top: 112px;
  padding-bottom: 72px;
  display: grid;
  grid-template-columns: 1fr;
  align-items: center;
  gap: 44px;
}

@media (min-width: 1024px) {
  .prom-hero {
    grid-template-columns: 1fr 1.05fr;
    gap: 48px;
  }
}

.prom-hero-left {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 24px;
}

.prom-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-status-sq {
  width: 6px;
  height: 6px;
  background: var(--accent);
  flex-shrink: 0;
}

.prom-hero-h1 {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(2.35rem, 5.2vw, 4.7rem);
  font-weight: 500;
  line-height: 1.04;
  letter-spacing: -0.06em;
  color: var(--fg);
}

.prom-h1-line {
  display: block;
}

.prom-h1-accent {
  color: var(--accent);
}

.prom-hero-lead {
  margin: 0;
  max-width: 470px;
  font-family: var(--font-sans);
  font-size: 18px;
  line-height: 1.62;
  color: var(--muted);
}

.prom-hero-ctas {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding-top: 6px;
}

.prom-copy-cta-wrap {
  position: relative;
  display: inline-flex;
}

.prom-btn-solid {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  padding: 12px 18px;
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: filter 160ms ease;
}

.prom-btn-solid:hover {
  filter: brightness(1.1);
}

.prom-btn-sep {
  width: 1px;
  height: 16px;
  background: color-mix(in oklab, var(--bg) 32%, transparent);
}

.prom-btn-tag {
  font-size: 11px;
  letter-spacing: 0.1em;
}

.prom-btn-outline {
  display: inline-flex;
  align-items: center;
  padding: 12px 18px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 13px;
  white-space: nowrap;
  transition: border-color 160ms ease, color 160ms ease;
}

.prom-btn-outline:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* SHARED SECTIONS */
.prom-section {
  padding-block: 108px;
  scroll-margin-top: 68px;
}

.prom-eyebrow {
  margin-bottom: 18px;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--muted);
}

.prom-h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(1.9rem, 3.2vw, 2.75rem);
  font-weight: 500;
  line-height: 1.1;
  letter-spacing: -0.05em;
  color: var(--fg);
}

.prom-h2-wide {
  max-width: 820px;
}

.prom-h2-modes {
  max-width: 760px;
}

.prom-body {
  margin: 22px 0 0;
  max-width: 440px;
  font-family: var(--font-sans);
  font-size: 18px;
  line-height: 1.62;
  color: var(--muted);
}

.prom-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 44px;
  align-items: start;
}

.prom-split-left,
.prom-split-right {
  min-width: 0;
  max-width: 100%;
}

@media (min-width: 1024px) {
  .prom-split {
    grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
    gap: 56px;
  }
}

/* SECTION 02: 3x2 COLLAPSED GRID */
.prom-feature-grid {
  margin-top: 52px;
  display: grid;
  grid-template-columns: 1fr;
  border-top: 1px solid var(--line);
  border-left: 1px solid var(--line);
}

@media (min-width: 640px) {
  .prom-feature-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .prom-feature-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.prom-feature-cell {
  padding: 28px;
  border-right: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  background: transparent;
  transition: background-color 180ms ease;
}

.prom-feature-cell:hover {
  background: var(--bg-2);
}

.prom-feature-idx {
  margin-top: 22px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--muted);
}

.prom-feature-title {
  margin: 8px 0 0;
  font-family: var(--font-display);
  font-size: 18px;
  font-weight: 500;
  letter-spacing: -0.03em;
  color: var(--fg);
  transition: color 180ms ease;
}

.prom-feature-cell:hover .prom-feature-title {
  color: var(--accent);
}

.prom-feature-body {
  margin: 10px 0 0;
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.58;
  color: var(--muted);
}

/* SECTION 03: CHANGELOG */
.prom-changelog-table {
  border-top: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 14px;
}

.prom-changelog-row {
  display: grid;
  grid-template-columns: 96px 1fr;
  gap: 8px 16px;
  padding: 16px 0;
  border-bottom: 1px solid var(--line);
  align-items: baseline;
}

@media (min-width: 640px) {
  .prom-changelog-row {
    grid-template-columns: 116px 1fr auto;
  }
}

.prom-cl-tag {
  color: var(--accent);
  white-space: nowrap;
}

.prom-cl-text {
  color: var(--fg);
}

.prom-cl-time {
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}

/* SECTION 04: MODES */
.prom-modes-grid {
  margin-top: 48px;
  display: grid;
  grid-template-columns: 1fr;
  gap: 20px;
}

@media (min-width: 1024px) {
  .prom-modes-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.prom-mode-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 28px;
  border: 1px solid var(--line);
  background: transparent;
  font-family: var(--font-mono);
}

.prom-mode-card.is-recommended {
  border-color: var(--accent);
  background: var(--bg-2);
}

.prom-mode-badge {
  position: absolute;
  top: -11px;
  left: 22px;
  padding: 2px 8px;
  background: var(--accent);
  color: var(--bg);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.prom-mode-top {
  font-size: 13px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
}

.prom-mode-num {
  margin-top: 20px;
  font-family: var(--font-display);
  font-size: 48px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: -0.06em;
  color: var(--fg);
}

.prom-mode-unit {
  margin-top: 8px;
  font-size: 13px;
  color: var(--muted);
}

.prom-mode-list {
  list-style: none;
  margin: 26px 0 30px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
  color: var(--fg);
  flex: 1;
}

.prom-mode-list li {
  display: flex;
  gap: 8px;
}

.prom-mode-plus {
  color: var(--accent);
  flex-shrink: 0;
}

.prom-mode-cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--fg);
  font-size: 13px;
  transition: border-color 160ms ease, color 160ms ease, filter 160ms ease;
}

.prom-mode-cta:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.prom-mode-cta.is-solid {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
}

.prom-mode-cta.is-solid:hover {
  color: var(--bg);
  filter: brightness(1.1);
}

/* BOTTOM CTA */
.prom-start {
  position: relative;
  padding-block: 112px;
  overflow: hidden;
  border-top: 1px solid var(--line);
}

.prom-start-pattern {
  position: absolute;
  inset: 0;
  opacity: 0.55;
  pointer-events: none;
}

.prom-start-inner {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 20px;
}

.prom-start-h2 {
  margin: 0;
  max-width: 760px;
  font-family: var(--font-display);
  font-size: clamp(2rem, 4vw, 3rem);
  font-weight: 500;
  line-height: 1.08;
  letter-spacing: -0.05em;
  color: var(--fg);
}

.prom-start-sub {
  margin: 0 0 8px;
  max-width: 480px;
  font-family: var(--font-sans);
  font-size: 18px;
  line-height: 1.6;
  color: var(--muted);
}

/* FOOTER */
.prom-footer {
  border-top: 1px solid var(--line);
  padding-block: 44px 96px;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 28px;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--muted);
}

.prom-ascii-logo {
  margin: 0;
  padding-block: 4px;
  padding-inline-end: 6px;
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 7px;
  line-height: 1.25;
  color: var(--accent);
  white-space: pre;
  overflow: visible;
  max-width: 100%;
}

.prom-footer-links {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.prom-footer-links a:hover {
  color: var(--accent);
}

.prom-footer-copy {
  white-space: nowrap;
}

@media (max-width: 640px) {
  .prom-section {
    padding-block: 76px;
  }

  .prom-hero {
    padding-top: 90px;
    padding-bottom: 52px;
  }

  .prom-hero-lead {
    font-size: 16px;
  }

  .prom-btn-solid,
  .prom-btn-outline {
    font-size: 12px;
    padding: 10px 14px;
  }

  .prom-ascii-logo {
    font-size: 5px;
  }
}
</style>
