import { useEffect, useState } from 'react'

// Moving between the calendar and the results without a page load. Links marked data-nav are taken over;
// every other link (the Discord dashboard, the admin panel, other sites) stays an ordinary page load.

const listeners = new Set()

export function navigate(href) {
  const target = new URL(href, window.location.href)
  if (target.origin !== window.location.origin) {
    window.location.assign(target.href)
    return
  }
  if (target.href === window.location.href) return
  const changesPage = target.pathname !== window.location.pathname
  window.history.pushState(null, '', target.pathname + target.search + target.hash)
  if (changesPage) window.scrollTo(0, 0)
  for (const listener of listeners) listener()
  // The same page at another address (the header's link to the page you are on): it re-reads its hash.
  if (!changesPage) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function usePathname() {
  const [pathname, setPathname] = useState(() => window.location.pathname)
  useEffect(() => {
    const update = () => setPathname(window.location.pathname)
    listeners.add(update)
    window.addEventListener('popstate', update)
    return () => {
      listeners.delete(update)
      window.removeEventListener('popstate', update)
    }
  }, [])
  return pathname
}

// A plain click on a data-nav link; a modified click (new tab, new window) keeps the browser's own behaviour.
export function onNavClick(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target.closest?.('a[data-nav]')
  if (!link || link.target) return
  event.preventDefault()
  navigate(link.getAttribute('href'))
}
