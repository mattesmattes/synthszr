import Link from 'next/link'
import { Suspense } from 'react'
import type { Metadata } from 'next'
import { ArrowLeft } from 'lucide-react'
import { buildMomentumMapData, loadLatestMomentumMapSnapshot } from '@/lib/rankings/momentum-map'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { MomentumMapViewer } from '@/components/rankings/momentum-map-viewer'
import { MomentumMapArticle } from '@/components/rankings/momentum-map-article'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { AUTHOR } from '@/lib/data/author'
import type { LanguageCode } from '@/lib/types'

export const revalidate = 3600

export function generateStaticParams() {
  return []
}

interface PageProps {
  params: Promise<{ lang: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang } = await params
  const locale = lang as LanguageCode
  const de = locale === 'de'
  return generateLocalizedMetadata({
    title: de
      ? 'SYNTHSZR MOMENTUM MAP — Monatliches A2 KI-Poster | Synthszr Charts'
      : 'SYNTHSZR MOMENTUM MAP — Monthly A2 AI Poster | Synthszr Charts',
    description: de
      ? 'Monatliches DIN-A2-Vektorposter über 90 Tage KI-Produkt-Momentum in 16 Kategorien und 80 getrackten Produkten aus den Synthszr Charts.'
      : 'Monthly collectible DIN A2 vector poster mapping 90 days of AI product momentum across 16 categories and 80 tracked products from Synthszr Charts.',
    path: '/rankings/poster',
    locale,
    availableLocales: ['de', 'en'],
  })
}

export default async function MomentumMapPosterPage({ params }: PageProps) {
  const { lang } = await params
  // Serve the frozen monthly snapshot published by the 28th cron; fall back to live build if none archived yet.
  const data = (await loadLatestMomentumMapSnapshot()) ?? (await buildMomentumMapData())
  const de = lang === 'de'
  const posterUrl = `${SITE_URL}/${de ? 'de' : 'en'}/rankings/poster`
  const posterLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: de ? 'Synthszr Momentum Map — 90-Tage KI-Produkt-Benchmark' : 'Synthszr Momentum Map — 90-Day AI Product Benchmark',
      description: de
        ? 'Monatlicher 90-Tage-Snapshot von 80 KI-Produkten in 16 Kategorien aus den Synthszr Charts.'
        : 'Monthly 90-day snapshot of 80 AI products across 16 categories from Synthszr Charts.',
      url: posterUrl,
      inLanguage: de ? 'de' : 'en',
      license: 'https://creativecommons.org/licenses/by/4.0/',
      isAccessibleForFree: true,
      creator: { '@id': `${SITE_URL}/#organization`, '@type': 'Organization', name: 'Synthszr', url: SITE_URL },
      author: { '@type': 'Person', name: AUTHOR.name, url: `${SITE_URL}/${de ? 'de' : 'en'}/author/${AUTHOR.slug}` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${lang}` },
        { '@type': 'ListItem', position: 2, name: 'Synthszr Charts', item: `${SITE_URL}/${lang}/rankings` },
        { '@type': 'ListItem', position: 3, name: 'Momentum Map' },
      ],
    },
  ]

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(posterLd) }} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="print:hidden">
          <Suspense fallback={null}>
            <BloomLanguageSwitcher currentLocale={lang as LanguageCode} />
          </Suspense>
        </div>
        <div className="mb-4 flex items-center justify-between gap-4 print:hidden">
          <Link
            href={`/${lang}/rankings`}
            className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {de ? 'Zurück zu Synthszr Charts' : 'Back to Synthszr Charts'}
          </Link>
          <Link
            href={`/${lang}/rankings/reports`}
            className="font-mono text-xs text-muted-foreground hover:text-foreground underline"
          >
            {de ? 'Monatsreports-Archiv →' : 'Monthly Reports Archive →'}
          </Link>
        </div>

        <MomentumMapViewer data={data} locale={lang} />
        <MomentumMapArticle data={data} locale={lang} />
      </main>
      <div className="print:hidden">
        <SiteFooter locale={lang as LanguageCode} />
      </div>
    </div>
  )
}
