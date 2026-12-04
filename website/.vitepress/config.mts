import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'Prometheus Sync',
  base: '/Prometheus-sync-core/',
  cleanUrls: true,
  lastUpdated: true,
  appearance: 'force-dark',

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/Prometheus-sync-core/logo.svg' }],
    ['meta', { name: 'color-scheme', content: 'dark' }],
    ['meta', { name: 'theme-color', content: '#050507' }],
    ['meta', { property: 'og:title', content: 'Prometheus Sync — P2P WebRTC + CRDT Sync Kernel' }],
    [
      'meta',
      {
        property: 'og:description',
        content: 'Framework-agnostic P2P WebRTC dual-stack signaling, Epoch fencing, and TinyBase CRDT offline-first sync kernel.'
      }
    ]
  ],

  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      description: '零框架依赖的 P2P WebRTC + TinyBase CRDT + 单调校准时钟同步内核 SDK',
      themeConfig: {
        langMenuLabel: '切换语言',
        nav: [
          { text: '首页', link: '/' },
          { text: '快速上手', link: '/guide/getting-started' },
          { text: '原理解析', link: '/architecture/overview' },
          { text: 'API 文档', link: '/api' },
          {
            text: 'v0.1.1',
            items: [
              { text: 'npm 包主页', link: 'https://www.npmjs.com/package/prometheus-sync' },
              { text: 'GitHub 仓库', link: 'https://github.com/Lucalmz/Prometheus-sync-core' },
              { text: '验证案例: ScoutingPro27', link: 'https://github.com/Lucalmz/ScoutingPro27' }
            ]
          }
        ],
        sidebar: {
          '/guide/': [
            {
              text: '开发者指南',
              items: [
                { text: '快速上手与安装', link: '/guide/getting-started' },
                { text: '宿主适配器与后端契约', link: '/guide/adapters' },
                { text: '从零构建 Scouting 应用', link: '/guide/build-from-scratch' }
              ]
            }
          ],
          '/architecture/': [
            {
              text: '内核架构与容错机制',
              items: [
                { text: '分层架构与边界', link: '/architecture/overview' },
                { text: '双栈信令、选举与防脑裂', link: '/architecture/signaling-and-election' },
                { text: 'CRDT 分片、流控与时钟校准', link: '/architecture/crdt-and-clock' }
              ]
            }
          ]
        },
        outline: {
          level: [2, 3],
          label: '本页目录'
        },
        docFooter: {
          prev: '上一篇',
          next: '下一篇'
        },
        lastUpdated: {
          text: '最后更新'
        },
        footer: {
          message: '基于 MIT 协议开源 · 已发布 npm 公共包 (SLSA Provenance 已验证)',
          copyright: 'Prometheus Sync Core (Lucalmz)'
        }
      }
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      description: 'Framework-agnostic P2P WebRTC + TinyBase CRDT + Calibrated Monotonic Clock sync kernel SDK',
      themeConfig: {
        langMenuLabel: 'Switch Language',
        nav: [
          { text: 'Home', link: '/en/' },
          { text: 'Getting Started', link: '/en/guide/getting-started' },
          { text: 'Architecture', link: '/en/architecture/overview' },
          { text: 'API Reference', link: '/en/api' },
          {
            text: 'v0.1.1',
            items: [
              { text: 'npm Package', link: 'https://www.npmjs.com/package/prometheus-sync' },
              { text: 'GitHub Repository', link: 'https://github.com/Lucalmz/Prometheus-sync-core' },
              { text: 'Production Proof: ScoutingPro27', link: 'https://github.com/Lucalmz/ScoutingPro27' }
            ]
          }
        ],
        sidebar: {
          '/en/guide/': [
            {
              text: 'Developer Guide',
              items: [
                { text: 'Getting Started & Install', link: '/en/guide/getting-started' },
                { text: 'Host Adapters & Backend Contract', link: '/en/guide/adapters' },
                { text: 'Build a Scouting App from Scratch', link: '/en/guide/build-from-scratch' }
              ]
            }
          ],
          '/en/architecture/': [
            {
              text: 'Kernel Architecture & Resilience',
              items: [
                { text: 'Layered Architecture & Boundaries', link: '/en/architecture/overview' },
                { text: 'Dual-Stack Signaling & Election', link: '/en/architecture/signaling-and-election' },
                { text: 'CRDT Chunking, Flow Control & Clock', link: '/en/architecture/crdt-and-clock' }
              ]
            }
          ]
        },
        outline: {
          level: [2, 3],
          label: 'On this page'
        },
        docFooter: {
          prev: 'Previous',
          next: 'Next'
        },
        lastUpdated: {
          text: 'Last updated'
        },
        footer: {
          message: 'Released under the MIT License · Published on npm with verified SLSA Provenance',
          copyright: 'Prometheus Sync Core (Lucalmz)'
        }
      }
    }
  },

  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Prometheus Sync',

    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
              modal: {
                noResultsText: '未找到相关内容',
                resetButtonTitle: '清除查询',
                footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' }
              }
            }
          },
          en: {
            translations: {
              button: { buttonText: 'Search docs', buttonAriaLabel: 'Search documentation' },
              modal: {
                noResultsText: 'No matching results found',
                resetButtonTitle: 'Clear query',
                footer: { selectText: 'to select', navigateText: 'to navigate', closeText: 'to close' }
              }
            }
          }
        }
      }
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Lucalmz/Prometheus-sync-core' }
    ]
  }
})
