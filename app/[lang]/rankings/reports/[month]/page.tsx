import Link from 'next/link'
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { ArrowLeft } from 'lucide-react'
import { loadMomentumMapSnapshotByMonth, type MomentumMover } from '@/lib/rankings/momentum-map'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { AUTHOR } from '@/lib/data/author'
import { canonicalVendor } from '@/lib/rankings/vendor-canonical'
import { getCompanyHref } from '@/lib/stock-synthszr/slug'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { RankingsBanner } from '@/components/rankings/rankings-banner'
import type { LanguageCode } from '@/lib/types'

export const revalidate = 86400

export function generateStaticParams() {
  return []
}

interface PageProps {
  params: Promise<{ lang: string; month: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, month } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const data = await loadMomentumMapSnapshotByMonth(month)
  if (!data) {
    return { title: 'Report nicht gefunden | Synthszr Charts', robots: { index: false, follow: false } }
  }

  const top3Names = data.heroTop12.slice(0, 3).map((h) => h.name).join(', ')
  const title = isDe
    ? `Synthszr AI Momentum Report ${data.monthLabel} (${data.issueCode}) | Synthszr`
    : `Synthszr AI Momentum Report ${data.monthLabel} (${data.issueCode}) | Synthszr`
  const description = isDe
    ? `${data.windowLabel}: ${data.totalMentions90d.toLocaleString('de-DE')} Erwähnungen über ${data.totalTrackedProducts} KI-Produkte. Angeführt von ${top3Names}.`
    : `${data.windowLabel}: ${data.totalMentions90d.toLocaleString('en-US')} mentions across ${data.totalTrackedProducts} AI products. Led by ${top3Names}.`

  return generateLocalizedMetadata({
    title,
    description,
    path: `/rankings/reports/${month}`,
    locale,
    availableLocales: ['de', 'en'],
  })
}

function MoverSection({
  title,
  items,
  lang,
  isDe,
}: {
  title: string
  items: MomentumMover[]
  lang: string
  isDe: boolean
}) {
  if (!items.length) return null
  const analysisLocale = lang === 'de' ? 'de' : 'en'

  return (
    <section className="mb-10">
      <h2 className="text-xl font-bold mb-4">{title}</h2>
      <div className="space-y-4">
        {items.map((m) => {
          const prose = m.analysis?.[analysisLocale] ?? m.analysis?.en ?? m.analysis?.de
          return (
            <article key={m.id} className="rounded-xl border border-border p-4 bg-card">
              <div className="flex items-baseline justify-between gap-4 flex-wrap mb-1.5">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <Link href={`/${lang}/rankings/${m.slug}`} className="text-base font-bold hover:underline">
                    {m.name}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {m.vendor} · {m.categoryName}
                  </span>
                </div>
                <div className="font-mono text-xs tabular-nums">
                  <span className="font-bold">{m.currentMomentum.toFixed(1)}</span>{' '}
                  <span className={m.deltaAbs >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                    ({m.deltaAbs >= 0 ? '+' : ''}{m.deltaAbs.toFixed(1)}
                    {m.deltaPct != null ? ` / ${m.deltaPct >= 0 ? '+' : ''}${m.deltaPct}%` : ''})
                  </span>
                </div>
              </div>
              {prose && (
                <p className="text-sm text-foreground/85 leading-relaxed mb-3">{prose}</p>
              )}
              {m.evidence.length > 0 && (
                <ul className="space-y-1 text-xs text-muted-foreground border-t border-border/60 pt-2.5">
                  {m.evidence.slice(0, 3).map((ev, idx) => (
                    <li key={idx} className="truncate">
                      <span className="font-mono mr-1.5">{ev.date}</span>
                      {ev.url ? (
                        <a href={ev.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                          {ev.title}
                        </a>
                      ) : (
                        <span>{ev.title}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 text-[11px] text-muted-foreground">
                {m.mentionCount} {isDe ? 'Erwähnungen im 90-Tage-Fenster' : 'mentions in 90-day window'}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

export default async function MonthlyReportDetailPage({ params }: PageProps) {
  const { lang, month } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const data = await loadMomentumMapSnapshotByMonth(month)
  if (!data) notFound()

  const summary = isDe
    ? data.monthlyReport.editorialSummary?.de ?? data.monthlyReport.editorialSummary?.en
    : data.monthlyReport.editorialSummary?.en ?? data.monthlyReport.editorialSummary?.de

  const reportUrl = `${SITE_URL}/${seoLocale}/rankings/reports/${month}`
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Report',
      name: `Synthszr AI Momentum Report — ${data.monthLabel} (${data.issueCode})`,
      description: summary || `${data.windowLabel}: ${data.totalMentions90d} mentions across ${data.totalTrackedProducts} AI products.`,
      url: reportUrl,
      inLanguage: seoLocale,
      datePublished: data.generatedAt,
      reportNumber: data.issueCode,
      publisher: { '@id': `${SITE_URL}/#organization` },
      author: {
        '@type': 'Person',
        name: AUTHOR.name,
        url: `${SITE_URL}/${seoLocale}/author/${AUTHOR.slug}`,
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: `Synthszr AI Momentum Dataset — ${data.monthLabel}`,
      url: reportUrl,
      inLanguage: seoLocale,
      dateModified: data.generatedAt,
      isAccessibleForFree: true,
      license: 'https://creativecommons.org/licenses/by/4.0/',
      creator: { '@id': `${SITE_URL}/#organization` },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${seoLocale}` },
        { '@type': 'ListItem', position: 2, name: 'Synthszr Charts', item: `${SITE_URL}/${seoLocale}/rankings` },
        { '@type': 'ListItem', position: 3, name: isDe ? 'Reports' : 'Reports', item: `${SITE_URL}/${seoLocale}/rankings/reports` },
        { '@type': 'ListItem', position: 4, name: data.monthLabel },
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

        <nav className="flex items-center gap-1.5 text-sm text-black/80 mb-6 flex-wrap rounded-xl bg-[#75fbbd] px-3 py-2">
          <Link href={`/${lang}/rankings`} className="hover:text-black">Synthszr Charts</Link>
          <span className="text-black/50">›</span>
          <Link href={`/${lang}/rankings/reports`} className="hover:text-black">Reports</Link>
          <span className="text-black/50">›</span>
          <span className="text-black font-medium">{data.monthLabel}</span>
        </nav>

        <header className="mb-8">
          <div className="flex items-center gap-2.5 mb-2 flex-wrap">
            <span className="font-mono text-xs px-2 py-0.5 rounded bg-foreground text-background font-semibold">
              {data.issueCode}
            </span>
            <span className="font-mono text-xs text-muted-foreground">{data.windowLabel}</span>
            <Link href={`/${lang}/rankings/poster`} className="ml-auto font-mono text-xs underline hover:text-foreground">
              {isDe ? 'Zur A2-Poster-Ansicht →' : 'View A2 poster →'}
            </Link>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
            Synthszr AI Momentum Report · {data.monthLabel}
          </h1>
          <div className="grid grid-cols-3 gap-3 text-center rounded-xl border border-border p-3 bg-secondary/30 mb-5">
            <div>
              <div className="text-lg font-bold tabular-nums">{data.totalMentions90d.toLocaleString(isDe ? 'de-DE' : 'en-US')}</div>
              <div className="text-[11px] text-muted-foreground">{isDe ? 'Erwähnungen (90d)' : 'Mentions (90d)'}</div>
            </div>
            <div>
              <div className="text-lg font-bold tabular-nums">{data.totalArticles90d.toLocaleString(isDe ? 'de-DE' : 'en-US')}</div>
              <div className="text-[11px] text-muted-foreground">{isDe ? 'Artikel (90d)' : 'Articles (90d)'}</div>
            </div>
            <div>
              <div className="text-lg font-bold tabular-nums">{data.totalTrackedProducts}</div>
              <div className="text-[11px] text-muted-foreground">{isDe ? 'Getrackte Produkte' : 'Tracked Products'}</div>
            </div>
          </div>
          {summary && (
            <p className="text-[15px] leading-relaxed text-foreground/90">{summary}</p>
          )}
        </header>

        <section className="mb-10">
          <h2 className="text-xl font-bold mb-3">
            {isDe ? 'Top 12 Produkte (90-Tage-Momentum)' : 'Top 12 Products (90-Day Momentum)'}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary/40">
                  <th className="text-left p-2.5 w-12">#</th>
                  <th className="text-left p-2.5">{isDe ? 'Produkt' : 'Product'}</th>
                  <th className="text-left p-2.5">{isDe ? 'Anbieter' : 'Vendor'}</th>
                  <th className="text-left p-2.5">{isDe ? 'Kategorie' : 'Category'}</th>
                  <th className="text-right p-2.5">Score</th>
                  <th className="text-right p-2.5">{isDe ? 'Erwähnungen' : 'Mentions'}</th>
                </tr>
              </thead>
              <tbody>
                {data.heroTop12.map((h) => {
                  const vKey = canonicalVendor(h.vendor.toLowerCase())
                  return (
                    <tr key={h.id} className="border-b border-border last:border-b-0">
                      <td className="p-2.5 font-mono font-bold">#{h.rank}</td>
                      <td className="p-2.5 font-semibold">
                        <Link href={`/${lang}/rankings/${h.slug}`} className="hover:underline">
                          {h.name}
                        </Link>
                      </td>
                      <td className="p-2.5 text-muted-foreground">
                        <Link href={getCompanyHref(vKey, lang)} className="hover:underline">
                          {h.vendor}
                        </Link>
                      </td>
                      <td className="p-2.5 text-muted-foreground">{h.categoryName}</td>
                      <td className="p-2.5 text-right font-bold tabular-nums">{h.score}</td>
                      <td className="p-2.5 text-right tabular-nums">{h.mentionCount}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <MoverSection
          title={isDe ? 'Größte Aufsteiger' : 'Biggest Risers'}
          items={data.monthlyReport.risers}
          lang={lang}
          isDe={isDe}
        />
        <MoverSection
          title={isDe ? 'Neueinsteiger' : 'New Entrants'}
          items={data.monthlyReport.newEntrants}
          lang={lang}
          isDe={isDe}
        />
        <MoverSection
          title={isDe ? 'Abkühlungen' : 'Cool-Downs'}
          items={data.monthlyReport.fallers}
          lang={lang}
          isDe={isDe}
        />

        {data.vendorGravity.length > 0 && (
          <section className="mb-10">
            <h2 className="text-xl font-bold mb-3">Vendor Gravity</h2>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-secondary/40">
                    <th className="text-left p-2.5">{isDe ? 'Anbieter' : 'Vendor'}</th>
                    <th className="text-right p-2.5">{isDe ? 'Produkte' : 'Products'}</th>
                    <th className="text-right p-2.5">Momentum</th>
                    <th className="text-right p-2.5">{isDe ? 'Anteil' : 'Share'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.vendorGravity.map((v) => {
                    const vKey = canonicalVendor(v.vendor.toLowerCase())
                    return (
                      <tr key={v.vendor} className="border-b border-border last:border-b-0">
                        <td className="p-2.5 font-medium">
                          <Link href={getCompanyHref(vKey, lang)} className="hover:underline">
                            {v.label}
                          </Link>
                        </td>
                        <td className="p-2.5 text-right tabular-nums">{v.productCount}</td>
                        <td className="p-2.5 text-right tabular-nums">{v.momentum.toFixed(1)}</td>
                        <td className="p-2.5 text-right font-bold tabular-nums">{v.pct}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div className="pt-4 border-t border-border">
          <Link
            href={`/${lang}/rankings/reports`}
            className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isDe ? 'Alle Monatsreports im Archiv' : 'All monthly reports in archive'}
          </Link>
        </div>
      </main>
      <SiteFooter locale={lang} />
    </>
  )
}
