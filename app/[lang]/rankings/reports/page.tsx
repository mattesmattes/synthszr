import Link from 'next/link'
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { ArrowLeft } from 'lucide-react'
import { listMomentumMapArchives } from '@/lib/rankings/momentum-map'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { RankingsBanner } from '@/components/rankings/rankings-banner'
import type { LanguageCode } from '@/lib/types'

export const revalidate = 3600

interface PageProps {
  params: Promise<{ lang: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  return generateLocalizedMetadata({
    title: isDe
      ? 'Synthszr AI Momentum Reports — Monatsarchiv | Synthszr Charts'
      : 'Synthszr AI Momentum Reports — Monthly Archive | Synthszr Charts',
    description: isDe
      ? 'Monatlich eingefrorene 90-Tage-Reports zu AI-Produkt-Momentum, Aufsteigern, Neueinsteigern und Vendor Gravity aus den Synthszr Charts.'
      : 'Monthly archived 90-day reports tracking AI product momentum, biggest risers, new entrants, and vendor gravity from Synthszr Charts.',
    path: '/rankings/reports',
    locale,
    availableLocales: ['de', 'en'],
  })
}

export default async function RankingsReportsArchivePage({ params }: PageProps) {
  const { lang } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const archives = await listMomentumMapArchives()

  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/reports`
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: isDe ? 'Synthszr AI Momentum Reports' : 'Synthszr AI Momentum Reports',
      url: canonicalUrl,
      inLanguage: seoLocale,
      publisher: { '@id': `${SITE_URL}/#organization` },
      hasPart: archives.map((a) => ({
        '@type': 'Report',
        name: `${a.issueCode} · ${a.monthLabel}`,
        url: `${SITE_URL}/${seoLocale}/rankings/reports/${a.month}`,
        datePublished: a.generatedAt,
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${seoLocale}` },
        { '@type': 'ListItem', position: 2, name: 'Synthszr Charts', item: `${SITE_URL}/${seoLocale}/rankings` },
        { '@type': 'ListItem', position: 3, name: isDe ? 'Monatsreports' : 'Monthly Reports' },
      ],
    },
  ]

  return (
    <>
      <main className="max-w-4xl mx-auto px-4 py-10">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }} />

        <Suspense fallback={null}>
          <BloomLanguageSwitcher currentLocale={locale} />
        </Suspense>
        <RankingsBanner />

        <div className="mb-6 flex items-center justify-between gap-4 flex-wrap">
          <Link
            href={`/${lang}/rankings`}
            className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isDe ? 'Zurück zu Synthszr Charts' : 'Back to Synthszr Charts'}
          </Link>
          <Link
            href={`/${lang}/rankings/poster`}
            className="font-mono text-xs underline text-muted-foreground hover:text-foreground"
          >
            {isDe ? 'Aktuelles A2-Poster öffnen →' : 'Open latest A2 poster →'}
          </Link>
        </div>

        <header className="mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mb-2">
            {isDe ? 'Synthszr AI Momentum Reports' : 'Synthszr AI Momentum Reports'}
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            {isDe
              ? 'Jeden Monat am 28. eingefrorene 90-Tage-Auswertung der wichtigsten KI-Produkte, stärksten Aufsteiger, Neueinsteiger und Anbieter-Schwerkraft.'
              : 'Frozen 90-day snapshots published monthly on the 28th covering top AI products, biggest risers, new entrants, and vendor gravity.'}
          </p>
        </header>

        {archives.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {isDe ? 'Noch keine archivierten Monatsreports vorhanden.' : 'No archived monthly reports available yet.'}
          </p>
        ) : (
          <ul className="space-y-4">
            {archives.map((entry) => (
              <li key={entry.month}>
                <Link
                  href={`/${lang}/rankings/reports/${entry.month}`}
                  className="block rounded-xl border border-border p-5 hover:border-foreground transition-colors bg-card"
                >
                  <div className="flex items-baseline justify-between gap-4 flex-wrap mb-2">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#75fbbd] text-black font-semibold">
                        {entry.issueCode}
                      </span>
                      <h2 className="text-lg font-bold">{entry.monthLabel}</h2>
                    </div>
                    <span className="font-mono text-xs text-muted-foreground">{entry.windowLabel}</span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    {entry.totalMentions90d.toLocaleString(isDe ? 'de-DE' : 'en-US')}{' '}
                    {isDe ? 'Erwähnungen' : 'mentions'} ·{' '}
                    {entry.totalArticles90d.toLocaleString(isDe ? 'de-DE' : 'en-US')}{' '}
                    {isDe ? 'Artikel (90 Tage)' : 'articles (90 days)'}
                  </p>
                  {entry.top3.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {entry.top3.map((top, i) => (
                        <span
                          key={top.slug}
                          className="text-xs rounded-md bg-secondary px-2.5 py-1 font-medium"
                        >
                          #{i + 1} {top.name} ({top.score})
                        </span>
                      ))}
                    </div>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
      <SiteFooter locale={lang} />
    </>
  )
}
