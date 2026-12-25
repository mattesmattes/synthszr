// DOM processor: Sanitize all outbound link hrefs

import { sanitizeUrl } from '@/lib/utils/url-sanitizer'

/**
 * Sanitize all outbound link hrefs in the container.
 * Removes tracking params, subscriber IDs, etc.
 */
export function sanitizeAllLinks(container: HTMLElement): void {
  const allLinks = container.querySelectorAll('a[href]')
  allLinks.forEach((a: Element) => {
    const rawHref = a.getAttribute('href')
    if (!rawHref) return
    const href = rawHref.trim()
    // Allow internal single-slash relative paths and fragment links
    if ((href.startsWith('/') && !href.startsWith('//')) || href.startsWith('#')) {
      return
    }
    const clean = sanitizeUrl(href)
    if (!clean) {
      a.removeAttribute('href')
    } else if (clean !== rawHref) {
      a.setAttribute('href', clean)
    }
  })
}
