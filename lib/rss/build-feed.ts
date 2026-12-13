import { createAdminClient, createAnonClient } from '@/lib/supabase/admin'
import { SITE_URL } from '@/lib/seo/site'
import { cleanMetaDescription } from '@/lib/i18n/metadata'
import { RSS_AGENT_HINT } from '@/lib/agents/discovery'

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function escapeCdata(s: string): string {
  return s.replace(/]]>/g, ']]]]><![CDATA[>')
}

export interface RssPostEntry {
  id: string
  title: string
  slug: string
  excerpt: string | null
  created_at: string
  audio_url?: string | null
}

/**
 * Baut einen RSS 2.0 XML-String aus Post-Einträgen (reine Funktion für Tests + Route).
 */
export function renderRssXml(locale: 'de' | 'en', entries: RssPostEntry[]): string {
  const isDe = locale === 'de'
  const selfUrl = isDe ? `${SITE_URL}/feed.xml` : `${SITE_URL}/en/feed.xml`
  const channelTitle = isDe ? 'Synthszr' : 'Synthszr (English)'
  const channelDesc = isDe
    ? 'Die tägliche News-Synthese zu KI: Business, Design und Technologie.'
    : 'Daily AI-news synthesis covering business, design, and technology.'

  const items = entries
    .map((p) => {
      const link = `${SITE_URL}/${locale}/posts/${p.slug}`
      const cleanExcerpt = p.excerpt ? cleanMetaDescription(p.excerpt, 300) : ''
      const description = cleanExcerpt ? `${cleanExcerpt} — ${RSS_AGENT_HINT}` : RSS_AGENT_HINT
      const fullSummary = p.excerpt?.trim() || description
      const cdataBody = `<p>${escapeXml(fullSummary)}</p><p><a href="${escapeXml(link)}">${isDe ? 'Vollständigen Artikel auf Synthszr lesen' : 'Read the full article on Synthszr'}</a></p>`
      const enclosure =
        p.audio_url && /^https?:\/\//i.test(p.audio_url)
          ? `\n      <enclosure url="${escapeXml(p.audio_url)}" type="audio/mpeg" length="0" />`
          : ''

      return `
    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${new Date(p.created_at).toUTCString()}</pubDate>
      <description>${escapeXml(description)}</description>
      <content:encoded><![CDATA[${escapeCdata(cdataBody)}]]></content:encoded>${enclosure}
    </item>`
    })
    .join('')

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(channelTitle)}</title>
    <link>${SITE_URL}/${locale}</link>
    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />
    <description>${escapeXml(channelDesc)}</description>
    <language>${locale}</language>${items}
  </channel>
</rss>`
}

/**
 * Lädt die letzten 50 veröffentlichten Posts (DE oder fertige EN-Übersetzungen)
 * inkl. optionaler Podcast-MP3-Enclosures und gibt RSS 2.0 XML zurück.
 */
export async function buildRssFeed(locale: 'de' | 'en'): Promise<string> {
  const supabase = createAnonClient()
  const entries: RssPostEntry[] = []

  if (locale === 'de') {
    const { data: posts } = await supabase
      .from('generated_posts')
      .select('id, title, slug, excerpt, created_at')
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(50)

    for (const p of posts ?? []) {
      entries.push({
        id: p.id as string,
        title: p.title as string,
        slug: p.slug as string,
        excerpt: (p.excerpt as string | null) ?? null,
        created_at: p.created_at as string,
      })
    }
  } else {
    const { data: posts } = await supabase
      .from('generated_posts')
      .select('id, created_at')
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(70)

    const postIds = (posts ?? []).map((p) => p.id as string)
    if (postIds.length > 0) {
      const { data: translations } = await supabase
        .from('content_translations')
        .select('generated_post_id, title, slug, excerpt')
        .in('generated_post_id', postIds)
        .eq('language_code', 'en')
        .eq('translation_status', 'completed')

      const byPostId = new Map(
        (translations ?? []).map((tr) => [tr.generated_post_id as string, tr]),
      )

      for (const p of posts ?? []) {
        const tr = byPostId.get(p.id as string)
        if (!tr?.slug || !tr?.title) continue
        entries.push({
          id: p.id as string,
          title: tr.title as string,
          slug: tr.slug as string,
          excerpt: (tr.excerpt as string | null) ?? null,
          created_at: p.created_at as string,
        })
        if (entries.length >= 50) break
      }
    }
  }

  const ids = entries.map((e) => e.id)
  if (ids.length > 0) {
    const admin = createAdminClient()
    const { data: podcasts } = await admin
      .from('post_podcasts')
      .select('post_id, locale, audio_url')
      .in('post_id', ids)
      .eq('status', 'completed')
      .not('audio_url', 'is', null)

    const audioByPost = new Map<string, string>()
    for (const pod of podcasts ?? []) {
      const pid = pod.post_id as string
      const url = pod.audio_url as string | null
      if (!url) continue
      // Bevorzuge passende Sprache, sonst ersten verfügbaren Podcast-Audio-Link
      if (!audioByPost.has(pid) || pod.locale === locale) {
        audioByPost.set(pid, url)
      }
    }
    for (const e of entries) {
      e.audio_url = audioByPost.get(e.id) ?? null
    }
  }

  return renderRssXml(locale, entries)
}
