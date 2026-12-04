import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import Layout from './Layout.vue'
import './style.css'
import CopyCodeButton from './components/CopyCodeButton.vue'
import DualLaneVisualizer from './components/DualLaneVisualizer.vue'
import PrometheusHeroVisual from './components/PrometheusHeroVisual.vue'
import PrometheusLanding from './components/PrometheusLanding.vue'
import ProtocolSimulator from './components/ProtocolSimulator.vue'
import QuickstartWorkbench from './components/QuickstartWorkbench.vue'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component('CopyCodeButton', CopyCodeButton)
    app.component('DualLaneVisualizer', DualLaneVisualizer)
    app.component('PrometheusHeroVisual', PrometheusHeroVisual)
    app.component('PrometheusLanding', PrometheusLanding)
    app.component('ProtocolSimulator', ProtocolSimulator)
    app.component('QuickstartWorkbench', QuickstartWorkbench)
  }
} satisfies Theme
