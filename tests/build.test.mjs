import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fillTemplate, renderAssets } from '../scripts/ssgHtml.ts'
import { removeIndexHtml } from '../src/lib/cleanUrl.ts'

// Builds a temporary copy of the site, so dist/ and content/ in the project are never touched.
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'website1000-build-')))
const siteUrl = 'https://1000cheng.cc'

function build(name, changeContent = () => {}) {
  const dir = path.join(tempDir, name)
  for (const entry of ['content', 'pages', 'public', 'scripts', 'shared', 'src', 'index.html', 'template.html', 'package.json', 'tsconfig.json', 'vite.config.ts']) {
    fs.cpSync(path.join(rootDir, entry), path.join(dir, entry), { recursive: true })
  }
  fs.symlinkSync(path.join(rootDir, 'node_modules'), path.join(dir, 'node_modules'))
  changeContent(path.join(dir, 'content/projects'))
  const env = { ...process.env }
  delete env.NODE_ENV
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/ssg.ts'], { cwd: dir, encoding: 'utf8', env })
  return { ...result, dist: path.join(dir, 'dist') }
}
function editJson(file, change) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  change(data)
  fs.writeFileSync(file, JSON.stringify(data))
}

let site
let pages
before(() => {
  site = build('valid', (projects) => editJson(path.join(projects, 'simplex.json'), (data) => {
    data.metadata.title = "Costs $$5 $' {{head}}"
  }))
  assert.equal(site.status, 0, site.stderr)
  pages = fs.readdirSync(site.dist, { recursive: true })
    .filter((file) => path.basename(file) === 'index.html')
    .map((file) => {
      const dir = path.dirname(file).split(path.sep).join('/')
      return { route: dir === '.' ? '/' : `/${dir}/`, html: fs.readFileSync(path.join(site.dist, file), 'utf8') }
    })
})
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

const attribute = (html, pattern) => html.match(pattern)?.[1]

test('the build fails and names the file when a project is invalid', () => {
  const broken = build('invalid', (projects) => editJson(path.join(projects, 'simplex.json'), (data) => {
    data.tree.push({ type: 'Section', children: [{ type: 'List' }] })
  }))
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /simplex\.json has invalid project content/)
})

test('every page is generated, and every local file it links to exists', () => {
  const projects = fs.readdirSync(path.join(rootDir, 'content/projects')).filter((file) => file.endsWith('.json'))
  assert.equal(pages.length, projects.length + 4)
  for (const { route, html } of pages) {
    const links = [...html.matchAll(/<(?:link|script)[^>]* (?:href|src)="(\/[^"]+)"/g)].map((match) => match[1])
    assert.ok(links.some((link) => link.includes('/assets/vendor-')), route)
    for (const link of links) assert.ok(fs.existsSync(path.join(site.dist, link)), `${route} links to ${link}`)
  }
})

test('every page has its own address and description, and a clean share image', () => {
  for (const { route, html } of pages) {
    const canonical = attribute(html, /<link[^>]*rel="canonical" href="([^"]*)"/)
    const ogUrl = attribute(html, /property="og:url" content="([^"]*)"/)
    const expected = route === '/404/' ? undefined : siteUrl + route
    assert.equal(canonical, expected)
    assert.equal(ogUrl, expected)
    const image = attribute(html, /property="og:image" content="([^"]*)"/)
    assert.match(image, /^https:\/\/[^?]+\.(png|jpe?g|gif)$/, route)
    assert.match(html, /name="twitter:card" content="summary_large_image"/)
  }
  const projectPages = pages.filter(({ route }) => route.startsWith('/projects/'))
  const descriptions = projectPages.map(({ html }) => attribute(html, /name="description" content="([^"]*)"/))
  assert.equal(new Set(descriptions).size, projectPages.length)
  assert.ok(descriptions.every(Boolean))
})

test('every page loads the GA4 tag once', () => {
  for (const { route, html } of pages) {
    const tags = [...html.matchAll(/googletagmanager\.com\/gtag\/js\?id=([^"]*)"/g)].map((match) => match[1])
    assert.deepEqual(tags, ['G-XDBFRZBRQD'], route)
    assert.equal(html.split('gtag("config", "G-XDBFRZBRQD"').length, 2, route)
  }
})

test('only visits outside the live site are marked as internal traffic', () => {
  const script = attribute(pages[0].html, /<script[^>]*>(window\.dataLayer=[^<]*)<\/script>/)
  const configFor = (hostname) => {
    const window = {}
    // In a browser, window.dataLayer is also a global variable.
    new Function('window', 'location', script.replace('function gtag', 'const dataLayer=window.dataLayer;function gtag'))(window, { hostname })
    return { ...window.dataLayer.find((entry) => entry[0] === 'config')[2] }
  }
  assert.deepEqual(configFor(new URL(siteUrl).hostname), {})
  for (const hostname of ['localhost', '127.0.0.1', '192.168.1.5']) assert.deepEqual(configFor(hostname), { traffic_type: 'internal' })
})

test('sitemap lists every page except 404, and robots.txt allows crawling', () => {
  const sitemap = fs.readFileSync(path.join(site.dist, 'sitemap.xml'), 'utf8')
  const urls = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])
  assert.deepEqual(urls.sort(), pages.filter(({ route }) => route !== '/404/').map(({ route }) => siteUrl + route).sort())
  const robots = fs.readFileSync(path.join(site.dist, 'robots.txt'), 'utf8')
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/)
  assert.ok(robots.includes(`Sitemap: ${siteUrl}/sitemap.xml`))
  assert.doesNotMatch(robots, /Disallow/)
})

test('unknown URLs get the 404 page', () => {
  assert.equal(fs.readFileSync(path.join(site.dist, '404.html'), 'utf8'), pages.find(({ route }) => route === '/404/').html)
})

test('pages contain the Stitches rules that they use', () => {
  for (const { route, html } of pages) {
    const css = attribute(html, /<style id="stitches">([\s\S]*?)<\/style>/)
    const used = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((match) => match[1].split(' ')).filter((name) => /^c-[a-zA-Z]+$/.test(name)))
    if (route === '/' || route.startsWith('/projects/') || route === '/about/') assert.ok(used.size > 0, route)
    // Stitches gives this class to components without base styles, so it has no rule.
    used.delete('c-PJLV')
    for (const name of used) assert.ok(css.includes(`.${name}`), `${route} has no rule for ${name}`)
  }
})

test('page text is inserted literally', () => {
  const { html } = pages.find(({ route }) => route === '/projects/simplex/')
  assert.ok(html.includes('Costs $$5 $&#x27; {{head}} | 1000 Cheng</title>'))
  assert.equal(fillTemplate('{{head}}|{{app}}|{{script}}', { head: "$'", app: '{{script}} $$', script: 's' }), "$'|{{script}} $$|s")
})

test('no hover media is in the generated home page', () => {
  const { html } = pages.find(({ route }) => route === '/')
  assert.ok(html.includes('class="media-img cover'))
  assert.doesNotMatch(html, /<video|\.mp4|_Cover_02\.gif/)
})

test('preload follows nested imports and rejects a broken manifest', () => {
  const manifest = {
    'index.html': { file: 'assets/index.js', imports: ['_a.js'], css: ['assets/index.css'] },
    '_a.js': { file: 'assets/a.js', imports: ['_b.js', 'index.html'], css: ['assets/a.css'] },
    '_b.js': { file: 'assets/b.js', imports: ['_a.js'] },
  }
  assert.equal(renderAssets(manifest, 'index.html').preload, '<link rel="modulepreload" href="/assets/a.js" /><link rel="modulepreload" href="/assets/b.js" />')
  assert.match(renderAssets(manifest, 'index.html').css, /a\.css.*index\.css/)
  assert.throws(() => renderAssets({ 'index.html': { file: 'x.js', imports: ['_gone.js'] } }, 'index.html'), /_gone\.js/)
})

test('an address that ends with index.html becomes the address of its page', () => {
  assert.equal(removeIndexHtml(`${siteUrl}/index.html`), `${siteUrl}/`)
  assert.equal(removeIndexHtml(`${siteUrl}/index.html?a=1#b`), `${siteUrl}/?a=1#b`)
  for (const { route } of pages) assert.equal(removeIndexHtml(`${siteUrl}${route}index.html`), siteUrl + route)
  for (const path of ['/', '/about/', '/about', '/my-index.html', '/?next=/index.html']) {
    assert.equal(removeIndexHtml(siteUrl + path), siteUrl + path)
  }
})
