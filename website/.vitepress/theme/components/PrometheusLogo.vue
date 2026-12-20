<script setup lang="ts">
import { PROMETHEUS_LOGO_GEOMETRY } from '../utils/logo'

withDefaults(
  defineProps<{
    size?: number
    decorative?: boolean
    label?: string
  }>(),
  {
    size: 22,
    decorative: true,
    label: 'Prometheus Sync'
  }
)

const g = PROMETHEUS_LOGO_GEOMETRY
</script>

<template>
  <!-- Avoid SVG <defs> IDs here so multiple inline instances never collide in the DOM. -->
  <svg
    class="prom-logo-svg"
    :width="size"
    :height="size"
    :viewBox="g.tightViewBox"
    fill="none"
    :aria-hidden="decorative ? 'true' : undefined"
    :focusable="decorative ? 'false' : undefined"
    :role="decorative ? undefined : 'img'"
    :aria-label="decorative ? undefined : label"
  >
    <path
      class="prom-logo-conduit"
      :d="g.leftConduit"
      :stroke-width="g.conduitStrokeWidth"
      stroke-linecap="butt"
      stroke-linejoin="miter"
    />
    <path
      class="prom-logo-conduit"
      :d="g.rightConduit"
      :stroke-width="g.conduitStrokeWidth"
      stroke-linecap="butt"
      stroke-linejoin="miter"
    />
    <rect
      v-for="(node, idx) in g.nodes"
      :key="idx"
      class="prom-logo-node"
      :x="node.x"
      :y="node.y"
      :width="node.width"
      :height="node.height"
    />
    <path class="prom-logo-flame" :d="g.flamePath" />
    <path class="prom-logo-core" :d="g.corePath" />
  </svg>
</template>

<style scoped>
.prom-logo-svg {
  display: block;
  flex-shrink: 0;
}

.prom-logo-conduit {
  stroke: var(--logo-ring);
  transition: stroke 280ms ease;
}

.prom-logo-node {
  fill: var(--logo-ring);
  transition: fill 280ms ease;
}

.prom-logo-flame {
  fill: var(--logo-flame);
  transition: fill 280ms ease;
}

.prom-logo-core {
  fill: var(--logo-core);
  transform-box: view-box;
  transform-origin: 32px 33px;
  transition: fill 280ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
</style>
