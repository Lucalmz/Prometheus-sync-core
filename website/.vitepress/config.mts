import { defineConfig } from 'vitepress'

export default defineConfig({
  lang: 'zh-CN',
  title: 'Prometheus Sync',
  description: '零框架依赖的 P2P WebRTC + TinyBase CRDT + 单调校准时钟同步内核 SDK',
  base: '/Prometheus-sync-core/',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/Prometheus-sync-core/logo.svg' }],
    ['meta', { name: 'theme-color', content: '#0f172a' }],
    ['meta', { property: 'og:title', content: 'Prometheus Sync — P2P WebRTC + CRDT Sync Kernel' }],
    [
      'meta',
      {
        property: 'og:description',
        content: '独立、零 UI 框架依赖的 WebRTC 双栈信令、主备防脑裂与 TinyBase CRDT 离线优先同步内核。'
      }
    ]
  ],

  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'Prometheus Sync',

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

    search: {
      provider: 'local',
      options: {
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
          modal: {
            noResultsText: '未找到相关内容',
            resetButtonTitle: '清除查询',
            footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' }
          }
        }
      }
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Lucalmz/Prometheus-sync-core' }
    ],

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
})
