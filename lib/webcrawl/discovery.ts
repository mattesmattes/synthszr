/**
 * WebCrawl v2 Link Discovery (Stage 1 RSS/Sitemap/HTML + Stage 2 Firecrawl /map).
 * Every outbound HTTP fetch uses `safeFetch` + `readResponseBuffer` (SSRF-safe).
 */

import * as cheerio from 'cheerio'
import { parseFeedItems, normalizeArticleUrl } from '@/lib/techmeme/feed'
import { assertPublicUrl, safeFetch, SsrfBlockedError } from '@/lib/security/ssrf'
import { readResponseBuffer } from '@/lib/security/bounded-body'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import type { DiscoveredCandidate, DiscoveryMethod, WebcrawlSource } from '@/lib/webcrawl/types'

const BOT_UA = 'Mozilla/5.0 (compatible; SynthszrBot/2.0; +https://www.synthszr.com)'
const MAX_FEED_BYTES = 2 * 1024 * 1024
const MAX_HTML_BYTES = 3 * 1024 * 1024

const ASSET_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|rss|atom|pdf|zip|mp3|mp4|wav|woff2?|ttf|eot)$/i

const UTILITY_PATH_RE =
  /\/(?:tag|tags|author|authors|category|categories|topic|topics|page|archive|archives|search|login|signin|signup|register|account|subscribe|newsletter|privacy|privacy-policy|terms|terms-of-service|cookies?|legal|imprint|impressum|datenschutz|about|contact|careers?|jobs?|pricing|press|events?|webinars?|podcasts?|videos?|feed|rss|sitemap|case-studies?|downloads?|customers?)(?:\/|$)/i

const CROSS_DOMAIN_AGGREGATORS = new Set(['news.ycombinator.com', 'hnrss.org'])

function cleanHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

/** Filters out assets, utility pages, homepages, and off-domain links. */
export function isLikelyArticleUrl(
  candidateUrl: string,
  baseHost: string,
  allowCrossDomain = false,
): boolean {
  let parsed: URL
  try {
    parsed = new URL(candidateUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false

  const targetHost = cleanHost(parsed.hostname)
  const expectedHost = cleanHost(baseHost)
  if (!allowCrossDomain && targetHost !== expectedHost && !targetHost.endsWith(`.${expectedHost}`)) {
    return false
  }

  const pathname = parsed.pathname || '/'
  if (pathname === '/' || pathname.length < 4) return false
  if (ASSET_EXTENSION_RE.test(pathname)) return false
  if (UTILITY_PATH_RE.test(pathname)) return false

  // Reject single short segment like /ai/ or /news/ (usually listing pages)
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length === 1 && segments[0].length < 18 && !/\d/.test(segments[0])) {
    return false
  }

  return true
}

function extractXmlTag(block: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)</${tagName}>`, 'i')
  const match = block.match(re)
  if (!match) return null
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .trim() || null
}

/** Parses both `<urlset>` and `<sitemapindex>` XML documents. */
export function parseSitemapXml(xml: string): {
  urls: Array<{ loc: string; lastmod: string | null }>
  childSitemaps: string[]
} {
  const urls: Array<{ loc: string; lastmod: string | null }> = []
  const childSitemaps: string[] = []

  const sitemapBlocks = xml.match(/<sitemap\b[^>]*>[\s\S]*?<\/sitemap>/gi) ?? []
  for (const block of sitemapBlocks) {
    const loc = extractXmlTag(block, 'loc')
    if (loc) childSitemaps.push(loc)
  }

  const urlBlocks = xml.match(/<url\b[^>]*>[\s\S]*?<\/url>/gi) ?? []
  for (const block of urlBlocks) {
    const loc = extractXmlTag(block, 'loc')
    if (!loc) continue
    const lastmod = extractXmlTag(block, 'lastmod')
    urls.push({ loc, lastmod })
  }

  return { urls, childSitemaps }
}

/** Extracts likely article links from listing page HTML via cheerio. */
export function extractLinksFromHtml(
  html: string,
  baseUrl: string,
  allowCrossDomain = false,
): DiscoveredCandidate[] {
  let baseParsed: URL
  try {
    baseParsed = new URL(baseUrl)
  } catch {
    return []
  }
  const baseHost = cleanHost(baseParsed.hostname)
  const $ = cheerio.load(html)
  $('nav, footer, header, aside, script, style, noscript').remove()

  const seen = new Set<string>()
  const out: DiscoveredCandidate[] = []

  const selectors = [
    'article a[href]',
    'main h1 a[href], main h2 a[href], main h3 a[href]',
    'h2 a[href], h3 a[href]',
    'main a[href]',
  ]

  for (const selector of selectors) {
    $(selector).each((_, el) => {
      const hrefRaw = $(el).attr('href')?.trim()
      if (!hrefRaw || hrefRaw.startsWith('#') || hrefRaw.startsWith('mailto:') || hrefRaw.startsWith('javascript:')) {
        return
      }
      let resolved: string
      try {
        resolved = new URL(hrefRaw, baseUrl).toString()
      } catch {
        return
      }
      const safe = sanitizeUrl(resolved)
      if (!safe) return
      if (!isLikelyArticleUrl(safe, baseHost, allowCrossDomain)) return

      const norm = normalizeArticleUrl(safe)
      if (seen.has(norm)) return
      seen.add(norm)

      const title = $(el).text().replace(/\s+/g, ' ').trim()
      out.push({
        url: safe,
        title: title.length >= 12 ? title.slice(0, 220) : null,
        discoveredVia: 'html_links',
      })
    })
    if (out.length >= 12) break
  }

  return out
}

export async function discoverFromRss(
  feedUrl: string,
  cutoffMs: number,
  limit: number,
): Promise<DiscoveredCandidate[]> {
  const res = await safeFetch(feedUrl, {
    headers: { 'User-Agent': BOT_UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    timeoutMs: 12_000,
  })
  if (!res.ok) return []

  const xml = (await readResponseBuffer(res, MAX_FEED_BYTES)).toString('utf8')
  const items = parseFeedItems(xml)
  const candidates: DiscoveredCandidate[] = []

  for (const item of items) {
    const safe = sanitizeUrl(item.url)
    if (!safe) continue
    if (item.publishedAt) {
      const ts = Date.parse(item.publishedAt)
      if (Number.isFinite(ts) && ts < cutoffMs) continue
    }
    candidates.push({
      url: safe,
      title: item.title || null,
      publishedAt: item.publishedAt,
      snippet: item.content ? item.content.slice(0, 600) : null,
      discoveredVia: 'rss',
    })
    if (candidates.length >= limit) break
  }

  return candidates
}

export async function discoverFromSitemap(
  siteUrl: string,
  explicitSitemapUrl: string | null | undefined,
  cutoffMs: number,
  limit: number,
): Promise<DiscoveredCandidate[]> {
  let origin: string
  let baseHost: string
  let sectionPrefix = ''
  try {
    const parsed = new URL(siteUrl)
    origin = parsed.origin
    baseHost = cleanHost(parsed.hostname)
    const rawPath = parsed.pathname.replace(/\/+$/, '')
    if (rawPath && rawPath !== '/' && !/\/(?:category|tag|topic)\b/i.test(rawPath)) {
      sectionPrefix = `${rawPath}/`
    }
  } catch {
    return []
  }

  const sitemapCandidates = [
    ...(explicitSitemapUrl ? [explicitSitemapUrl] : []),
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
    `${origin}/news-sitemap.xml`,
  ]

  const allUrls: Array<{ loc: string; lastmod: string | null }> = []

  for (const smUrl of sitemapCandidates) {
    try {
      const res = await safeFetch(smUrl, {
        headers: { 'User-Agent': BOT_UA, Accept: 'application/xml, text/xml;q=0.9, */*;q=0.5' },
        timeoutMs: 10_000,
      })
      if (!res.ok) continue
      const xml = (await readResponseBuffer(res, MAX_FEED_BYTES)).toString('utf8')
      const parsed = parseSitemapXml(xml)

      allUrls.push(...parsed.urls)

      if (parsed.childSitemaps.length > 0) {
        // Prioritize news / blog / post sitemaps
        const rankedChildren = [...parsed.childSitemaps]
          .sort((a, b) => {
            const score = (u: string) =>
              /news|post|article|blog|research|story/i.test(u) ? 0 : 1
            return score(a) - score(b)
          })
          .slice(0, 3)

        for (const childUrl of rankedChildren) {
          try {
            const childRes = await safeFetch(childUrl, {
              headers: { 'User-Agent': BOT_UA },
              timeoutMs: 10_000,
            })
            if (!childRes.ok) continue
            const childXml = (await readResponseBuffer(childRes, MAX_FEED_BYTES)).toString('utf8')
            const childParsed = parseSitemapXml(childXml)
            allUrls.push(...childParsed.urls)
          } catch {
            // Skip unreachable child sitemap
          }
        }
      }

      if (allUrls.length > 0) break
    } catch (err) {
      if (err instanceof SsrfBlockedError) throw err
      // Try next sitemap URL
    }
  }

  const baseFiltered = allUrls
    .filter((u) => isLikelyArticleUrl(u.loc, baseHost))
    .filter((u) => {
      if (!u.lastmod) return true
      const ts = Date.parse(u.lastmod)
      return !Number.isFinite(ts) || ts >= cutoffMs
    })

  const sectionMatches = sectionPrefix
    ? baseFiltered.filter((u) => {
        try {
          return new URL(u.loc).pathname.startsWith(sectionPrefix)
        } catch {
          return false
        }
      })
    : []

  const filtered = (sectionMatches.length > 0 ? sectionMatches : baseFiltered)
    .sort((a, b) => {
      const ta = a.lastmod ? Date.parse(a.lastmod) : 0
      const tb = b.lastmod ? Date.parse(b.lastmod) : 0
      return tb - ta
    })

  const seen = new Set<string>()
  const out: DiscoveredCandidate[] = []
  for (const item of filtered) {
    const safe = sanitizeUrl(item.loc)
    if (!safe) continue
    const norm = normalizeArticleUrl(safe)
    if (seen.has(norm)) continue
    seen.add(norm)
    out.push({
      url: safe,
      publishedAt: item.lastmod,
      discoveredVia: 'sitemap',
    })
    if (out.length >= limit) break
  }

  return out
}

export async function discoverFromFirecrawlMap(
  siteUrl: string,
  limit: number,
): Promise<DiscoveredCandidate[]> {
  await assertPublicUrl(siteUrl)
  const apiKey = process.env.FIRECRAWL_API_KEY
  if (!apiKey) return []

  let baseHost: string
  try {
    baseHost = cleanHost(new URL(siteUrl).hostname)
  } catch {
    return []
  }

  try {
    const res = await safeFetch('https://api.firecrawl.dev/v1/map', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: siteUrl,
        limit: Math.min(50, limit * 3),
        ignoreSitemap: false,
      }),
      timeoutMs: 20_000,
    })
    if (!res.ok) return []

    const data = (await res.json()) as { links?: string[] }
    const links = Array.isArray(data?.links) ? data.links : []
    const seen = new Set<string>()
    const out: DiscoveredCandidate[] = []

    for (const raw of links) {
      const safe = sanitizeUrl(raw)
      if (!safe || !isLikelyArticleUrl(safe, baseHost)) continue
      const norm = normalizeArticleUrl(safe)
      if (seen.has(norm)) continue
      seen.add(norm)
      out.push({
        url: safe,
        discoveredVia: 'firecrawl_map',
      })
      if (out.length >= limit) break
    }
    return out
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    console.warn('[WebCrawl v2] Firecrawl /map fehlgeschlagen:', siteUrl, err instanceof Error ? err.message : err)
    return []
  }
}

async function discoverFromJinaMarkdownLinks(
  siteUrl: string,
  limit: number,
): Promise<DiscoveredCandidate[]> {
  if (/[\s\x00-\x1f\x7f]/.test(siteUrl)) {
    throw new SsrfBlockedError('URL contains disallowed whitespace or control characters')
  }
  const canonicalUrl = new URL(siteUrl).toString()
  await assertPublicUrl(canonicalUrl)

  let baseHost: string
  try {
    baseHost = cleanHost(new URL(canonicalUrl).hostname)
  } catch {
    return []
  }

  const allowCrossDomain = CROSS_DOMAIN_AGGREGATORS.has(baseHost)
  const headers: Record<string, string> = { Accept: 'text/plain' }
  if (process.env.JINA_API_KEY) {
    headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`
  }

  try {
    const res = await safeFetch(`https://r.jina.ai/${canonicalUrl}`, {
      headers,
      timeoutMs: 18_000,
    })
    if (!res.ok) return []
    const text = (await readResponseBuffer(res, MAX_HTML_BYTES)).toString('utf8')
    const linkRe = /\[([^\]]{12,200})\]\((https?:\/\/[^\s)]+)\)/g
    const seen = new Set<string>()
    const out: DiscoveredCandidate[] = []
    let match: RegExpExecArray | null
    while ((match = linkRe.exec(text)) !== null) {
      const title = match[1].replace(/\s+/g, ' ').trim()
      const safe = sanitizeUrl(match[2])
      if (!safe || !isLikelyArticleUrl(safe, baseHost, allowCrossDomain)) continue
      const norm = normalizeArticleUrl(safe)
      if (seen.has(norm)) continue
      seen.add(norm)
      out.push({ url: safe, title, discoveredVia: 'html_links' })
      if (out.length >= limit) break
    }
    return out
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    return []
  }
}

export async function discoverFromHtmlLinks(
  siteUrl: string,
  limit: number,
): Promise<DiscoveredCandidate[]> {
  let baseHost: string
  try {
    baseHost = cleanHost(new URL(siteUrl).hostname)
  } catch {
    return []
  }
  const allowCrossDomain = CROSS_DOMAIN_AGGREGATORS.has(baseHost)

  try {
    const res = await safeFetch(siteUrl, {
      headers: { 'User-Agent': BOT_UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      timeoutMs: 12_000,
    })
    if (res.ok) {
      const html = (await readResponseBuffer(res, MAX_HTML_BYTES)).toString('utf8')
      const links = extractLinksFromHtml(html, siteUrl, allowCrossDomain).slice(0, limit)
      if (links.length >= 3) return links
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    // Fall through to Jina markdown link discovery
  }

  return discoverFromJinaMarkdownLinks(siteUrl, limit)
}

/**
 * Runs the tier-appropriate discovery cascade for a source and deduplicates URLs.
 */
export async function discoverCandidatesForSource(
  source: WebcrawlSource,
  opts: { maxAgeHours?: number; limit?: number } = {},
): Promise<{ candidates: DiscoveredCandidate[]; discoveredVia: DiscoveryMethod | null }> {
  const maxAgeHours = opts.maxAgeHours ?? 72
  const limit = opts.limit ?? Math.max(8, (source.maxItemsPerRun ?? 4) * 3)
  const cutoffMs = Date.now() - maxAgeHours * 3600 * 1000

  const seen = new Set<string>()
  const dedupe = (items: DiscoveredCandidate[]) => {
    const out: DiscoveredCandidate[] = []
    for (const item of items) {
      const norm = normalizeArticleUrl(item.url)
      if (seen.has(norm)) continue
      seen.add(norm)
      out.push(item)
      if (out.length >= limit) break
    }
    return out
  }

  // Stage 2 explicit: prefer Firecrawl /map first if configured
  if (source.tier === 'firecrawl' && process.env.FIRECRAWL_API_KEY) {
    const mapped = dedupe(await discoverFromFirecrawlMap(source.url, limit))
    if (mapped.length > 0) return { candidates: mapped, discoveredVia: 'firecrawl_map' }
  }

  // Stage 1a: RSS / Atom feed
  if (source.feedUrl) {
    try {
      const rss = dedupe(await discoverFromRss(source.feedUrl, cutoffMs, limit))
      if (rss.length > 0) return { candidates: rss, discoveredVia: 'rss' }
    } catch (err) {
      if (err instanceof SsrfBlockedError) throw err
      // Fall through to sitemap / HTML
    }
  }

  // Stage 1b: sitemap.xml
  const sitemap = dedupe(await discoverFromSitemap(source.url, source.sitemapUrl, cutoffMs, limit))
  if (sitemap.length > 0) return { candidates: sitemap, discoveredVia: 'sitemap' }

  // Stage 2 fallback: Firecrawl /map if API key is available
  if (process.env.FIRECRAWL_API_KEY && source.tier !== 'rss_sitemap') {
    const mapped = dedupe(await discoverFromFirecrawlMap(source.url, limit))
    if (mapped.length > 0) return { candidates: mapped, discoveredVia: 'firecrawl_map' }
  }

  // Stage 1c: Direct HTML listing links (+ Jina markdown fallback)
  const html = dedupe(await discoverFromHtmlLinks(source.url, limit))
  if (html.length > 0) return { candidates: html, discoveredVia: 'html_links' }

  return { candidates: [], discoveredVia: null }
}
