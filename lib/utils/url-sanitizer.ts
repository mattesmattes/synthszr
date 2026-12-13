/**
 * URL Sanitizer
 * Removes tracking parameters and session identifiers from URLs
 * to prevent leaking subscriber data when publishing links
 */

// Tracking parameters to always remove
const TRACKING_PARAMS = new Set([
  // Beehiiv
  '_bhlid',
  '_bhiiv',
  'bhcid',
  'bhcl_id',
  'bh_uid',
  'last_resource_guid',
  'jwt_token',
  // UTM tracking
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  // Facebook/Meta
  'fbclid',
  'fb_action_ids',
  'fb_action_types',
  'fb_source',
  // Google
  'gclid',
  'gclsrc',
  'dclid',
  // Mailchimp
  'mc_eid',
  'mc_cid',
  // Twitter/X
  'twclid',
  // LinkedIn
  'li_fat_id',
  // Microsoft/Bing
  'msclkid',
  // HubSpot
  '__hsfp',
  '__hssc',
  '__hstc',
  'hsCtaTracking',
  // Marketo
  'mkt_tok',
  // Drip
  '__s',
  // Klaviyo
  '_kx',
  // Generic tracking
  'ref',
  'ref_src',
  'ref_url',
  'source',
  'src',
  'campaign',
  'trk',
  'track',
  'tracking',
  'sid',
  'session',
  'sessionid',
  'session_id',
  'subscriber',
  'subscriber_id',
  'user_id',
  'email_id',
  'link_id',
  'redirect',
  'redir',
  // Substack
  'r', // Substack referrer tracking
  'publication_id',
  // SendGrid
  'sg_uid',
  // Customer.io
  'cio_id',
  'cio_link_id',
])

// Patterns for parameters that look like session/tracking IDs (long hex strings)
const SUSPICIOUS_PARAM_PATTERNS = [
  /^[a-f0-9]{24,}$/i,  // Long hex strings (24+ chars)
  /^[a-f0-9-]{32,}$/i, // UUID-like strings
]

// Domains that are tracking/redirect services (URLs should be flagged, not published)
const TRACKING_REDIRECT_DOMAINS = [
  'links.beehiiv.com',
  'u001.beehiiv.com',
  'mail.beehiiv.com',
  'customeriomail.com',
  'click.convertkit-mail.com',
  'click.convertkit-mail2.com',
  'email.mg.substack.com',
  'list-manage.com',
  'mailchimp.com',
  'sendinblue.com',
  'sendgrid.net',
  'mailgun.org',
  'tracking.tldrnewsletter.com',
  't.co', // Twitter shortener
]

// Tracking paths - hostname + path combinations that indicate tracking URLs
const TRACKING_PATHS = [
  { hostname: 'substack.com', pathPrefix: '/redirect' },
  { hostname: 'every.to', pathPrefix: '/emails/click' },
  { hostname: 'link.mail.beehiiv.com', pathPrefix: '/' },
]

/**
 * Check if a URL is a tracking/redirect service URL that shouldn't be published
 */
export function isTrackingRedirectUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const hostname = parsed.hostname.toLowerCase()
    const pathname = parsed.pathname.toLowerCase()

    // Check domain-only tracking services
    const isDomainTracker = TRACKING_REDIRECT_DOMAINS.some(domain =>
      hostname === domain || hostname.endsWith('.' + domain)
    )
    if (isDomainTracker) return true

    // Check hostname + path tracking patterns
    const isPathTracker = TRACKING_PATHS.some(tracker =>
      (hostname === tracker.hostname || hostname.endsWith('.' + tracker.hostname)) &&
      pathname.startsWith(tracker.pathPrefix)
    )
    return isPathTracker
  } catch {
    return false
  }
}

/**
 * Check if a parameter value looks like a tracking/session ID
 */
function isSuspiciousParamValue(value: string): boolean {
  // Check if value matches suspicious patterns
  return SUSPICIOUS_PARAM_PATTERNS.some(pattern => pattern.test(value))
}

/**
 * Extract the destination domain from a tracking redirect URL.
 * Tries query params first, then URL-encoded values in the path.
 * Returns just the origin (e.g. "https://techmeme.com") or null.
 */
function extractRedirectDomain(url: string): string | null {
  try {
    const parsed = new URL(url)

    // 1. Check common redirect query params for an embedded URL
    const redirectParams = ['url', 'u', 'to', 'href', 'link', 'target', 'redirect_url', 'redirect', 'destination']
    for (const param of redirectParams) {
      const value = parsed.searchParams.get(param)
      if (value) {
        try {
          const dest = new URL(value)
          if (dest.protocol === 'https:' || dest.protocol === 'http:') {
            return dest.origin
          }
        } catch { /* not a valid URL */ }
        // Try URL-decoding the value
        try {
          const decoded = decodeURIComponent(value)
          const dest = new URL(decoded)
          if (dest.protocol === 'https:' || dest.protocol === 'http:') {
            return dest.origin
          }
        } catch { /* not a valid URL */ }
      }
    }

    // 2. Scan ALL query param values for embedded URLs (some trackers use opaque param names)
    for (const [, value] of parsed.searchParams) {
      if (value.startsWith('http://') || value.startsWith('https://')) {
        try {
          const dest = new URL(value)
          // Ignore if destination is also a tracking domain
          if (!isTrackingRedirectUrl(dest.origin)) {
            return dest.origin
          }
        } catch { /* not a valid URL */ }
      }
    }

    // 3. Customer.io Base64-JSON redirect URLs (path contains base64-encoded JSON with "href")
    if (parsed.hostname.includes('customeriomail.com')) {
      const pathParts = parsed.pathname.split('/')
      const b64Part = pathParts[pathParts.length - 1]
      if (b64Part && b64Part.length > 20) {
        try {
          const decoded = JSON.parse(Buffer.from(b64Part, 'base64').toString())
          if (decoded.href) {
            const dest = new URL(decoded.href)
            return dest.origin
          }
        } catch { /* not valid base64 JSON */ }
      }
    }

    // 4. Look for URL-encoded URLs in the path (e.g. /redirect/https%3A%2F%2Ftarget.com%2F...)
    const decodedPath = decodeURIComponent(parsed.pathname)
    const urlInPath = decodedPath.match(/https?:\/\/[^\s/]+/)
    if (urlInPath) {
      try {
        const dest = new URL(urlInPath[0])
        if (!isTrackingRedirectUrl(dest.origin)) {
          return dest.origin
        }
      } catch { /* not a valid URL */ }
    }
  } catch { /* ignore parse errors */ }

  return null
}

/**
 * Sanitize a URL by removing tracking parameters
 * For tracking redirect URLs: extracts the destination domain (no path/slug)
 * Returns the cleaned URL or null if no usable URL can be determined
 */
export function sanitizeUrl(url: string | null | undefined): string | null {
  if (!url) return null

  // Skip relative URLs and fragments silently — not absolute URLs, nothing to sanitize
  if (url.startsWith('#') || url.startsWith('/') || !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    return null
  }

  try {
    const parsed = new URL(url)

    // Only allow safe web protocols — reject javascript:, data:, vbscript:, etc.
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }

    // If this is a tracking redirect URL, try to extract the destination domain
    if (isTrackingRedirectUrl(url)) {
      const domain = extractRedirectDomain(url)
      if (domain) {
        console.log(`[URL Sanitizer] Tracking redirect → domain: ${domain} (from ${url.slice(0, 60)}...)`)
        return domain
      }
      // Keep canonicalized URL (percent-encoding quotes/spaces) rather than raw string
      console.log(`[URL Sanitizer] Keeping tracking redirect (no destination found): ${url.slice(0, 80)}...`)
      return parsed.toString()
    }

    // Remove known tracking parameters
    const paramsToRemove: string[] = []

    parsed.searchParams.forEach((value, key) => {
      const keyLower = key.toLowerCase()

      // Check if key is a known tracking param
      if (TRACKING_PARAMS.has(keyLower)) {
        paramsToRemove.push(key)
        return
      }

      // Check if key starts with common tracking prefixes
      if (keyLower.startsWith('utm_') ||
          keyLower.startsWith('mc_') ||
          keyLower.startsWith('fb_') ||
          keyLower.startsWith('__')) {
        paramsToRemove.push(key)
        return
      }

      // Check if value looks like a session/tracking ID
      if (isSuspiciousParamValue(value)) {
        console.log(`[URL Sanitizer] Removing suspicious param: ${key}=${value.slice(0, 20)}...`)
        paramsToRemove.push(key)
      }
    })

    // Remove the identified params
    for (const param of paramsToRemove) {
      parsed.searchParams.delete(param)
    }

    // Also clean up hash if it looks like tracking
    if (parsed.hash && isSuspiciousParamValue(parsed.hash.slice(1))) {
      parsed.hash = ''
    }

    return parsed.toString()
  } catch (error) {
    console.error('[URL Sanitizer] Failed to parse URL:', url, error)
    return null
  }
}

/**
 * Sanitize a URL and extract a clean version for public display
 * Also returns metadata about what was removed
 */
export function sanitizeUrlWithInfo(url: string | null | undefined): {
  sanitized: string | null
  original: string | null
  isBlocked: boolean
  removedParams: string[]
} {
  if (!url) {
    return { sanitized: null, original: null, isBlocked: false, removedParams: [] }
  }

  const isBlocked = isTrackingRedirectUrl(url)
  if (isBlocked) {
    return { sanitized: null, original: url, isBlocked: true, removedParams: [] }
  }

  try {
    const parsed = new URL(url)
    const removedParams: string[] = []

    parsed.searchParams.forEach((value, key) => {
      const keyLower = key.toLowerCase()

      if (TRACKING_PARAMS.has(keyLower) ||
          keyLower.startsWith('utm_') ||
          keyLower.startsWith('mc_') ||
          keyLower.startsWith('fb_') ||
          keyLower.startsWith('__') ||
          isSuspiciousParamValue(value)) {
        removedParams.push(key)
      }
    })

    for (const param of removedParams) {
      parsed.searchParams.delete(param)
    }

    return {
      sanitized: parsed.toString(),
      original: url,
      isBlocked: false,
      removedParams
    }
  } catch {
    return { sanitized: url, original: url, isBlocked: false, removedParams: [] }
  }
}

/**
 * Batch sanitize multiple URLs
 */
export function sanitizeUrls(urls: (string | null | undefined)[]): (string | null)[] {
  return urls.map(sanitizeUrl)
}

const MAX_MARKDOWN_URL_LEN = 2048

/**
 * Linear-time O(N) markdown link scanner for `[text](url)`.
 * Equivalent to `/\[([^\]]*)\]\(([^)]+)\)/g` without backtracking on unclosed brackets or parens.
 */
function replaceMarkdownLinksLinear(
  content: string,
  replacer: (match: string, text: string, url: string) => string,
): string {
  const out: string[] = []
  let cursor = 0
  let searchPos = 0
  let cachedCloseParen = -2

  while (searchPos < content.length) {
    const openBracket = content.indexOf('[', searchPos)
    if (openBracket === -1) break

    const closeBracket = content.indexOf(']', openBracket + 1)
    if (closeBracket === -1) break

    if (content[closeBracket + 1] !== '(') {
      // Every '[' before closeBracket shares this same closeBracket (not followed by '('),
      // so skip straight past closeBracket without rescanning intermediate '[' characters.
      searchPos = closeBracket + 1
      continue
    }

    const urlStart = closeBracket + 2
    if (cachedCloseParen < urlStart) {
      cachedCloseParen = content.indexOf(')', urlStart)
    }
    const closeParen = cachedCloseParen
    if (closeParen === -1) break

    if (closeParen === urlStart || closeParen - urlStart > MAX_MARKDOWN_URL_LEN) {
      searchPos = urlStart
      continue
    }

    const match = content.slice(openBracket, closeParen + 1)
    const text = content.slice(openBracket + 1, closeBracket)
    const url = content.slice(urlStart, closeParen)

    if (!isTrackingRedirectUrl(url) && sanitizeUrl(url) === null) {
      // Not a valid URL (e.g., an unclosed `[a](` wrapping a later `[b](https://...)`);
      // advance past `](` instead of swallowing the inner markdown link.
      searchPos = urlStart
      continue
    }

    if (openBracket > cursor) {
      out.push(content.slice(cursor, openBracket))
    }
    out.push(replacer(match, text, url))
    cursor = closeParen + 1
    searchPos = closeParen + 1
  }

  if (cursor === 0) return content
  if (cursor < content.length) {
    out.push(content.slice(cursor))
  }
  return out.join('')
}

/**
 * Sanitize all URLs within text/markdown content
 * Removes tracking URLs entirely or cleans tracking params from other URLs
 */
export function sanitizeContentUrls(content: string | null | undefined): string {
  if (!content) return ''

  const rawUrlRegex = /https?:\/\/[^\s<>\[\]"']+/g

  // First, handle markdown links in strict O(N) time
  let result = replaceMarkdownLinksLinear(content, (match, text, url) => {
    // If it's a tracking redirect, remove the entire link (keep just the text)
    if (isTrackingRedirectUrl(url)) {
      console.log(`[URL Sanitizer] Removed tracking link from content: ${url.slice(0, 50)}...`)
      return text || '' // Just keep the link text
    }
    // Otherwise, sanitize the URL
    const cleaned = sanitizeUrl(url)
    if (cleaned && cleaned !== url) {
      return `[${text}](${cleaned})`
    }
    return match
  })

  // Then, handle raw URLs (not in markdown format).
  // Use the callback `offset` directly (O(N)) rather than `result.indexOf(url)` (O(N^2)).
  result = result.replace(rawUrlRegex, (url, offset: number, str: string) => {
    // Skip if this URL is part of a markdown link (already handled)
    if (offset >= 2 && str.slice(offset - 2, offset) === '](') {
      return url // Skip, already handled
    }

    // If it's a tracking redirect, remove it entirely
    if (isTrackingRedirectUrl(url)) {
      console.log(`[URL Sanitizer] Removed raw tracking URL from content: ${url.slice(0, 50)}...`)
      return '' // Remove the URL
    }
    // Otherwise, sanitize the URL
    const cleaned = sanitizeUrl(url)
    return cleaned || ''
  })

  return result
}
