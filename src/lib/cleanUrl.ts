// GitHub Pages also serves every page at ".../index.html", but the router only knows the address without it.
export function removeIndexHtml(href: string): string {
  const url = new URL(href)
  url.pathname = url.pathname.replace(/\/index\.html$/, '/')
  return url.href
}
