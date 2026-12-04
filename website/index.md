---
layout: page
title: Prometheus Sync — P2P WebRTC + TinyBase CRDT 同步内核 SDK
---

<div class="pm-page-shell">
  <!-- Hero Section -->
  <section class="pm-hero-grid" aria-label="项目概览">
    <div class="pm-hero-copy">
      <div class="pm-badge-row">
        <span class="pm-eyebrow">v0.1.1 · npm 公共包已发布</span>
        <span class="pm-pill-verified">SLSA Provenance 已验证</span>
      </div>
      <h1 class="pm-hero-title">
        Prometheus Sync
        <span class="pm-hero-subline">为弱网现场与离线优先协作而生的通用 P2P 同步内核</span>
      </h1>
      <p class="pm-hero-lead">
        <strong>普罗米修斯 (Prometheus Sync)</strong> 是一个独立、零 UI 框架依赖的纯 TypeScript 同步 SDK。它将
        <strong>MQTT / LAN WebSocket 双栈信令</strong>、<strong>确定性主备防脑裂</strong>、<strong>ECDH + SAS 信任门禁</strong>、
        <strong>AES-GCM 虚拟隧道兜底</strong> 与 <strong>单调校准时钟 + TinyBase CRDT 分片同步</strong> 收口为标准接口，让任意 Web 或桌面端在 1～2 周内拥有赛场级抗造的离线协同能力。
      </p>
      <div class="pm-hero-cta">
        <a class="pm-btn pm-btn-primary" href="/Prometheus-sync-core/guide/getting-started">快速上手指南</a>
        <a class="pm-btn" href="/Prometheus-sync-core/api">查阅完整 API 文档</a>
        <a class="pm-btn" href="/Prometheus-sync-core/architecture/overview">深入原理剖析</a>
      </div>
    </div>
    <div>
      <PrometheusHeroVisual />
    </div>
  </section>

  <!-- Verified Metrics -->
  <section class="pm-section" aria-label="核心工程指标">
    <div class="pm-grid-4">
      <div class="pm-card pm-metric-card pm-hover-lift">
        <div class="pm-metric-val">0 UI 耦合</div>
        <div class="pm-metric-key">纯 TypeScript 内核</div>
        <p class="pm-metric-note">不绑定 Vue / React / Pinia，运行时仅依赖 <code>mqtt</code> 与 <code>tinybase</code>。</p>
      </div>
      <div class="pm-card pm-metric-card pm-hover-lift">
        <div class="pm-metric-val">226 Tests</div>
        <div class="pm-metric-key">21 组内核单测全绿</div>
        <p class="pm-metric-note">完整覆盖主备选举、Epoch Fencing、SAS 门禁、虚拟隧道与双车道背压。</p>
      </div>
      <div class="pm-card pm-metric-card pm-hover-lift">
        <div class="pm-metric-val">16 KiB</div>
        <div class="pm-metric-key">CRDT 安全分片上限</div>
        <p class="pm-metric-note">按 12 KiB UTF-8 安全切分，结合高优先级车道确保大快照不堵死心跳。</p>
      </div>
      <div class="pm-card pm-metric-card pm-hover-lift">
        <div class="pm-metric-val">8 端口</div>
        <div class="pm-metric-key">Ports &amp; Adapters</div>
        <p class="pm-metric-note">身份、快照、信任、通知与插件全部可插拔，也可靠内置默认实现零后端启动。</p>
      </div>
    </div>
  </section>

  <!-- Positioning & Boundaries -->
  <section class="pm-section" aria-labelledby="pos-heading">
    <div class="pm-section-head">
      <span class="pm-eyebrow">Architecture Positioning</span>
      <h2 id="pos-heading" class="pm-section-title">清晰的架构定位：内核负责“连得上且不冲突”，业务边界彻底留白</h2>
      <p class="pm-section-desc">
        在 <a href="https://github.com/Lucalmz/ScoutingPro27">ScoutingPro27</a> 的实际演进中，我们将同步内核彻底剥离并经受了 116 组测试文件、931 条集成单测验证。内核与宿主之间通过 <code>SyncNamespaceConfig</code> 与 <code>SyncHostAdapters</code> 划出清晰边界：
      </p>
    </div>
    <div class="pm-grid-2">
      <div class="pm-card pm-boundary-card pm-boundary-yes">
        <h3 class="pm-card-h">● 内核全权接管（开箱即用）</h3>
        <ul class="pm-list">
          <li><strong>双栈信令与防重放</strong>：EMQX/HiveMQ/Mosquitto Failover + 局域网 <code>/ws/signal/{room}</code>，PBKDF2 衍生 HMAC-SHA256 签名与 <code>NonceLruCache(5000)</code>。</li>
          <li><strong>确定性主备仲裁</strong>：<code>1500ms</code> 探测窗 + <code>compareHostAuthority</code> 全序裁决 + Retained <code>epoch_beacon</code> 防旧主复活回滚。</li>
          <li><strong>零信任握手与防火墙兜底</strong>：ECDH P-256 + SAS 验证码挂起门禁；UDP 封锁时自动切换 AES-256-GCM 虚拟隧道并支持 <code>startDrain</code> 热切回。</li>
          <li><strong>单调校准时钟与 CRDT 护栏</strong>：抵御平板系统时间错乱（<code>MAX_CLOCK_SKEW_MS = 300s</code>），协调 IndexedDB 离线缓存与防抖 HTTP 快照。</li>
        </ul>
      </div>
      <div class="pm-card pm-boundary-card pm-boundary-no">
        <h3 class="pm-card-h">◆ 刻意留给宿主（不侵入业务）</h3>
        <ul class="pm-list">
          <li><strong>UI 组件与状态容器</strong>：不强制使用 Vue、React、Pinia 或任何 CSS 框架。</li>
          <li><strong>业务表 Schema 设计</strong>：TinyBase 存几张表、字段如何定义、如何投影到关系数据库完全由宿主决定。</li>
          <li><strong>业务权限与数据验签</strong>：如比赛记录 ECDSA 签名、非 Host 成员字段只读清洗、公式求值器等业务策略由宿主通过钩子注入。</li>
          <li><strong>后端鉴权与存储实现</strong>：可用内置内存 TOFU 跑纯前端 PWA，也可在后端提供几十行 WS 转发与 JSON 快照持久化。</li>
        </ul>
      </div>
    </div>
  </section>

  <!-- Interactive Protocol Simulator -->
  <section class="pm-section" aria-labelledby="sim-heading">
    <div class="pm-section-head">
      <span class="pm-eyebrow">Interactive Protocol Walkthrough</span>
      <h2 id="sim-heading" class="pm-section-title">交互式协议演进与弱网自愈演示</h2>
      <p class="pm-section-desc">
        点击上方标签切换四大真实工程场景，逐步查看状态机迁移、容错切换逻辑以及线协议 JSON 载荷：
      </p>
    </div>
    <ProtocolSimulator />
  </section>

  <!-- Dual-Lane Flow Control -->
  <section class="pm-section" aria-labelledby="dl-heading">
    <div class="pm-section-head">
      <span class="pm-eyebrow">Congestion &amp; Backpressure</span>
      <h2 id="dl-heading" class="pm-section-title">为什么在热点/VPN 下传大包依然不掉线？</h2>
      <p class="pm-section-desc">
        基于 <code>DataChannelSender</code> 的双车道优先级队列与 <code>clientHeartbeat</code> 排水保护机制，确保控制帧永不被大体积业务分片饿死。
      </p>
    </div>
    <DualLaneVisualizer />
  </section>

  <!-- Quickstart Workbench -->
  <section class="pm-section" aria-labelledby="qs-heading">
    <div class="pm-section-head">
      <span class="pm-eyebrow">Developer Experience</span>
      <h2 id="qs-heading" class="pm-section-title">3 分钟接入你的项目</h2>
      <p class="pm-section-desc">
        无论你要快速验证一个无后端离线 PWA，还是构建带服务端票据鉴权与大文件扩展通道的完整产品，都可以直接套用下方模板：
      </p>
    </div>
    <QuickstartWorkbench />
  </section>
</div>

<style scoped>
.pm-hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 32px;
  align-items: center;
  padding-top: 12px;
}

.pm-badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.pm-pill-verified {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--pm-ok);
  background: var(--pm-ok-bg);
  border: 1px solid var(--pm-ok);
  border-radius: 999px;
  padding: 4px 12px;
}

.pm-hero-title {
  margin: 18px 0 14px;
  font-size: clamp(2.1rem, 4vw, 3.1rem);
  font-weight: 900;
  line-height: 1.12;
  letter-spacing: -0.02em;
  color: var(--pm-text-strong);
}

.pm-hero-subline {
  display: block;
  margin-top: 10px;
  font-size: clamp(1.05rem, 1.9vw, 1.38rem);
  font-weight: 700;
  line-height: 1.35;
  color: var(--vp-c-brand-2);
}

.dark .pm-hero-subline {
  color: var(--vp-c-brand-1);
}

.pm-hero-lead {
  margin: 0 0 24px;
  font-size: 1.02rem;
  line-height: 1.72;
  color: var(--pm-text-muted);
}

.pm-hero-lead strong {
  color: var(--pm-text-strong);
}

.pm-hero-cta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.pm-metric-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pm-metric-val {
  font-size: 1.55rem;
  font-weight: 900;
  color: var(--vp-c-brand-2);
  font-family: var(--vp-font-family-mono);
}

.dark .pm-metric-val {
  color: var(--vp-c-brand-1);
}

.pm-metric-key {
  font-size: 0.94rem;
  font-weight: 700;
  color: var(--pm-text-strong);
}

.pm-metric-note {
  margin: 6px 0 0;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--pm-text-muted);
}

.pm-card-h {
  margin: 0 0 12px;
  font-size: 1.05rem;
  font-weight: 800;
  color: var(--pm-text-strong);
}

.pm-boundary-yes {
  border-top: 4px solid var(--pm-ok);
}

.pm-boundary-no {
  border-top: 4px solid var(--vp-c-brand-1);
}

.pm-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.92rem;
  line-height: 1.62;
  color: var(--pm-text-muted);
}

.pm-list strong {
  color: var(--pm-text-strong);
}

@media (max-width: 960px) {
  .pm-hero-grid {
    grid-template-columns: 1fr;
  }
}
</style>
