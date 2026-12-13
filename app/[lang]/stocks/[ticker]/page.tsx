import Link from 'next/link'
import { Suspense } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getCanonicalStockPath, resolveStockParam } from '@/lib/stock-synthszr/slug'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import {
  buildStockMetaDescription,
  buildStockPageJsonLd,
  buildStockSeoTitle,
} from '@/lib/stock-synthszr/seo'
import { getVendorStockSynthszr } from '@/lib/rankings/vendor-stock-synthesis'
import { getTranslations } from '@/lib/i18n/get-translations'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { StocksBanner } from '@/components/stocks/stocks-banner'
import { StockSynthesisBlock } from '@/components/rankings/stock-synthesis-block'
import { VendorProducts } from '@/components/rankings/vendor-products'
import { CompanyPostList } from '@/components/companies/company-post-list'
import { getRecentPostsForCompany } from '@/lib/companies/recent-posts'
import { createAdminClient } from '@/lib/supabase/admin'
import type { LanguageCode } from '@/lib/types'

// ISR wie die Lexikon- und Ranking-Seiten: die Analyse wird vom Cron bzw.
// on-view erneuert, nicht bei jedem Aufruf.
export const revalidate = 900

// Leeres generateStaticParams aktiviert on-demand ISR — ohne diese Funktion
// behandelt Vercel Dynamic-Segment-Routen als voll dynamisch und ignoriert
// revalidate (in Prod verifiziert, vgl. app/[lang]/rankings/[slug]/page.tsx).
export async function generateStaticParams() {
  return []
}

interface PageProps {
  params: Promise<{ lang: string; ticker: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, ticker } = await params
  const locale = lang as LanguageCode
  const resolved = resolveStockParam(ticker)
  if (!resolved) return { title: 'Not found' }

  const stock = await getVendorStockSynthszr(resolved.company, locale)
  const name = stock?.company ?? resolved.company
  const identifiers = getStockIdentifiers(resolved.symbol, resolved.exchange)

  return generateLocalizedMetadata({
    title: buildStockSeoTitle({ name, identifiers, locale }),
    description: buildStockMetaDescription({
      name,
      identifiers,
      data: stock?.data ?? null,
      createdAt: stock?.createdAt ?? null,
      locale,
    }),
    path: getCanonicalStockPath(resolved),
    locale,
    availableLocales: ['de', 'en'],
  })
}

export default async function StockPage({ params }: PageProps) {
  const { lang, ticker } = await params
  const locale = lang as LanguageCode
  const resolved = resolveStockParam(ticker)
  // Unbekannter Ticker → 404. Die Route ist bewusst auf COMPANY_TICKERS
  // beschränkt: für alles andere existiert keine Analyse, und eine leere Seite
  // wäre schlechter als ein ehrlicher 404.
  if (!resolved) notFound()

  // Fallback-Redirect (primär übernimmt middleware.ts den echten HTTP 301).
  if (!resolved.isCanonical) {
    permanentRedirect(`/${lang}${getCanonicalStockPath(resolved)}`)
  }

  const stock = await getVendorStockSynthszr(resolved.company, locale)
  if (!stock) notFound()

  const translations = await getTranslations(locale)
  const t = (key: string) => translations[key] ?? key
  const identifiers = getStockIdentifiers(resolved.symbol, resolved.exchange)
  const seoLocale: LanguageCode = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}${getCanonicalStockPath(resolved)}`

  // Die letzten Artikel, in denen die Firma vorkam (in aktueller Locale mit übersetzten Slugs).
  const recentPosts = await getRecentPostsForCompany(createAdminClient(), stock.companyKey, 10, locale)

  const jsonLdBlocks = buildStockPageJsonLd({
    name: stock.company,
    identifiers,
    canonicalUrl,
    locale: seoLocale,
    data: stock.data,
    createdAt: stock.createdAt,
  })

  return (
    <>
      <main className="mx-auto max-w-3xl px-4 py-10">
        {jsonLdBlocks.map((block, i) => (
          <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(block) }} />
        ))}
        <Suspense fallback={null}>
          <BloomLanguageSwitcher currentLocale={locale} />
        </Suspense>

        <StocksBanner />

        <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <Link href={`/${locale}`} className="hover:text-foreground">Synthszr</Link>
          <span>/</span>
          <Link href={`/${locale}/stocks`} className="hover:text-foreground">Stocks</Link>
          <span>/</span>
          <span className="text-foreground">{stock.company}</span>
        </nav>

        <h1 className="mb-2 text-2xl font-bold tracking-tight sm:text-3xl">
          {locale === 'de' ? 'Unternehmens-Analyse' : 'Company analysis'}: {stock.company}
        </h1>

        <p className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            Ticker:{' '}
            <span className="font-mono font-medium text-foreground/85">
              {identifiers.primaryTicker}
            </span>
            {identifiers.rawSymbol !== identifiers.primaryTicker && (
              <> ({identifiers.rawSymbol})</>
            )}
          </span>
          {identifiers.adr && (
            <span>
              US-ADR:{' '}
              <span className="font-mono font-medium text-foreground/85">
                {identifiers.adr}
              </span>
            </span>
          )}
          {identifiers.altTickers.length > 0 && (
            <span>
              {locale === 'de' ? 'Weitere Ticker' : 'Other listings'}:{' '}
              <span className="font-mono font-medium text-foreground/85">
                {identifiers.altTickers.join(', ')}
              </span>
            </span>
          )}
          {identifiers.isin && (
            <span>
              ISIN:{' '}
              <span className="font-mono font-medium text-foreground/85">
                {identifiers.isin}
              </span>
            </span>
          )}
        </p>

        {/* Derselbe Block wie auf den Ranking-Produktseiten — Vote, Zusammenfassung,
            Handlungsideen, Gegenargumente, Quellen. Er lädt Kurs und (falls
            abgelaufen) eine frische Analyse selbst nach; als Client-Komponente
            braucht er hier keine weitere Verdrahtung. */}
        <StockSynthesisBlock
          company={stock.company}
          companyKey={stock.companyKey}
          initial={stock.data}
          createdAt={stock.createdAt}
          stale={stock.stale}
          locale={lang}
        />

        <CompanyPostList
          posts={recentPosts}
          lang={lang}
          heading={locale === 'de'
            ? `${stock.company} bei Synthszr`
            : `${stock.company} at Synthszr`}
        />

        <VendorProducts
          lang={lang}
          vendor={resolved.company}
          heading={t('rankings.company_products') !== 'rankings.company_products'
            ? t('rankings.company_products')
            : locale === 'de'
              ? 'Produkte in den Synthszr Charts'
              : 'Products in Synthszr Charts'}
        />

        {stock.data === null && (
          <p className="mt-6 text-sm text-muted-foreground">
            {t('stocks.generating') !== 'stocks.generating'
              ? t('stocks.generating')
              : locale === 'de'
                ? 'Die Analyse wird beim ersten Aufruf erzeugt — das dauert einen Moment.'
                : 'The analysis is generated on first view — this takes a moment.'}
          </p>
        )}

        <p className="mt-8 border-t border-border pt-4 text-xs text-muted-foreground/80 leading-relaxed">
          {locale === 'de'
            ? 'Methodik & Hinweis: Das Synthszr Vote verdichtet aktuelle Markt-, Produkt- und Nachrichtensignale automatisiert in eine redaktionelle Einordnung (Buy / Hold / Sell). Keine Anlageberatung.'
            : 'Methodology & disclaimer: The Synthszr Vote synthesizes recent market, product, and news signals into an automated editorial assessment (Buy / Hold / Sell). Not financial advice.'}
        </p>
      </main>
      <SiteFooter locale={lang} />
    </>
  )
}
