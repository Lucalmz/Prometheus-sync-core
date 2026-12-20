import { defineConfig } from 'vitepress'

// Pre-paint bootstrap script runs synchronously inside <head> so neither the
// landing page nor the Docs tab flashes the wrong palette or language before Vue hydrates.
const themeBootstrapScript = `
(function () {
  var valid = ['amber', 'phosphor', 'ice', 'magenta', 'mono', 'paper'];
  var theme = 'amber';
  var locale = 'en';
  try {
    var stored = window.localStorage.getItem('prometheus-theme');
    if (stored && valid.indexOf(stored) !== -1) {
      theme = stored;
    }
    var storedLocale = window.localStorage.getItem('prometheus-locale');
    if (storedLocale === 'en' || storedLocale === 'zh') {
      locale = storedLocale;
    }
  } catch (e) {}
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.locale = locale;
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en-US';
})();
`.trim()

export default defineConfig({
  title: 'Prometheus Sync',
  description: 'Framework-agnostic P2P WebRTC + TinyBase CRDT + Calibrated Monotonic Clock sync kernel SDK.',
  base: '/Prometheus-sync-core/',
  cleanUrls: true,
  lastUpdated: false,
  // Our 6-theme CSS custom property system owns light/dark presentation across both tabs.
  appearance: false,

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/Prometheus-sync-core/logo.svg' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    [
      'link',
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Martian+Mono:wght@300..800&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap'
      }
    ],
    ['script', {}, themeBootstrapScript],
    ['meta', { name: 'theme-color', content: '#0b0805' }],
    ['meta', { property: 'og:title', content: 'Prometheus Sync — Sync P2P state without a server' }],
    [
      'meta',
      {
        property: 'og:description',
        content: 'Pure TypeScript P2P WebRTC dual-stack signaling, Epoch fencing, ECDH+SAS gates, calibrated clocks, and TinyBase CRDT sync kernel.'
      }
    ]
  ],

  themeConfig: {
    siteTitle: 'Prometheus Sync',
    search: undefined
  }
})
