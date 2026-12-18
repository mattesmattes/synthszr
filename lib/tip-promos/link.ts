const ALLOWED_INTERNAL_HOSTS = new Set([
  'synthszr.com',
  'www.synthszr.com',
  'synthszr.vercel.app',
])

const PREFERENCES_PATH_RE = /^\/(?:[a-z]{2,5}\/)?newsletter\/preferences\/?$/i

function parseInternalUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.startsWith('//')) return null

  if (trimmed.startsWith('/')) {
    try {
      return new URL(trimmed, 'https://www.synthszr.com')
    } catch {
      return null
    }
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (!ALLOWED_INTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }

  return null
}

/**
 * Returns true when a Tip Promo CTA points to the site's language switcher
 * (`/?openLangSwitch=1`) or newsletter language preferences (`/newsletter/preferences`).
 * Only matches relative paths or trusted Synthszr origins.
 */
export function isLanguageSwitchPromoUrl(rawUrl: string): boolean {
  const parsed = parseInternalUrl(rawUrl)
  if (!parsed) return false

  if (PREFERENCES_PATH_RE.test(parsed.pathname)) {
    return true
  }

  return parsed.searchParams.get('openLangSwitch') === '1'
}

/**
 * Resolves the web-view href + target behavior for a Tip Promo CTA.
 * Language-switch promos stay in the same tab and open the header language
 * switcher popup (`/?openLangSwitch=1`), even when configured as `/newsletter/preferences`.
 */
export function resolveTipPromoWebLink(rawUrl: string): {
  href: string
  isExternal: boolean
} {
  const trimmed = rawUrl.trim()
  if (isLanguageSwitchPromoUrl(trimmed)) {
    const parsed = parseInternalUrl(trimmed)!
    if (PREFERENCES_PATH_RE.test(parsed.pathname)) {
      return { href: '/?openLangSwitch=1', isExternal: false }
    }
    return {
      href: `${parsed.pathname}${parsed.search}${parsed.hash}`,
      isExternal: false,
    }
  }

  return {
    href: trimmed,
    isExternal: trimmed.startsWith('http'),
  }
}
