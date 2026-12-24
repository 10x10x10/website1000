import { fileURLToPath } from 'url'
import path, { dirname, join, resolve } from 'path'
import fs from 'fs'
import { createRequire } from 'module'
import { build, createServer, type Manifest } from 'vite'
import React from 'react'
import ReactDOMServer from 'react-dom/server'
import { type HelmetServerState } from 'react-helmet-async'
import { fillTemplate, renderAssets, renderSitemap } from './ssgHtml'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const projectRoot = resolve(__dirname, '..')
const outDir = join(projectRoot, 'dist')
const templatePath = join(projectRoot, 'template.html')
const manifestPath = join(outDir, '.vite', 'manifest.json')

function log(v: string) {
    console.log(`[SSG] ${v}`);
}

function ensureDist() {
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true })
    }
}

function getHtmlTemplate() {
    return fs.readFileSync(templatePath, 'utf8')
}

type HelmetContext = {
    helmet?: HelmetServerState
}

type RouteConfig = {
    path: string
    element: unknown
}

type AppModule = {
    default: React.ComponentType<any>
}

type RoutesModule = {
    routes: RouteConfig[]
    routeErrors: string[]
}

type PageMetaModule = {
    getPageUrl: (routePath: string) => string
    isErrorRoute: (routePath: string) => boolean
}

type SharedModule = {
    getCssText: () => string
    resetCss: () => void
}

function renderHead(helmet: HelmetServerState | {}) {
    const safeHelmet = helmet as HelmetServerState
    const title = safeHelmet.title?.toString() ?? ''
    const meta = safeHelmet.meta?.toString() ?? ''
    const link = safeHelmet.link?.toString() ?? ''
    const script = safeHelmet.script?.toString() ?? ''
    const other =
        `${safeHelmet.base?.toString() ?? ''}` +
        `${safeHelmet.style?.toString() ?? ''}` +
        `${safeHelmet.noscript?.toString() ?? ''}` +
        `${safeHelmet.htmlAttributes?.toString() ?? ''}` +
        `${safeHelmet.bodyAttributes?.toString() ?? ''}`
    return `${title}${meta}${link}${script}${other}`
}

async function main() {
    ensureDist()

    log('Building client assets...')
    await build({
        root: projectRoot,
        configFile: resolve(projectRoot, 'vite.config.ts'),
        build: {
            outDir,
            manifest: true,
            rollupOptions: {
                input: join(projectRoot, 'index.html'),
            },
        },
    })

    const template = getHtmlTemplate()
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest
    const { css, preload, script } = renderAssets(manifest, 'index.html')

    const server = await createServer({
        root: projectRoot,
        server: {
            middlewareMode: true,
        },
    })

    const appModule = await server.ssrLoadModule('/src/App') as AppModule
    const routesModule = await server.ssrLoadModule('/src/routes') as RoutesModule
    const { getPageUrl, isErrorRoute } = await server.ssrLoadModule('/src/lib/pageMeta') as PageMetaModule
    const { getCssText, resetCss } = await server.ssrLoadModule('@1000website/shared') as SharedModule
    const App = appModule.default
    // Vite SSR externalizes react-router-dom and loads its CommonJS build; load StaticRouter the same way
    // so it shares the same react-router instance (and Router context) as App.
    const { StaticRouter } = createRequire(import.meta.url)('react-router-dom') as typeof import('react-router-dom')
    const { routes, routeErrors } = routesModule
    
    await server.close();

    if (routeErrors.length > 0) {
        throw new Error(`[SSG] ${routeErrors.length} route(s) are broken:\n${routeErrors.join('\n')}`)
    }

    const routePaths = routes
        .map((route: RouteConfig) => route.path)
        .filter((path) => path !== '*')

    console.log('');
    log(`Start Generating...`)

    const totalRouteCount = routePaths.length;
    let currentRouteCount = 0;
    for (const routePath of routePaths) {
        const helmetContext: HelmetContext = {}
        resetCss()
        const appHtml = ReactDOMServer.renderToString(
            React.createElement(App, {
                Router: StaticRouter,
                routerProps: { location: routePath },
                helmetContext,
            })
        )

        const helmet = helmetContext.helmet || {}
        const headHtml = renderHead(helmet)
        // Stitches adds its rules after the stylesheet in the browser; keep that order here.
        const stitchesCss = `<style id="stitches">${getCssText()}</style>`

        const html = fillTemplate(template, {
            app: appHtml,
            head: `${headHtml}${css}${stitchesCss}${preload}`,
            script,
        })

        const outputPath = routePath === '/' ? join(outDir, 'index.html') : join(outDir, routePath.slice(1), 'index.html')
        fs.mkdirSync(dirname(outputPath), { recursive: true })
        fs.writeFileSync(outputPath, html, 'utf8')
        // GitHub Pages shows the top-level 404.html for unknown URLs.
        if (routePath === '/404') fs.writeFileSync(join(outDir, '404.html'), html, 'utf8')

        currentRouteCount++;
        log(`Generated (${currentRouteCount}/${totalRouteCount})\t${routePath}`)
    }

    const pageUrls = routePaths.filter((routePath) => !isErrorRoute(routePath)).map(getPageUrl)
    fs.writeFileSync(join(outDir, 'sitemap.xml'), renderSitemap(pageUrls), 'utf8')

    log(`SSG completed`)
    console.log('');
}

main().catch((err) => {
    console.error(err)
    process.exit(1)
})
