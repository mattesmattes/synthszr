import { MetadataRoute } from 'next'
import { createAdminClient } from '@/lib/supabase/admin'
import { DEFAULT_LOCALE, SEO_LOCALES } from '@/lib/i18n/config'
import { getRankedProducts } from '@/lib/rankings/leaderboard'
import { getCuratedComparisonPairs } from '@/lib/rankings/comparisons'
import { listMomentumMapArchives } from '@/lib/rankings/momentum-map'
import { fetchAllCompanyMentions } from '@/lib/companies/mention-rows'
import { categorySlugsWithIntro } from '@/lib/rankings/category-intros'
import { AUTHOR } from '@/lib/data/author'
import { getPublishedTermListShared } from '@/lib/glossary/terms'
import { getAllCanonicalStocks, getCanonicalCompanySlug, getCanonicalStockByCompany, getCanonicalStockPath } from '@/lib/stock-synthszr/slug'

// ISR statt voll-dynamisch: der cookie-freie Anon-Client erlaubt Prerender +
// stündliche Regenerierung. Wichtig für Googlebot: schlägt eine Regenerierung
// fehl (DB-Hickup, Deploy), liefert Vercel die letzte gute XML-Version statt
// einer HTML-Fehlerseite — genau das hatte GSC als "Sitemap ist HTML" moniert.
export const revalidate = 3600

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.synthszr.com'

// Only SEO locales (de/en) appear as <url> entries. cs/nds/fr stay reachable
// for users but canonicalize to /de and are excluded here — listing them
// wasted crawl budget and produced "Crawled – currently not indexed" in GSC.
const FULL_CONTENT_LOCALES = SEO_LOCALES

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // post_company_mentions (via fetchAllCompanyMentions) ist RLS-gesperrt → service_role statt anon
  const supabase = createAdminClient()

  // Fetch active languages
  const { data: languages } = await supabase
    .from('languages')
    .select('code')
    .eq('is_active', true)

  const activeLocales = (languages?.map(l => l.code) || [DEFAULT_LOCALE])
    .filter(code => FULL_CONTENT_LOCALES.includes(code as typeof SEO_LOCALES[number]))

  // Fetch all published posts (paginated past PostgREST 1,000-row cap)
  const posts: Array<{ id: string; slug: string; created_at: string; updated_at: string | null }> = []
  for (let from = 0; ; from += 1000) {
    const { data: batch } = await supabase
      .from('generated_posts')
      .select('id, slug, created_at, updated_at')
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .range(from, from + 999)
    if (!batch?.length) break
    posts.push(...batch)
    if (batch.length < 1000) break
  }

  // Fetch completed translations for active SEO locales (paginated past PostgREST
  // 1,000-row cap so older/English posts are never silently dropped)
  const postTranslations = new Map<string, Map<string, string>>()
  for (let from = 0; ; from += 1000) {
    const { data: translations } = await supabase
      .from('content_translations')
      .select('generated_post_id, language_code, slug')
      .eq('translation_status', 'completed')
      .in('language_code', activeLocales)
      .order('generated_post_id', { ascending: true })
      .range(from, from + 999)
    if (!translations?.length) break
    for (const t of translations) {
      if (t.generated_post_id && t.slug) {
        if (!postTranslations.has(t.generated_post_id)) {
          postTranslations.set(t.generated_post_id, new Map())
        }
        postTranslations.get(t.generated_post_id)?.set(t.language_code, t.slug)
      }
    }
    if (translations.length < 1000) break
  }

  // Build sitemap entries
  const sitemap: MetadataRoute.Sitemap = []

  // Static pages - available in all active languages (/stocks and /rankings/poster included)
  const staticPages = ['', '/archive', '/stocks', '/why', '/datenschutz', '/impressum', '/contact', '/agents', '/companies', '/sources', '/glossary', '/rankings/poster']

  // Static pages - each locale gets its own <url> entry with full alternates
  for (const page of staticPages) {
    const alternates: Record<string, string> = {}
    for (const locale of activeLocales) {
      alternates[locale] = `${BASE_URL}/${locale}${page}`
    }
    alternates['x-default'] = `${BASE_URL}/${DEFAULT_LOCALE}${page}`

    for (const locale of activeLocales) {
      sitemap.push({
        url: `${BASE_URL}/${locale}${page}`,
        changeFrequency: page === '' || page === '/stocks' ? 'daily' : 'monthly',
        priority: page === '' ? 1 : (page === '/stocks' ? 0.85 : (locale === DEFAULT_LOCALE ? 0.8 : 0.6)),
        alternates: { languages: alternates },
      })
    }
  }

  // Posts - each available locale gets its own <url> entry with its own
  // (translated) slug.
  for (const post of posts || []) {
    const translationSlugs = postTranslations.get(post.id) || new Map<string, string>()

    // Collect all available locales for this post with their locale-specific slug
    const localeSlugs = new Map<string, string>([[DEFAULT_LOCALE, post.slug]])
    for (const locale of activeLocales) {
      if (locale !== DEFAULT_LOCALE && translationSlugs.has(locale)) {
        localeSlugs.set(locale, translationSlugs.get(locale)!)
      }
    }

    // Build alternates map
    const alternates: Record<string, string> = {
      'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/posts/${post.slug}`,
    }
    for (const [locale, slug] of localeSlugs) {
      alternates[locale] = `${BASE_URL}/${locale}/posts/${slug}`
    }

    // Create a <url> entry for each available locale
    for (const [locale, slug] of localeSlugs) {
      sitemap.push({
        url: `${BASE_URL}/${locale}/posts/${slug}`,
        lastModified: new Date(post.updated_at || post.created_at),
        changeFrequency: 'weekly',
        priority: locale === DEFAULT_LOCALE ? 0.9 : 0.7,
        alternates: { languages: alternates },
      })
    }
  }

  // Rankings-Übersicht: alle Public-Locales (UI ist übersetzt).
  const rankingsAlternates: Record<string, string> = {
    'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/rankings`,
  }
  for (const locale of activeLocales) {
    rankingsAlternates[locale] = `${BASE_URL}/${locale}/rankings`
  }
  for (const locale of activeLocales) {
    sitemap.push({
      url: `${BASE_URL}/${locale}/rankings`,
      changeFrequency: 'daily',
      priority: locale === DEFAULT_LOCALE ? 0.9 : 0.7,
      alternates: { languages: rankingsAlternates },
    })
  }

  // Produkt-Detailseiten: filtere Thin-Rankings (unknown-* und <3 Mentions),
  // genau passend zu isIndexableRankingProduct(). Nur de/en.
  try {
    const rawProducts = await getRankedProducts({ limit: 10_000, minMentions: 3, includeHistory: false })
    const products = rawProducts.filter((p) => !p.slug.startsWith('unknown-') && p.mentionCount >= 3)
    const PRODUCT_LOCALES = ['de', 'en'] as const
    for (const p of products) {
      const alternates: Record<string, string> = {
        'x-default': `${BASE_URL}/de/rankings/${p.slug}`,
        de: `${BASE_URL}/de/rankings/${p.slug}`,
        en: `${BASE_URL}/en/rankings/${p.slug}`,
      }
      for (const loc of PRODUCT_LOCALES) {
        sitemap.push({
          url: `${BASE_URL}/${loc}/rankings/${p.slug}`,
          ...(p.lastSeen ? { lastModified: new Date(p.lastSeen) } : {}),
          changeFrequency: 'daily',
          priority: loc === 'de' ? 0.7 : 0.5,
          alternates: { languages: alternates },
        })
      }
    }
  } catch (e) {
    // Sitemap darf bei DB-Hickup nicht komplett ausfallen — Posts/Static bleiben.
    console.error('sitemap: rankings section failed', e)
  }

  // Kuratierte Produktvergleiche (Top 100 Paare) + Monatsreports-Archiv (de/en)
  try {
    const pairs = await getCuratedComparisonPairs()
    for (const pair of pairs) {
      const alternates: Record<string, string> = {
        'x-default': `${BASE_URL}/de/rankings/vs/${pair.pairSlug}`,
        de: `${BASE_URL}/de/rankings/vs/${pair.pairSlug}`,
        en: `${BASE_URL}/en/rankings/vs/${pair.pairSlug}`,
      }
      for (const loc of ['de', 'en'] as const) {
        sitemap.push({
          url: `${BASE_URL}/${loc}/rankings/vs/${pair.pairSlug}`,
          changeFrequency: 'weekly',
          priority: loc === 'de' ? 0.65 : 0.55,
          alternates: { languages: alternates },
        })
      }
    }
  } catch (e) {
    console.error('sitemap: comparisons section failed', e)
  }

  try {
    const reports = await listMomentumMapArchives()
    const reportIndexAlternates: Record<string, string> = {
      'x-default': `${BASE_URL}/de/rankings/reports`,
      de: `${BASE_URL}/de/rankings/reports`,
      en: `${BASE_URL}/en/rankings/reports`,
    }
    for (const loc of ['de', 'en'] as const) {
      sitemap.push({
        url: `${BASE_URL}/${loc}/rankings/reports`,
        changeFrequency: 'monthly',
        priority: 0.6,
        alternates: { languages: reportIndexAlternates },
      })
    }
    for (const entry of reports) {
      const alternates: Record<string, string> = {
        'x-default': `${BASE_URL}/de/rankings/reports/${entry.month}`,
        de: `${BASE_URL}/de/rankings/reports/${entry.month}`,
        en: `${BASE_URL}/en/rankings/reports/${entry.month}`,
      }
      for (const loc of ['de', 'en'] as const) {
        sitemap.push({
          url: `${BASE_URL}/${loc}/rankings/reports/${entry.month}`,
          ...(entry.generatedAt ? { lastModified: new Date(entry.generatedAt) } : {}),
          changeFrequency: 'monthly',
          priority: 0.65,
          alternates: { languages: alternates },
        })
      }
    }
  } catch (e) {
    console.error('sitemap: reports section failed', e)
  }

  // Company-Detailseiten: nur Premarket / nicht-börsennotierte Unternehmen
  // (börsennotierte Firmen leben kanonisch unter /{locale}/stocks/{slug-ticker}
  // und werden per 301 von /companies/{slug} dorthin umgeleitet).
  try {
    const companyMentions = await fetchAllCompanyMentions(supabase)
    const companySlugs = [...new Set(
      companyMentions
        .map((m) => getCanonicalCompanySlug(m.company_slug))
        .filter((slug) => getCanonicalStockByCompany(slug) === null)
    )]
    for (const slug of companySlugs) {
      const alternates: Record<string, string> = {
        'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/companies/${encodeURIComponent(slug)}`,
      }
      for (const locale of activeLocales) {
        alternates[locale] = `${BASE_URL}/${locale}/companies/${encodeURIComponent(slug)}`
      }
      for (const locale of activeLocales) {
        sitemap.push({
          url: `${BASE_URL}/${locale}/companies/${encodeURIComponent(slug)}`,
          changeFrequency: 'weekly',
          priority: locale === DEFAULT_LOCALE ? 0.6 : 0.4,
          alternates: { languages: alternates },
        })
      }
    }
  } catch (e) {
    console.error('sitemap: companies section failed', e)
  }

  // Kategorie-Landingpages (nur die mit gepflegtem Intro-Text — keine Thin
  // Pages): /{locale}/rankings?category={slug}. Query-Param-URLs, aber
  // self-canonical (siehe rankings/page.tsx) und mit echtem Content.
  for (const slug of categorySlugsWithIntro()) {
    const alternates: Record<string, string> = {
      'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/rankings?category=${slug}`,
    }
    for (const locale of activeLocales) {
      alternates[locale] = `${BASE_URL}/${locale}/rankings?category=${slug}`
    }
    for (const locale of activeLocales) {
      sitemap.push({
        url: `${BASE_URL}/${locale}/rankings?category=${slug}`,
        changeFrequency: 'daily',
        priority: locale === DEFAULT_LOCALE ? 0.6 : 0.4,
        alternates: { languages: alternates },
      })
    }
  }

  // Autorenseite (E-E-A-T).
  const authorAlternates: Record<string, string> = {
    'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/author/${AUTHOR.slug}`,
  }
  for (const locale of activeLocales) {
    authorAlternates[locale] = `${BASE_URL}/${locale}/author/${AUTHOR.slug}`
  }
  for (const locale of activeLocales) {
    sitemap.push({
      url: `${BASE_URL}/${locale}/author/${AUTHOR.slug}`,
      changeFrequency: 'monthly',
      priority: 0.4,
      alternates: { languages: authorAlternates },
    })
  }

  // Lexikon-Detailseiten: nur veröffentlichte Begriffe (getPublishedTermList
  // filtert bereits auf status=published) und nur aktive SEO-Locales — der
  // Slug ist locale-unabhängig, ein Aufruf mit DEFAULT_LOCALE reicht. Wie bei
  // Rankings/Companies: activeLocales statt eines eigenen Locale-Arrays, damit
  // eine in der DB deaktivierte Sprache auch hier nicht auftaucht. PostgREST
  // cappt Ergebnisse bei 1000 Zeilen — der Bestand liegt heute weit darunter;
  // braucht getPublishedTermList (lib/glossary/terms.ts) Range-Pagination,
  // sobald sich das Lexikon dieser Größenordnung nähert.
  try {
    // Ohne summary: die Sitemap braucht nur Slugs.
    const terms = await getPublishedTermListShared(DEFAULT_LOCALE, { includeSummary: false })
    for (const term of terms) {
      const alternates: Record<string, string> = {
        'x-default': `${BASE_URL}/${DEFAULT_LOCALE}/glossary/${term.slug}`,
      }
      for (const locale of activeLocales) {
        alternates[locale] = `${BASE_URL}/${locale}/glossary/${term.slug}`
      }
      for (const locale of activeLocales) {
        sitemap.push({
          url: `${BASE_URL}/${locale}/glossary/${term.slug}`,
          changeFrequency: 'monthly',
          priority: locale === DEFAULT_LOCALE ? 0.6 : 0.4,
          alternates: { languages: alternates },
        })
      }
    }
  } catch (e) {
    console.error('sitemap: glossary section failed', e)
  }

  // Aktienanalyse-Seiten (Synthszr Stocks): nur kanonische /{locale}/stocks/{slug-ticker}
  // für aktive SEO-Locales (de/en), exakt deckungsgleich mit availableLocales in page.tsx.
  const stockUpdatedAt = new Map<string, Date>()
  try {
    const { data: stockDates } = await supabase
      .from('stock_synthszr_cache')
      .select('company, created_at')
      .order('created_at', { ascending: false })
      .limit(1000)
    for (const row of stockDates ?? []) {
      const k = (row.company as string | null)?.toLowerCase()
      if (k && row.created_at && !stockUpdatedAt.has(k)) {
        stockUpdatedAt.set(k, new Date(row.created_at))
      }
    }
  } catch {
    // non-fatal
  }

  const stockLocales = activeLocales.filter((loc) => loc === 'de' || loc === 'en')
  for (const stock of getAllCanonicalStocks()) {
    const stockPath = getCanonicalStockPath(stock)
    const lastModified = stockUpdatedAt.get(stock.company.toLowerCase())
    const alternates: Record<string, string> = {
      'x-default': `${BASE_URL}/${DEFAULT_LOCALE}${stockPath}`,
    }
    for (const locale of stockLocales) {
      alternates[locale] = `${BASE_URL}/${locale}${stockPath}`
    }
    for (const locale of stockLocales) {
      sitemap.push({
        url: `${BASE_URL}/${locale}${stockPath}`,
        ...(lastModified ? { lastModified } : {}),
        changeFrequency: 'weekly',
        priority: locale === DEFAULT_LOCALE ? 0.6 : 0.4,
        alternates: { languages: alternates },
      })
    }
  }

  return sitemap
}
