import { useEffect } from 'react'

type LinkLike = { href: string; target?: string; hasAttribute(name: string): boolean }
type ClickLike = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }

/** True when following this link click would leave the current page of the app (and so lose unsaved work). */
export function linkLeavesPage(link: LinkLike, click: ClickLike, current: { origin: string; pathname: string; search: string }): boolean {
  if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return false
  let url: URL
  try { url = new URL(link.href, current.origin) } catch { return false }
  if (url.origin !== current.origin) return true
  return url.pathname !== current.pathname || url.search !== current.search
}

/**
 * While `active`, asks before leaving the page: on reload/close (the browser's own dialog) and on any
 * link inside the app, such as the panel's side menu. The panel uses BrowserRouter, so react-router's
 * useBlocker is not available; link clicks are intercepted in the capture phase, before the router sees them.
 */
export function useUnsavedChangesWarning(active: boolean, message: string): void {
  useEffect(() => {
    if (!active) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') as HTMLAnchorElement | null : null
      if (!link || !linkLeavesPage(link, event, window.location)) return
      if (window.confirm(message)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [active, message])
}
