import Link from 'next/link'
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAllCanonicalStocks, getCanonicalStockPath } from '@/lib/stock-synthszr/slug'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { getTranslations } from '@/lib/i18n/get-translations'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { RATING_BADGE_STYLES, RATING_LABELS } from '@/lib/synthszr/rating-styles'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { StocksBanner } from '@/components/stocks/stocks-banner'
import type { StockRating, StockSynthszrResult } from '@/lib/stock-synthszr/types'
import type { LanguageCode } from '@/lib/types'

export const revalidate = 1800

interface PageProps {
  params: Promise<{ lang: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const count = getAllCanonicalStocks().length

  return generateLocalizedMetadata({
    title: isDe
      ? `Synthszr Stocks — ${count} KI- & Tech-Aktienanalysen mit Vote`
      : `Synthszr Stocks — ${count} AI & Tech Stock Analyses with Vote`,
    description: isDe
      ? `Alle ${count} von Synthszr analysierten börsennotierten KI- und Tech-Unternehmen mit Buy/Hold/Sell-Vote, Ticker, ADR und ISIN.`
      : `All ${count} public AI and tech stocks tracked by Synthszr with Buy/Hold/Sell ratings, tickers, ADRs, and ISIN identifiers.`,
    path: '/stocks',
    locale,
    availableLocales: ['de', 'en'],
  })
}

function displayStockName(companyKey: string): string {
  return companyKey
    .split(/[\s-]+/)
    .map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

export default async function StocksIndexPage({ params }: PageProps) {
  const { lang } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const translations = await getTranslations(locale)
  const stocks = getAllCanonicalStocks()

  const latestByCompany = new Map<
    string,
    { rating: StockRating | null; rationale: string | null; createdAt: string | null }
  >()

  try {
    const supabase = createAdminClient()
    const { data: rows } = await supabase
      .from('stock_synthszr_cache')
      .select('company, created_at, data, data_de')
      .in('currency', ['EUR', 'USD', 'GBP', 'CHF'])
      .order('created_at', { ascending: false })
      .limit(1000)

    for (const row of rows ?? []) {
      const key = (row.company as string | null)?.toLowerCase()
      if (!key || latestByCompany.has(key)) continue
      const parsedEn = row.data as StockSynthszrResult | null
      const parsedDe = row.data_de as StockSynthszrResult | null
      const parsed = isDe && parsedDe?.final_recommendation ? parsedDe : parsedEn
      latestByCompany.set(key, {
        rating: parsed?.final_recommendation?.rating ?? null,
        rationale: parsed?.final_recommendation?.rationale ?? null,
        createdAt: (row.created_at as string | null) ?? null,
      })
    }
  } catch (err) {
    console.error('[stocks] Cache lookup failed:', err instanceof Error ? err.message : err)
  }

  const enriched = stocks
    .map((stock) => {
      const identifiers = getStockIdentifiers(stock.symbol, stock.exchange)
      const cached = latestByCompany.get(stock.company.toLowerCase())
      return {
        stock,
        name: displayStockName(stock.company),
        identifiers,
        rating: cached?.rating ?? null,
        rationale: cached?.rationale ?? null,
        createdAt: cached?.createdAt ?? null,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name, locale))

  const buyCount = enriched.filter((s) => s.rating === 'BUY').length
  const holdCount = enriched.filter((s) => s.rating === 'HOLD').length
  const sellCount = enriched.filter((s) => s.rating === 'SELL').length

  const seoLocale = locale === 'en' ? 'en' : 'de'
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: isDe ? 'Synthszr Stocks — KI- & Tech-Aktienanalysen' : 'Synthszr Stocks — AI & Tech Stock Analyses',
      url: `${SITE_URL}/${seoLocale}/stocks`,
      inLanguage: seoLocale,
      publisher: { '@id': `${SITE_URL}/#organization`, '@type': 'Organization', name: 'Synthszr', url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Synthszr Stocks',
      numberOfItems: enriched.length,
      itemListElement: enriched.slice(0, 50).map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: `${item.name} (${item.identifiers.primaryTicker})`,
        url: `${SITE_URL}/${seoLocale}${getCanonicalStockPath(item.stock)}`,
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${locale}` },
        { '@type': 'ListItem', position: 2, name: 'Stocks' },
      ],
    },
  ]

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto max-w-3xl px-4 py-10">
        {jsonLd.map((block, i) => (
          <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(block) }} />
        ))}
        <Suspense fallback={null}>
          <BloomLanguageSwitcher currentLocale={locale} />
        </Suspense>

        <StocksBanner />

        <header className="mb-8 border-b border-border pb-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {isDe ? 'Synthszr Stocks — Aktienanalysen' : 'Synthszr Stocks — Stock Analyses'}
            </h1>
            <Link
              href={`/${locale}/companies`}
              className="font-mono text-xs underline underline-offset-4 text-muted-foreground hover:text-foreground"
            >
              {isDe ? 'Alle Unternehmen & Pre-IPO →' : 'All Companies & Pre-IPO →'}
            </Link>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {isDe
              ? `${enriched.length} börsennotierte KI- und Technologie-Unternehmen mit aktuellem Synthszr Vote (${buyCount} Buy, ${holdCount} Hold, ${sellCount} Sell).`
              : `${enriched.length} public AI and technology companies with current Synthszr Votes (${buyCount} Buy, ${holdCount} Hold, ${sellCount} Sell).`}
          </p>
        </header>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border font-mono text-xs uppercase text-muted-foreground">
                <th className="py-2 pr-4">{isDe ? 'Unternehmen' : 'Company'}</th>
                <th className="py-2 pr-4">Ticker / ISIN</th>
                <th className="py-2 pr-4">Vote</th>
                <th className="py-2 text-right">{isDe ? 'Stand' : 'Updated'}</th>
              </tr>
            </thead>
            <tbody>
              {enriched.map(({ stock, name, identifiers, rating, createdAt }) => {
                const href = `/${locale}${getCanonicalStockPath(stock)}`
                return (
                  <tr key={stock.canonicalSlug} className="border-b border-border/60 hover:bg-muted/30 transition-colors">
                    <td className="py-2.5 pr-4 font-medium">
                      <Link href={href} className="hover:underline">
                        {name}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-muted-foreground">
                      <span>{identifiers.titleTickerLabel}</span>
                      {identifiers.isin && <span className="block text-[10px] opacity-75">{identifiers.isin}</span>}
                    </td>
                    <td className="py-2.5 pr-4">
                      {rating ? (
                        <span className={`inline-block rounded px-2 py-0.5 text-xs font-bold ${RATING_BADGE_STYLES[rating]}`}>
                          {RATING_LABELS[rating]}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-mono text-xs text-muted-foreground">
                      {createdAt ? new Date(createdAt).toLocaleDateString(isDe ? 'de-DE' : 'en-US') : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-8 text-xs text-muted-foreground/80">
          {translations['companies.back_home']
            ? <Link href={`/${locale}`} className="underline hover:text-foreground">← {translations['companies.back_home']}</Link>
            : <Link href={`/${locale}`} className="underline hover:text-foreground">← Synthszr</Link>}
        </p>
      </main>
      <SiteFooter locale={locale} />
    </div>
  )
}
