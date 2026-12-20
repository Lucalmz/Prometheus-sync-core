import type { PrometheusThemeId } from './theme'

export interface LogoNodeRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PrometheusLogoPalette {
  bg: string
  border: string
  ring: string
  flame: string
  core: string
}

// Single source of truth for the 64x64 Prometheus Flame x P2P Sync emblem geometry
// shared by the inline <PrometheusLogo /> component and theme-synced data-URI favicons.
export const PROMETHEUS_LOGO_GEOMETRY = {
  fullViewBox: '0 0 64 64',
  tightViewBox: '6 6 52 52',
  // Chamfered octagonal badge mirrors the site's sharp 0px framing and preserves
  // crisp separation against both light and dark browser tab strips in favicons.
  tilePath: 'M 10 2 H 54 L 62 10 V 54 L 54 62 H 10 L 2 54 V 10 Z',
  leftConduit: 'M 21 13 L 11 23 L 11 41 L 22 52',
  rightConduit: 'M 43 13 L 53 23 L 53 41 L 42 52',
  nodes: [
    { x: 7.5, y: 28.5, width: 7, height: 7 },
    { x: 49.5, y: 28.5, width: 7, height: 7 },
    { x: 28.5, y: 48.5, width: 7, height: 7 }
  ] as readonly LogoNodeRect[],
  flamePath: 'M 31 9 L 37.5 22 L 41 19 L 42.5 33 L 35.5 43 L 28.5 43 L 21.5 33 L 22.5 23 Z',
  corePath: 'M 32 25 L 36.5 33.5 L 32 40 L 27.5 33.5 Z',
  conduitStrokeWidth: 4
} as const

// Dedicated emblem palettes keep figure-ground contrast sharp in monochrome and light
// themes where reusing --accent / --flame directly would collapse adjacent layers.
export const PROMETHEUS_LOGO_PALETTES: Record<PrometheusThemeId, PrometheusLogoPalette> = {
  amber: {
    bg: '#0b0805',
    border: '#3a2a16',
    ring: '#ffb547',
    flame: '#ff9f2e',
    core: '#ffe6a8'
  },
  phosphor: {
    bg: '#070907',
    border: '#1f3322',
    ring: '#7dff9a',
    flame: '#4de874',
    core: '#d8ffe1'
  },
  ice: {
    bg: '#05080c',
    border: '#1a3045',
    ring: '#6cc8ff',
    flame: '#3ab0ff',
    core: '#d9f2ff'
  },
  magenta: {
    bg: '#0a060b',
    border: '#3a1e40',
    ring: '#ff5fd2',
    flame: '#e83db8',
    core: '#ffd4f2'
  },
  mono: {
    bg: '#0a0a0a',
    border: '#2e2e2e',
    ring: '#b8b8b8',
    flame: '#ffffff',
    core: '#0a0a0a'
  },
  paper: {
    bg: '#ecebe4',
    border: '#b8b4a4',
    ring: '#121210',
    flame: '#b8440a',
    core: '#ecebe4'
  }
}

export function buildFaviconSvg(theme: PrometheusThemeId): string {
  const g = PROMETHEUS_LOGO_GEOMETRY
  const p = PROMETHEUS_LOGO_PALETTES[theme]
  const rects = g.nodes
    .map(
      (n) => `<rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" fill="${p.ring}"/>`
    )
    .join('')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${g.fullViewBox}" fill="none">`,
    `<path d="${g.tilePath}" fill="${p.bg}" stroke="${p.border}" stroke-width="2"/>`,
    `<path d="${g.leftConduit}" stroke="${p.ring}" stroke-width="${g.conduitStrokeWidth}" stroke-linecap="butt" stroke-linejoin="miter"/>`,
    `<path d="${g.rightConduit}" stroke="${p.ring}" stroke-width="${g.conduitStrokeWidth}" stroke-linecap="butt" stroke-linejoin="miter"/>`,
    rects,
    `<path d="${g.flamePath}" fill="${p.flame}"/>`,
    `<path d="${g.corePath}" fill="${p.core}"/>`,
    `</svg>`
  ].join('')
}

export function buildFaviconDataUri(theme: PrometheusThemeId): string {
  return `data:image/svg+xml,${encodeURIComponent(buildFaviconSvg(theme))}`
}
