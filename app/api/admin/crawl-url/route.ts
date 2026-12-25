/**
 * Crawl URL API
 * POST: Crawl a URL and save the extracted article to daily_repo
 */

import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { extractWebcrawlPage } from '@/lib/webcrawl/extractor'
import { assertPublicUrl, SsrfBlockedError } from '@/lib/security/ssrf'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'

export async function POST(request: NextRequest) {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { url, newsletter_date } = body as { url?: string; newsletter_date?: string }

    if (!url || !newsletter_date) {
      return NextResponse.json(
        { error: 'url und newsletter_date sind erforderlich' },
        { status: 400 }
      )
    }

    // Validate URL format & block private/non-public targets before DB lookup or crawl
    const cleanUrl = sanitizeUrl(url)
    if (!cleanUrl) {
      return NextResponse.json(
        { error: 'URL muss mit http:// oder https:// beginnen' },
        { status: 400 }
      )
    }
    try {
      await assertPublicUrl(cleanUrl)
    } catch {
      return NextResponse.json(
        { error: 'Blockierte URL (nur öffentliche http(s)-Ziele erlaubt)' },
        { status: 400 }
      )
    }

    const supabase = createAdminClient()

    // Check for duplicates (same URL + same date)
    const { data: existing } = await supabase
      .from('daily_repo')
      .select('id')
      .eq('source_url', cleanUrl)
      .eq('newsletter_date', newsletter_date)
      .limit(1)
      .single()

    if (existing) {
      return NextResponse.json(
        { error: 'Dieser Artikel ist für dieses Datum bereits vorhanden' },
        { status: 409 }
      )
    }

    // Crawl the URL via WebCrawl v2 cascade (Readability → Jina → markdown.new → Firecrawl)
    console.log(`[CrawlURL] Crawling: ${cleanUrl}`)
    const page = await extractWebcrawlPage({ url: cleanUrl, discoveredVia: 'html_links' }, 'auto')

    if (!page) {
      return NextResponse.json(
        { error: 'URL konnte nicht gecrawlt werden — kein Artikelinhalt gefunden' },
        { status: 422 }
      )
    }

    if (!page.content || page.content.trim().length < 50) {
      return NextResponse.json(
        { error: 'Extrahierter Inhalt ist zu kurz oder leer' },
        { status: 422 }
      )
    }

    // Save to daily_repo
    const { data: inserted, error: insertError } = await supabase
      .from('daily_repo')
      .insert({
        source_type: 'article',
        source_url: sanitizeUrl(page.url) || cleanUrl,
        title: page.title || cleanUrl,
        content: page.content,
        raw_html: null,
        newsletter_date,
        source_email: null,
        newsletter_source_id: null,
        source_language: 'de',
      })
      .select()
      .single()

    if (insertError) {
      console.error('[CrawlURL] Insert error:', insertError)
      return NextResponse.json(
        { error: 'Artikel konnte nicht gespeichert werden' },
        { status: 500 }
      )
    }

    console.log(`[CrawlURL] Saved (${page.extractedVia}): "${page.title}" (${page.content.length} chars)`)

    return NextResponse.json({ item: inserted, extractedVia: page.extractedVia })
  } catch (error) {
    if (error instanceof SsrfBlockedError) {
      return NextResponse.json(
        { error: 'Blockierte URL (nur öffentliche http(s)-Ziele erlaubt)' },
        { status: 400 }
      )
    }
    console.error('[CrawlURL] Error:', error)
    return NextResponse.json(
      { error: 'URL konnte nicht verarbeitet werden' },
      { status: 500 }
    )
  }
}
