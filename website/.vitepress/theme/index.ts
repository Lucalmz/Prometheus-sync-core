import type { Theme } from 'vitepress'
import Layout from './Layout.vue'
import './style.css'
import PrometheusTerminalHome from './components/PrometheusTerminalHome.vue'
import PrometheusDocsView from './components/PrometheusDocsView.vue'

export default {
  Layout,
  enhanceApp({ app }) {
    app.component('PrometheusTerminalHome', PrometheusTerminalHome)
    app.component('PrometheusDocsView', PrometheusDocsView)
  }
} satisfies Theme
