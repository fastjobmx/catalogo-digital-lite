// Injects the server-rendered pages into dist/index.html and the legal pages (fast first paint, crawlable content)
// and writes dist/404.html. Run by `npm run build` after the client and SSR builds.
import { readFile, writeFile, rm, stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const dist = resolve('dist')
const { render, pageFiles } = await import(pathToFileURL(resolve('dist-ssr/entry-server.js')).href)
// The 404 page is built from the empty home template (read before it gets the prerendered page).
const template = await readFile(resolve(dist, 'index.html'), 'utf8')
const sizes = []
for (const file of pageFiles) {
  const page = await readFile(resolve(dist, file), 'utf8')
  if (!page.includes('<!--app-html-->')) throw new Error(`placeholder <!--app-html--> not found in ${file}`)
  // Function replacer: the pages contain prices with "$", which a string replacement would interpret.
  const appHtml = render(file)
  const out = page.replace('<!--app-html-->', () => appHtml)
  await writeFile(resolve(dist, file), out)
  sizes.push(`${file} ${Math.round(out.length / 1024)} KB`)
}

const notFound = template
  .replace(/<title>[^<]*<\/title>/, '<title>Página no encontrada · TiendIA Exprés</title>')
  .replace(/<meta name="robots" content="[^"]*" \/>/, '<meta name="robots" content="noindex, nofollow" />')
  .replace(/<link rel="canonical"[^>]*>\s*/, '')
  .replace(/<script type="module"[^>]*><\/script>/, '')
  .replace('<div id="root"><!--app-html--></div>', `<main style="min-height:100svh;display:grid;place-items:center;padding:2rem;font-family:system-ui,sans-serif;background:#0b0b13;color:#fafafd;text-align:center"><div><p style="font-size:4rem;font-weight:800;margin:0">404</p><p style="font-size:1.25rem">Esta página no existe.</p><p><a href="/" style="display:inline-block;margin-top:1rem;padding:.9rem 1.6rem;border-radius:999px;background:#d9ff14;color:#0b0b13;font-weight:700;text-decoration:none">Volver al inicio</a></p></div></main>`)
await writeFile(resolve(dist, '404.html'), notFound)
// /tutoriales plays files that are not in git (public/videos/tutoriales/, see README): never publish without them.
const { tutorialFiles } = await import(pathToFileURL(resolve('dist-ssr/entry-server.js')).href)
const missing = []
for (const f of tutorialFiles) if (!(await stat(resolve(dist, f.replace(/^\//, ''))).catch(() => null))) missing.push(f)
if (missing.length) throw new Error(`tutorial videos missing in dist/ (copy them to public/videos/tutoriales/): ${missing.join(', ')}`)
await rm(resolve('dist-ssr'), { recursive: true, force: true })
console.log('prerender ok:', sizes.join(' · '))
