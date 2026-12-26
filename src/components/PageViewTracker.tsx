import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void
  }
}

// The Google tag records the first page by itself, but not the pages opened by the router.
// Keep "Page changes based on browser history events" off in GA4, or these pages may count twice.
export default function PageViewTracker() {
  const { pathname } = useLocation()
  const lastPage = useRef<{ pathname: string, url: string } | null>(null)

  useEffect(() => {
    const previous = lastPage.current
    if (!previous) {
      lastPage.current = { pathname, url: window.location.href }
      return
    }
    if (previous.pathname === pathname) return

    // Helmet updates the title in an animation frame that it requested before this one.
    const frame = requestAnimationFrame(() => {
      lastPage.current = { pathname, url: window.location.href }
      window.gtag?.('event', 'page_view', {
        page_title: document.title,
        page_location: window.location.href,
        page_referrer: previous.url,
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [pathname])

  return null
}
