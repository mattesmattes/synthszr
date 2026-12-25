import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { momentumScore, momentumHistory } from '@/lib/rankings/score'
import { getRankedProductsShared } from '@/lib/rankings/leaderboard'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'

export interface ProductMentionView {
  /** product_mentions.id — Schlüssel für den Volltext (getMentionSourceText). */
  id: string
  excerpt: string | null
  mentionDate: string | null
  sentiment: number | null
  sourceTitle: string | null
  sourceMedium: string | null
  sourceUrl: string | null
}

export interface ProductDetail {
  id: string
  canonicalName: string
  vendor: string
  slug: string
  family: string
  version: string | null
  qualifier: string | null
  firstSeen: string | null
  lastSeen: string | null
  momentum: number
  mentionCount: number
  rank: number | null
  score: number | null
  category: { slug: string; name: string } | null
  sentiment: { label: string; score: number | null } | null
  description: string | null
  releasedAt: string | null
  features: Array<{ dimension: string; value: string }>
  history: Array<{ t: number; value: number }>
  mentions: ProductMentionView[]
}

const SENTIMENT_DIM = '__sentiment'
const PUBLIC_MENTION_SOURCE_TYPES = new Set(['article', 'webcrawl'])

/** Supabase typisiert den daily_repo-Join je nach FK-Erkennung als Objekt ODER
 *  Array — beide Formen auf den title herunterbrechen. */
function joinedField(dr: unknown, field: 'title' | 'content' | 'source_email' | 'source_url' | 'source_type'): string | null {
  if (!dr) return null
  const obj = Array.isArray(dr) ? dr[0] : dr
  return (obj as Record<string, string | null> | undefined)?.[field] ?? null
}

/** HTML → lesbarer Plain-Text: Block-Tags zu Umbrüchen, restliche Tags entfernt,
 *  Entities dekodiert. Sicher (kein dangerouslySetInnerHTML). */
function htmlToText(html: string | null): string | null {
  if (!html) return null
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr|figure|figcaption)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&#x27;/gi, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return text || null
}

/** "DEV Community <yo@dev.to>" → "DEV Community"; Fallback: Domain bzw. ganze Adresse. */
function parseMedium(email: string | null): string | null {
  if (!email) return null
  const strip = (s: string) => s.trim().replace(/^["']+|["']+$/g, '').trim()
  const m = email.match(/^\s*([^<]+?)\s*</)
  if (m) return strip(m[1])
  const dom = email.match(/@([^>\s]+)/)
  return dom ? dom[1] : strip(email)
}

/** Macht Newsletter-Titel anzeigbar: Markdown-Links → Text, getrimmt. */
function cleanTitle(t: string | null): string | null {
  if (!t) return null
  const cleaned = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()
  return cleaned || null
}

/**
 * Sprachgruppe für den Datencache: Der Loader unterscheidet nur Deutsch von
 * allen anderen Sprachen (die zeigen den EN-Fallback). So teilen sich en, cs,
 * fr und nds einen Cache-Eintrag statt vier.
 */
export function detailCacheLocale(locale: string): 'de' | 'en' {
  return locale === 'de' ? 'de' : 'en'
}

/** Lädt eine sichtbare Produkt-Detailansicht (Header + Belege + Rang/Score).
 *
 *  cache(): generateMetadata und die Page rufen beide getProductDetail — ohne
 *  Memoisierung liefen alle Queries pro Render doppelt (vgl. getGlossaryTerm in
 *  lib/glossary/detail.ts, dort auch, warum das nicht unit-testbar ist).
 *
 *  Dahinter der Next-Datencache (Egress-Befund 2026-10-03): Ein Headless-
 *  Crawler rief ~6.700 Detailseiten am Tag auf, je 43–320 KB aus Supabase —
 *  jedes Produkt im Schnitt 4,7-mal über bis zu fünf Sprachen, verteilt über
 *  ~18 h. Ein Cache pro URL greift da nicht; dieser gilt pro Produkt und
 *  Sprachgruppe für 24 h und wird vom täglichen precompute-metrics-Cron über
 *  das Tag 'rankings' invalidiert. Bewusst nicht Redis: Das Upstash-Kontingent
 *  war am 28.08. schon einmal durch einen Crawler erschöpft (shared-cache.ts). */
export const getProductDetail = cache((slug: string, locale = 'de'): Promise<ProductDetail | null> =>
  getProductDetailCached(slug, detailCacheLocale(locale)))

const getProductDetailCached = unstable_cache(
  (slug: string, locale: 'de' | 'en') => loadProductDetail(slug, locale),
  ['rankings-product-detail-v1'],
  { revalidate: 86400, tags: ['rankings'] },
)

async function loadProductDetail(slug: string, locale: string): Promise<ProductDetail | null> {
  const supabase = createAdminClient()

  const { data: product, error: pErr } = await supabase
    .from('products')
    .select('id, canonical_name, vendor_namespace, slug, family, version, qualifier, first_seen, last_seen')
    .eq('slug', slug)
    .eq('visibility_status', 'visible')
    .maybeSingle()
  if (pErr) throw new Error(`product detail: ${pErr.message}`)
  if (!product) return null

  // primäre Kategorie (für Breadcrumb)
  const { data: catRow } = await supabase
    .from('product_category_membership')
    .select('category, product_categories:category(name)')
    .eq('product_id', product.id)
    .eq('is_primary', true)
    .maybeSingle()
  const catName = catRow
    ? (Array.isArray(catRow.product_categories) ? catRow.product_categories[0] : catRow.product_categories)?.name as string | undefined
    : undefined
  const category = catRow ? { slug: catRow.category as string, name: catName ?? (catRow.category as string) } : null

  const { data: mentions, error: mErr } = await supabase
    .from('product_mentions')
    // OHNE daily_repo.content: der Newsletter-Volltext war im Schnitt 41 von
    // 65 KB je Render (Egress-Befund 2026-09-19), gebraucht nur im Quellen-
    // Dialog — der lädt ihn jetzt auf Klick (getMentionSourceText).
    .select('id, excerpt, mention_date, sentiment, daily_repo:daily_repo_id!inner(title, source_email, source_url, source_type)')
    .eq('product_id', product.id)
    .in('daily_repo.source_type', Array.from(PUBLIC_MENTION_SOURCE_TYPES))
    .order('mention_date', { ascending: false })
    .limit(60)
  if (mErr) throw new Error(`product detail mentions: ${mErr.message}`)

  const rows = (mentions ?? []).filter((m) =>
    PUBLIC_MENTION_SOURCE_TYPES.has(joinedField(m.daily_repo, 'source_type') ?? ''),
  )

  // ALLE Mention-Daten für Momentum + 90-Tage-Verlauf laden — die Belege oben sind
  // auf 60 limitiert; den Verlauf daraus zu bauen verzerrt ihn (nur die jüngsten 60
  // Datenpunkte), weshalb Produktseite und Vergleichs-Chart unterschiedliche Kurven
  // zeigten. Der Verlauf muss auf der vollen Mention-Historie basieren.
  const dates: string[] = []
  for (let off = 0; ; off += 1000) {
    const { data } = await supabase.from('product_mentions').select('mention_date').eq('product_id', product.id).range(off, off + 999)
    if (!data?.length) break
    dates.push(...data.map((m) => m.mention_date as string).filter(Boolean))
    if (data.length < 1000) break
  }

  // Rang/Score relativ zur KATEGORIE (Position innerhalb der Kategorie, nicht über alle).
  // includeHistory:false — hier wird nur rank/score von entry gebraucht; der
  // Verlaufs-Chart der Seite kommt aus `dates` (oben), nicht aus ranked[].history.
  const ranked = await getRankedProductsShared({ limit: 10_000, minMentions: 2, category: category?.slug, includeHistory: false })
  const entry = ranked.find((r) => r.slug === slug)

  // Sentiment + Features (enrich, 1b-iii)
  const { data: feats } = await supabase
    .from('product_features_current')
    .select('category, dimension_key, dimension_key_en, value_text, value_text_en, value_numeric')
    .eq('product_id', product.id)
  // Meta-/Marker-Werte (Beschreibung, Sentiment, Release) aus der Primär-Kategorie
  // bevorzugen — nach einem Produkt-Merge liegen sie mehrfach vor (je gemergtem
  // Fragment-Kategorie), sonst wählt .find() nichtdeterministisch eine Variante.
  const primaryCat = category?.slug
  const pickMeta = (dim: string): string | undefined => {
    const list = (feats ?? []).filter((f) => f.dimension_key === dim)
    const inPrimary = list.find((f) => f.category === primaryCat)
    return ((inPrimary ?? list[0])?.value_text as string | undefined)
  }
  const sentimentRow = (feats ?? []).find((f) => f.dimension_key === SENTIMENT_DIM && f.category === primaryCat)
    ?? (feats ?? []).find((f) => f.dimension_key === SENTIMENT_DIM)
  const sentiment = sentimentRow
    ? { label: (sentimentRow.value_text as string) ?? 'neutral', score: sentimentRow.value_numeric as number | null }
    : null
  // Deutsch nur für 'de', alle anderen Sprachen → englische Beschreibung (Fallback: dt.)
  const descDe = pickMeta('__description')
  const descEn = pickMeta('__description_en')
  const description = locale === 'de' ? descDe : (descEn ?? descDe)
  const releasedAt = pickMeta('__released')
  // Nicht-DE Locales → englische Dimension + Wert (Fallback: deutsch), analog description.
  const en = locale !== 'de'
  // Nur Features der PRIMÄR-Kategorie zeigen und ALLE internen __-Marker ausblenden.
  // Nach einem Merge trägt ein Produkt noch Feature-Zeilen aus den (Fragment-)Kategorien,
  // in denen es nicht mehr Mitglied ist — die erzeugten die Duplikate (Lizenz/Plattform/
  // Preis/Release mehrfach). Der __-Präfix-Filter blendet ALLE internen Dimensionen aus,
  // sodass auch neue Marker (__attribution_qa_at, __validity_qa_at …) nie durchrutschen.
  const features = (feats ?? [])
    .filter((f) => {
      const dk = f.dimension_key as string
      return dk && !dk.startsWith('__') && (!primaryCat || f.category === primaryCat)
    })
    .map((f) => ({
      dimension: (en ? (f.dimension_key_en as string) : null) ?? (f.dimension_key as string),
      value: (en ? (f.value_text_en as string) : null) ?? (f.value_text as string),
    }))

  return {
    id: product.id,
    canonicalName: product.canonical_name,
    vendor: product.vendor_namespace,
    slug: product.slug,
    family: product.family,
    version: product.version,
    qualifier: product.qualifier,
    firstSeen: product.first_seen,
    lastSeen: product.last_seen,
    momentum: momentumScore(dates, new Date()),
    mentionCount: dates.length,
    rank: entry?.rank ?? null,
    score: entry?.score ?? null,
    category,
    sentiment,
    description: description ?? null,
    releasedAt: releasedAt ?? null,
    features,
    history: momentumHistory(dates, new Date(), 90, 90),
    mentions: rows.map((m) => ({
      id: m.id as string,
      excerpt: m.excerpt as string | null,
      mentionDate: m.mention_date as string | null,
      sentiment: m.sentiment as number | null,
      sourceTitle: cleanTitle(joinedField(m.daily_repo, 'title')),
      sourceMedium: parseMedium(joinedField(m.daily_repo, 'source_email')),
      sourceUrl: sanitizeUrl(joinedField(m.daily_repo, 'source_url')),
    })),
  }
}

/**
 * Volltext der Quelle hinter einer Erwähnung (Quellen-Dialog der Produktseite),
 * einzeln auf Klick statt für alle 60 Erwähnungen im Seiten-Render.
 *
 * Nur für Erwähnungen SICHTBARER Produkte — die Route dahinter ist öffentlich
 * und soll nicht mehr herausgeben als die Produktseite selbst. undefined = gibt
 * es nicht (404), null = Quelle ohne Text.
 */
export async function getMentionSourceText(mentionId: string): Promise<string | null | undefined> {
  const { data, error } = await createAdminClient()
    .from('product_mentions')
    .select('daily_repo:daily_repo_id!inner(content, source_type), products!inner(visibility_status)')
    .eq('id', mentionId)
    .eq('products.visibility_status', 'visible')
    .in('daily_repo.source_type', Array.from(PUBLIC_MENTION_SOURCE_TYPES))
    .maybeSingle()
  if (error) throw new Error(`mention source: ${error.message}`)
  if (!data) return undefined
  const sourceType = joinedField(data.daily_repo, 'source_type')
  if (!sourceType || !PUBLIC_MENTION_SOURCE_TYPES.has(sourceType)) {
    return null
  }
  return htmlToText(joinedField(data.daily_repo, 'content'))?.slice(0, 6000) ?? null
}
