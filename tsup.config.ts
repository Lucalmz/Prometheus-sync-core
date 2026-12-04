import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'tsup'

function resolveDistSpecifier(fileDir: string, spec: string): string {
  if (!spec.startsWith('.')) return spec
  if (/\.(mjs|cjs|js|json)$/.test(spec)) return spec

  const directFile = path.resolve(fileDir, `${spec}.js`)
  if (fs.existsSync(directFile)) {
    return `${spec}.js`
  }

  const indexFile = path.resolve(fileDir, spec, 'index.js')
  if (fs.existsSync(indexFile)) {
    return `${spec.replace(/\/+$/, '')}/index.js`
  }

  return spec
}

function rewriteRelativeImportsInDir(dir: string): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      rewriteRelativeImportsInDir(full)
      continue
    }
    if (!entry.name.endsWith('.js') && !entry.name.endsWith('.d.ts')) {
      continue
    }

    const fileDir = path.dirname(full)
    const raw = fs.readFileSync(full, 'utf8')
    const rewritten = raw
      .replace(
        /(\b(?:from|import)\s*['"])(\.[^'"]+)(['"])/g,
        (_m, pre: string, spec: string, post: string) =>
          `${pre}${resolveDistSpecifier(fileDir, spec)}${post}`
      )
      .replace(
        /(\bimport\s*\(\s*['"])(\.[^'"]+)(['"]\s*\))/g,
        (_m, pre: string, spec: string, post: string) =>
          `${pre}${resolveDistSpecifier(fileDir, spec)}${post}`
      )

    if (rewritten !== raw) {
      fs.writeFileSync(full, rewritten, 'utf8')
    }
  }
}

export default defineConfig({
  entry: ['src/**/*.ts', '!src/__tests__/**'],
  format: ['esm'],
  target: 'es2022',
  platform: 'neutral',
  bundle: false,
  splitting: false,
  sourcemap: true,
  clean: true,
  dts: {
    resolve: false
  },
  tsconfig: 'tsconfig.build.json',
  outDir: 'dist',
  async onSuccess() {
    rewriteRelativeImportsInDir(path.resolve('dist'))
  }
})
