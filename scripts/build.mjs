import { stripTypeScriptTypes } from 'node:module'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
mkdirSync('dist', { recursive: true })

for (const entry of [
  { html: 'index.html', source: 'src/radial/menu', target: 'menu' },
  { html: 'settings.html', source: 'src/settings/settings', target: 'settings' },
]) {
  copyFileSync(entry.html, `dist/${entry.html}`)
  copyFileSync(`${entry.source}.css`, `dist/${entry.target}.css`)
  const source = readFileSync(`${entry.source}.ts`, 'utf8')
  writeFileSync(`dist/${entry.target}.js`, stripTypeScriptTypes(source))
}

copyFileSync('src-tauri/icons/tosen.svg', 'dist/tosen.svg')
