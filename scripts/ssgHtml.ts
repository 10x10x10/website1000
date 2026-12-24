import type { Manifest } from 'vite'

export function renderAssets(manifest: Manifest, entryKey: string) {
    const entry = manifest[entryKey]
    if (!entry) throw new Error(`Entry not found in Vite manifest: ${entryKey}`)

    // manifest "imports" holds manifest keys, not file paths, and only direct imports.
    const importedKeys = new Set<string>()
    const cssFiles = new Set<string>()
    const visit = (key: string) => {
        const chunk = manifest[key]
        if (!chunk) throw new Error(`Chunk not found in Vite manifest: ${key}`)
        for (const importKey of chunk.imports || []) {
            if (importKey === entryKey || importedKeys.has(importKey)) continue
            importedKeys.add(importKey)
            visit(importKey)
        }
        for (const file of chunk.css || []) cssFiles.add(file)
    }
    visit(entryKey)

    const css = [...cssFiles]
        .map((file) => `<link rel="stylesheet" href="/${file}" />`)
        .join('')
    const preload = [...importedKeys]
        .map((key) => `<link rel="modulepreload" href="/${manifest[key].file}" />`)
        .join('')
    const script = `<script type="module" src="/${entry.file}"></script>`
    return { css, preload, script }
}

// Fill every slot in one pass, so page content that contains "$'" or "{{head}}" stays as plain text.
export function fillTemplate(template: string, slots: { app: string, head: string, script: string }) {
    return template.replace(/\{\{(app|head|script)\}\}/g, (_match, name: keyof typeof slots) => slots[name])
}

export function renderSitemap(urls: string[]) {
    const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const entries = urls.map((url) => `  <url><loc>${escapeXml(url)}</loc></url>\n`).join('')
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}</urlset>\n`
}
