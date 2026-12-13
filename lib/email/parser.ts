import * as cheerio from 'cheerio'

export interface ExtractedLink {
  url: string
  text: string
  type: 'article' | 'social' | 'unsubscribe' | 'other'
  contextText?: string  // Surrounding paragraph text from newsletter HTML (fallback content)
}

export interface ParsedNewsletter {
  subject: string
  from: string
  date: Date
  plainText: string
  links: ExtractedLink[]
  images: string[]
}

// Domains that are typically social media or not article content
const SOCIAL_DOMAINS = [
  'twitter.com', 'x.com',
  'facebook.com', 'fb.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com', 'youtu.be',
  'tiktok.com',
  'threads.net',
  'reddit.com',
]

// Patterns that indicate unsubscribe/management links
const UNSUBSCRIBE_PATTERNS = [
  'unsubscribe',
  'abmelden',
  'opt-out',
  'optout',
  'manage preferences',
  'email preferences',
  'einstellungen',
  'abbestellen',
]

/**
 * Parse newsletter HTML and extract relevant content
 */
export function parseNewsletterHtml(
  html: string,
  subject: string,
  from: string,
  date: Date
): ParsedNewsletter {
  const $ = cheerio.load(html)

  // Extract plain text (cleaned)
  const plainText = extractPlainText($)

  // Extract all links
  const links = extractLinks($)

  // Extract images
  const images = extractImages($)

  return {
    subject,
    from,
    date,
    plainText,
    links,
    images,
  }
}

// Patterns that indicate the start of forwarded email content
const FORWARDED_MESSAGE_PATTERNS = [
  /---------- Forwarded message ---------/i,  // Gmail
  /-------- Original Message --------/i,
  /Begin forwarded message:/i,
  /Anfang der weitergeleiteten Nachricht:/i,  // German
  /Weitergeleitete Nachricht:/i,
  /-----Original Message-----/i,
  />>> Original Message >>>/i,
]

/**
 * Extract clean plain text from HTML
 * For forwarded emails, extracts the forwarded content (after the forwarding markers)
 */
function extractPlainText($: cheerio.CheerioAPI): string {
  // Remove script, style, and other non-content elements
  $('script, style, head, nav, footer, .footer, .unsubscribe').remove()

  // Get text content
  let text = $('body').text() || $.root().text()

  // Clean up whitespace
  text = text
    .replace(/\s+/g, ' ')
    .replace(/\n\s*\n/g, '\n\n')
    .trim()

  // Check if this is a forwarded email and extract the forwarded content
  text = extractForwardedContent(text)

  return text
}

/**
 * Extract the forwarded content from an email if it contains forwarding markers.
 * This handles the case where users forward newsletters with "+dailyrepo" tag -
 * the actual content is AFTER the user's signature and forwarding headers.
 */
function extractForwardedContent(text: string): string {
  for (const pattern of FORWARDED_MESSAGE_PATTERNS) {
    const match = text.match(pattern)
    if (match && match.index !== undefined) {
      // Found a forwarding marker - extract content after it
      const afterMarker = text.substring(match.index + match[0].length)

      // Skip the forwarding headers (From:, To:, Date:, Subject:) that come after the marker
      // These typically appear in the first few lines after the forwarding marker
      const contentAfterHeaders = skipForwardingHeaders(afterMarker)

      if (contentAfterHeaders.trim().length > 100) {
        // Only use the forwarded content if it's substantial
        return contentAfterHeaders.trim()
      }
    }
  }

  return text
}

/**
 * Skip the email headers that appear after a forwarding marker.
 * Headers like "Von:", "From:", "Date:", "Subject:", "An:", "To:" etc.
 */
function skipForwardingHeaders(text: string): string {
  const lines = text.split('\n')
  let contentStartIndex = 0

  // Headers to skip (in various languages)
  const headerPatterns = [
    /^(Von|From|De):/i,
    /^(An|To|À):/i,
    /^(Datum|Date):/i,
    /^(Betreff|Subject|Objet):/i,
    /^(Gesendet|Sent|Envoyé):/i,
    /^(Cc|Kopie):/i,
    /^\s*$/,  // Empty lines
  ]

  // Skip consecutive header lines at the start
  for (let i = 0; i < lines.length && i < 15; i++) {
    const line = lines[i].trim()
    const isHeader = headerPatterns.some(p => p.test(line))

    if (!isHeader && line.length > 0) {
      // Found first non-header, non-empty line
      contentStartIndex = i
      break
    }
    contentStartIndex = i + 1
  }

  return lines.slice(contentStartIndex).join('\n')
}

/**
 * Extract and categorize links from HTML
 */
function extractLinks($: cheerio.CheerioAPI): ExtractedLink[] {
  const links: ExtractedLink[] = []
  const seenUrls = new Set<string>()

  $('a[href]').each((_, element) => {
    const $el = $(element)
    const href = $el.attr('href')
    const text = $el.text().trim()

    if (!href) return

    // Skip mailto, tel, and anchor links
    if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('#')) {
      return
    }

    // Clean and normalize the URL
    const cleanUrl = cleanAndNormalizeUrl(href)
    if (!cleanUrl) return

    // Skip duplicates
    if (seenUrls.has(cleanUrl)) return
    seenUrls.add(cleanUrl)

    // Categorize the link
    const type = categorizeLink(cleanUrl, text)

    // Extract surrounding paragraph/cell text as context for fallback content
    const $parent = $el.closest('td, p, div, li, blockquote')
    const parentText = $parent.length > 0
      ? $parent.text().trim().replace(/\s+/g, ' ').slice(0, 500)
      : undefined
    // Only include context when it adds meaningful content beyond the link text
    const contextText = parentText && parentText.length > text.length + 20 ? parentText : undefined

    links.push({
      url: cleanUrl,
      text: text || cleanUrl,
      type,
      contextText,
    })
  })

  return links
}

/**
 * Extract image URLs from HTML
 */
function extractImages($: cheerio.CheerioAPI): string[] {
  const images: string[] = []
  const seenUrls = new Set<string>()

  $('img[src]').each((_, element) => {
    const src = $(element).attr('src')
    if (!src) return

    // Skip data URIs and tracking pixels
    if (src.startsWith('data:')) return
    if (src.includes('tracking') || src.includes('pixel') || src.includes('beacon')) return

    // Skip tiny images (likely tracking)
    const width = $(element).attr('width')
    const height = $(element).attr('height')
    if ((width && parseInt(width) < 10) || (height && parseInt(height) < 10)) return

    if (!seenUrls.has(src)) {
      seenUrls.add(src)
      images.push(src)
    }
  })

  return images
}

/**
 * Clean and normalize a URL
 */
function cleanAndNormalizeUrl(url: string): string | null {
  try {
    // Handle relative URLs
    if (url.startsWith('//')) {
      url = 'https:' + url
    }

    // Parse URL
    const parsed = new URL(url)

    // Only allow HTTP/HTTPS URLs — reject javascript:, data:, mailto:, etc.
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }

    // Remove common tracking parameters
    const trackingParams = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
      'mc_cid', 'mc_eid',
      'ref', 'source',
      'fbclid', 'gclid',
      '__s', '_hsenc', '_hsmi',
    ]

    trackingParams.forEach(param => {
      parsed.searchParams.delete(param)
    })

    // Reconstruct URL without tracking params
    return parsed.toString()
  } catch {
    // Invalid URL
    return null
  }
}

/**
 * Categorize a link based on URL and text
 */
function categorizeLink(url: string, text: string): ExtractedLink['type'] {
  const lowerUrl = url.toLowerCase()
  const lowerText = text.toLowerCase()

  // Check for unsubscribe links
  for (const pattern of UNSUBSCRIBE_PATTERNS) {
    if (lowerUrl.includes(pattern) || lowerText.includes(pattern)) {
      return 'unsubscribe'
    }
  }

  // Check for social media links
  try {
    const hostname = new URL(url).hostname.replace('www.', '')
    for (const domain of SOCIAL_DOMAINS) {
      if (hostname === domain || hostname.endsWith('.' + domain)) {
        return 'social'
      }
    }
  } catch {
    // Invalid URL, categorize as other
    return 'other'
  }

  // Check if it looks like an article link
  if (isLikelyArticleUrl(url)) {
    return 'article'
  }

  return 'other'
}

/**
 * Check if a URL is likely an article
 */
function isLikelyArticleUrl(url: string): boolean {
  const lowerUrl = url.toLowerCase()

  // Skip common non-article paths
  const nonArticlePaths = [
    '/login', '/signup', '/register',
    '/account', '/profile', '/settings',
    '/cart', '/checkout', '/shop',
    '/about', '/contact', '/privacy', '/terms',
    '/unsubscribe', '/preferences',
    '/subscribe', '/subscription',
    '/app', '/app-link',
    '/survey', '/form',
    '/introducing-the-substack-app',
  ]

  for (const path of nonArticlePaths) {
    if (lowerUrl.includes(path)) {
      return false
    }
  }

  // Skip non-article domains entirely
  const nonArticleDomains = [
    'typeform.com',      // Surveys
    'forms.gle',         // Google Forms
    'surveymonkey.com',  // Surveys
    'docs.google.com',   // Google Docs
    'drive.google.com',  // Google Drive
    'calendly.com',      // Scheduling
    'zoom.us',           // Video calls
    'teams.microsoft.com',
    'slack.com',
    'discord.com',
    'apps.apple.com',    // App Store
    'play.google.com',   // Play Store
    'wsj.com/subscribe', // Subscription pages
    'nytimes.com/subscription',
  ]

  try {
    const hostname = new URL(url).hostname.toLowerCase()
    for (const domain of nonArticleDomains) {
      if (hostname.includes(domain) || lowerUrl.includes(domain)) {
        return false
      }
    }
  } catch {
    return false
  }

  // Skip URLs with subscription/survey keywords
  const skipKeywords = [
    'subscribe?',
    'subscription?',
    'survey',
    'form.typeform',
    'win-$',
    'win $',
    'annual-survey',
  ]

  for (const keyword of skipKeywords) {
    if (lowerUrl.includes(keyword)) {
      return false
    }
  }

  // Common article URL patterns
  const articlePatterns = [
    /\/\d{4}\/\d{2}\//, // Date-based paths like /2024/01/
    /\/articles?\//,
    /\/posts?\//,
    /\/blog\//,
    /\/news\//,
    /\/story\//,
    /\/p\/[a-z0-9-]+/i, // Medium-style paths
    /-[a-z0-9]{6,}$/i, // URLs ending with slug-hash
    /substack\.com\/redirect\//, // Substack tracking redirects (contain encoded article URLs)
    /customeriomail\.com\/e\/c\//, // Customer.io tracking redirects (The Information, etc.)
    /links\.morningbrew\.com\//, // Morning Brew tracking links
    /link\.mail\.beehiiv\.com\//, // Beehiiv newsletter tracking
    /click\.convertkit-mail/, // ConvertKit tracking
    // Additional newsletter tracking URL patterns
    /cmail\d+\.com\/t\//, // Campaign Monitor (10point.cmail19.com/t/...)
    /klclick\d*\.com\/l\//, // Klaviyo (ctrk.klclick1.com/l/...)
    /list-manage\.com\/track\/click/, // Mailchimp (*.list-manage.com/track/click)
    /\/ss\/c\/u001\./, // Sendgrid-style tracking (/ss/c/u001....)
    /\.com\/s\/c\/[A-Za-z0-9]/, // Business Insider style (l.businessinsider.com/s/c/...)
    // Additional patterns for common newsletter services
    /trk\.wsj\.com/, // WSJ tracking links
    /nl\.nytimes\.com/, // NYT tracking links
    /strictlyvc\.com\/ss\/c\//, // StrictlyVC tracking (custom domain)
    /theresanaiforthat\.com/, // TAAFT newsletter links
  ]

  for (const pattern of articlePatterns) {
    if (pattern.test(lowerUrl)) {
      return true
    }
  }

  // Has a meaningful path (not just homepage)
  try {
    const pathname = new URL(url).pathname
    if (pathname.length > 10 && pathname.includes('/')) {
      return true
    }
  } catch {
    return false
  }

  return false
}

/**
 * Extract the main content areas from a newsletter
 */
export function extractMainContent($: cheerio.CheerioAPI): string {
  // Try to find the main content container
  const mainSelectors = [
    'article',
    '[role="main"]',
    '.content',
    '.main-content',
    '.email-content',
    '.body-content',
    'table.body', // Common in email templates
  ]

  for (const selector of mainSelectors) {
    const content = $(selector).first()
    if (content.length > 0) {
      return content.html() || ''
    }
  }

  // Fallback to body
  return $('body').html() || $.html()
}
