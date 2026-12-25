/**
 * WebCrawl v2 Full-Text Extraction Cascade:
 * - auto / rss_sitemap: Readability → Jina Reader (`r.jina.ai`) → markdown.new → Firecrawl (if key)
 * - firecrawl: Firecrawl `/v1/scrape` (if key) → Readability → Jina Reader → markdown.new
 */

import { extractArticleContent, extractViaMarkdownNew } from '@/lib/scraper/article-extractor'
import { capText, looksBlocked, stripMarkdownPreamble } from '@/lib/techmeme/text-quality'
import { assertPublicUrl, safeFetch, SsrfBlockedError } from '@/lib/security/ssrf'
import { readResponseBuffer } from '@/lib/security/bounded-body'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import type { DiscoveredCandidate, ExtractedPage, WebcrawlTier } from '@/lib/webcrawl/types'

const MIN_USABLE_CHARS = 350
const MAX_EXTRACT_BYTES = 2 * 1024 * 1024

/** Parses Jina Reader plain-text/markdown output (`Title:` + `Markdown Content:`). */
export function parseJinaResponse(raw: string): { title: string | null; content: string } {
  const titleMatch = raw.match(/^Title:\s*(.+)$/m)
  const title = titleMatch ? titleMatch[1].trim() : null

  const markerIdx = raw.indexOf('Markdown Content:')
  const body = markerIdx !== -1 ? raw.slice(markerIdx + 'Markdown Content:'.length) : raw
  const cleaned = stripMarkdownPreamble(body).trim()
  return { title, content: cleaned }
}

/** Extracts article markdown via Jina Reader (`https://r.jina.ai/<url>`). */
export async function extractViaJina(url: string): Promise<ExtractedPage | null> {
  if (/[\s\x00-\x1f\x7f]/.test(url)) {
    throw new SsrfBlockedError('URL contains disallowed whitespace or control characters')
  }
  const canonicalUrl = new URL(url).toString()
  await assertPublicUrl(canonicalUrl)

  const headers: Record<string, string> = { Accept: 'text/plain' }
  if (process.env.JINA_API_KEY) {
    headers.Authorization = `Bearer ${process.env.JINA_API_KEY}`
  }

  try {
    const res = await safeFetch(`https://r.jina.ai/${canonicalUrl}`, {
      headers,
      timeoutMs: 20_000,
    })
    if (!res.ok) return null

    const raw = (await readResponseBuffer(res, MAX_EXTRACT_BYTES)).toString('utf8')
    const { title, content } = parseJinaResponse(raw)
    if (content.length < MIN_USABLE_CHARS || looksBlocked(title, content)) {
      return null
    }

    return {
      url: canonicalUrl,
      title: title || canonicalUrl,
      content: capText(content),
      extractedVia: 'jina',
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    return null
  }
}

/** Extracts clean main-content markdown via Firecrawl `/v1/scrape` (requires `FIRECRAWL_API_KEY`). */
export async function extractViaFirecrawl(url: string): Promise<ExtractedPage | null> {
  await assertPublicUrl(url)

  const apiKey = process.env.FIRECRAWL_API_KEY
  if (!apiKey) return null

  try {
    const res = await safeFetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url,
        formats: ['markdown'],
        onlyMainContent: true,
      }),
      timeoutMs: 30_000,
    })
    if (!res.ok) return null

    const payload = (await res.json()) as {
      success?: boolean
      data?: {
        markdown?: string
        metadata?: { title?: string; sourceURL?: string; publishedTime?: string }
      }
    }

    const markdown = payload?.data?.markdown?.trim() ?? ''
    const title = payload?.data?.metadata?.title?.trim() ?? null
    if (markdown.length < MIN_USABLE_CHARS || looksBlocked(title, markdown)) {
      return null
    }

    return {
      url: sanitizeUrl(payload?.data?.metadata?.sourceURL) || url,
      title: title || url,
      content: capText(markdown),
      publishedAt: payload?.data?.metadata?.publishedTime ?? null,
      extractedVia: 'firecrawl',
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    return null
  }
}

async function tryReadability(url: string, fallbackTitle?: string | null): Promise<ExtractedPage | null> {
  try {
    const extracted = await extractArticleContent(url)
    const text = extracted?.textContent?.trim() ?? ''
    const title = extracted?.title?.trim() || fallbackTitle || null
    if (text.length < MIN_USABLE_CHARS || looksBlocked(title, text)) return null
    return {
      url: extracted?.finalUrl || url,
      title: title || url,
      content: capText(text),
      publishedAt: extracted?.publishedDate ? extracted.publishedDate.toISOString() : null,
      extractedVia: 'readability',
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    return null
  }
}

async function tryMarkdownNew(url: string, fallbackTitle?: string | null): Promise<ExtractedPage | null> {
  try {
    const md = await extractViaMarkdownNew(url)
    if (!md) return null
    const content = stripMarkdownPreamble(md.content).trim()
    const title = md.title?.trim() || fallbackTitle || null
    if (content.length < MIN_USABLE_CHARS || looksBlocked(title, content)) return null
    return {
      url,
      title: title || url,
      content: capText(content),
      extractedVia: 'markdown_new',
    }
  } catch (err) {
    if (err instanceof SsrfBlockedError) throw err
    return null
  }
}

/**
 * Extracts a candidate page using the tier-appropriate fallback cascade.
 */
export async function extractWebcrawlPage(
  candidate: DiscoveredCandidate,
  preferredTier: WebcrawlTier = 'auto',
): Promise<ExtractedPage | null> {
  const url = candidate.url
  await assertPublicUrl(url)
  const fallbackTitle = candidate.title ?? null

  const order: Array<() => Promise<ExtractedPage | null>> =
    preferredTier === 'firecrawl' && process.env.FIRECRAWL_API_KEY
      ? [
          () => extractViaFirecrawl(url),
          () => tryReadability(url, fallbackTitle),
          () => extractViaJina(url),
          () => tryMarkdownNew(url, fallbackTitle),
        ]
      : [
          () => tryReadability(url, fallbackTitle),
          () => extractViaJina(url),
          () => tryMarkdownNew(url, fallbackTitle),
          ...(process.env.FIRECRAWL_API_KEY ? [() => extractViaFirecrawl(url)] : []),
        ]

  for (const attempt of order) {
    const page = await attempt()
    if (page) {
      return {
        ...page,
        title: page.title === page.url && fallbackTitle ? fallbackTitle : page.title,
        publishedAt: page.publishedAt ?? candidate.publishedAt ?? null,
      }
    }
  }

  // Last resort: substantial RSS snippet
  if (candidate.snippet && candidate.snippet.length >= MIN_USABLE_CHARS && !looksBlocked(fallbackTitle, candidate.snippet)) {
    return {
      url,
      title: fallbackTitle || url,
      content: capText(candidate.snippet),
      publishedAt: candidate.publishedAt ?? null,
      extractedVia: 'feed',
    }
  }

  return null
}
