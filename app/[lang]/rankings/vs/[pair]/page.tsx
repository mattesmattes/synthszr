import Link from 'next/link'
import { Suspense } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getProductDetail } from '@/lib/rankings/product-detail'
import { getTranslations } from '@/lib/i18n/get-translations'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { RankingsBanner } from '@/components/rankings/rankings-banner'
import { VendorAvatar } from '@/components/rankings/vendor-avatar'
import { canonicalVendor, vendorDisplayName } from '@/lib/rankings/vendor-canonical'
import { getCompanyHref } from '@/lib/stock-synthszr/slug'
import { isIndexableRankingProduct } from '@/lib/rankings/seo'
import {
  canonicalComparisonSlug,
  canonDim,
  getCuratedComparisonPairs,
  parseComparisonParam,
} from '@/lib/rankings/comparisons'
import type { LanguageCode } from '@/lib/types'

export const revalidate = 3600

export async function generateStaticParams() {
  return []
}

interface PageProps {
  params: Promise<{ lang: string; pair: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, pair } = await params
  const locale = lang as LanguageCode
  const parsed = parseComparisonParam(pair)
  if (!parsed) {
    return { title: 'Vergleich nicht gefunden | Synthszr Charts', robots: { index: false, follow: false } }
  }

  const canonicalPair = canonicalComparisonSlug(parsed.slugA, parsed.slugB)
  const [a, b, pairs] = await Promise.all([
    getProductDetail(parsed.slugA, lang),
    getProductDetail(parsed.slugB, lang),
    getCuratedComparisonPairs(),
  ])
  if (!a || !b) {
    return { title: 'Vergleich nicht gefunden | Synthszr Charts', robots: { index: false, follow: false } }
  }

  const curated = pairs.some((p) => p.pairSlug === canonicalPair)
  const bothIndexable =
    isIndexableRankingProduct({
      slug: a.slug,
      mentionCount: a.mentionCount,
      featuresCount: a.features.length,
      hasDescription: Boolean(a.description),
    }) &&
    isIndexableRankingProduct({
      slug: b.slug,
      mentionCount: b.mentionCount,
      featuresCount: b.features.length,
      hasDescription: Boolean(b.description),
    })
  const shouldIndex = curated && bothIndexable

  const isDe = locale === 'de'
  const scoreA = a.score ?? '–'
  const scoreB = b.score ?? '–'
  const catName = a.category?.name ?? b.category?.name ?? 'AI Tools'

  const title = isDe
    ? `${a.canonicalName} vs. ${b.canonicalName}: Vergleich, Score & Specs | Synthszr`
    : `${a.canonicalName} vs ${b.canonicalName}: Momentum Score & Specs Compared | Synthszr`

  const description = isDe
    ? `${a.canonicalName} (Score ${scoreA}/100, ${a.mentionCount} Quellen) vs. ${b.canonicalName} (Score ${scoreB}/100, ${b.mentionCount} Quellen) in ${catName}: Features, Momentum und Belege im direkten Vergleich.`
    : `${a.canonicalName} (Score ${scoreA}/100, ${a.mentionCount} sources) vs ${b.canonicalName} (Score ${scoreB}/100, ${b.mentionCount} sources) in ${catName}: side-by-side features, momentum and coverage.`

  const meta = generateLocalizedMetadata({
    title,
    description,
    path: `/rankings/vs/${canonicalPair}`,
    locale,
    availableLocales: ['de', 'en'],
    noIndex: !shouldIndex,
  })

  return shouldIndex ? meta : { ...meta, robots: { index: false, follow: true } }
}

export default async function ComparisonDetailPage({ params }: PageProps) {
  const { lang, pair } = await params
  const locale = lang as LanguageCode
  const isDe = locale === 'de'
  const parsed = parseComparisonParam(pair)
  if (!parsed) notFound()

  const canonicalPair = canonicalComparisonSlug(parsed.slugA, parsed.slugB)
  if (!parsed.isCanonical) {
    permanentRedirect(`/${lang}/rankings/vs/${canonicalPair}`)
  }

  const [a, b, translations, pairs] = await Promise.all([
    getProductDetail(parsed.slugA, lang),
    getProductDetail(parsed.slugB, lang),
    getTranslations(locale),
    getCuratedComparisonPairs(),
  ])
  if (!a || !b) notFound()

  const t = (key: string) => translations[key] ?? key
  const products = [a, b] as const

  const dims: string[] = []
  for (const p of products) {
    for (const f of p.features) {
      const d = canonDim(f.dimension)
      if (!dims.includes(d)) dims.push(d)
    }
  }

  const category = a.category ?? b.category
  const categoryLabel = category ? (translations[`rankings.cat.${category.slug}`] ?? category.name) : null
  const scoreDiff = Math.abs((a.score ?? 0) - (b.score ?? 0))
  const leader = (a.score ?? 0) >= (b.score ?? 0) ? a : b
  const runnerUp = leader.slug === a.slug ? b : a
  const sameCategory = a.category?.slug && a.category?.slug === b.category?.slug

  const synthesis = isDe
    ? `${leader.canonicalName} führt im aktuellen Synthszr Momentum-Ranking ${scoreDiff > 0 ? `mit ${scoreDiff} Punkten Vorsprung ` : 'gleichauf '}vor ${runnerUp.canonicalName} (${leader.score ?? '–'}/100 aus ${leader.mentionCount} Tech-Quellen vs. ${runnerUp.score ?? '–'}/100 aus ${runnerUp.mentionCount} Quellen).${sameCategory && categoryLabel ? ` Beide Produkte konkurrieren im Segment ${categoryLabel}.` : ''}`
    : `${leader.canonicalName} ${scoreDiff > 0 ? `leads ${runnerUp.canonicalName} by ${scoreDiff} points ` : `is tied with ${runnerUp.canonicalName} `}in the current Synthszr momentum ranking (${leader.score ?? '–'}/100 across ${leader.mentionCount} tech sources vs. ${runnerUp.score ?? '–'}/100 across ${runnerUp.mentionCount} sources).${sameCategory && categoryLabel ? ` Both compete in ${categoryLabel}.` : ''}`

  const moreComparisons = pairs
    .filter(
      (p) =>
        p.pairSlug !== canonicalPair &&
        (p.slugA === a.slug ||
          p.slugB === a.slug ||
          p.slugA === b.slug ||
          p.slugB === b.slug ||
          (category?.slug && p.categorySlug === category.slug)),
    )
    .slice(0, 6)

  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/vs/${canonicalPair}`

  const pageLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: `${a.canonicalName} vs. ${b.canonicalName}`,
    url: canonicalUrl,
    inLanguage: seoLocale,
    description: synthesis,
    publisher: { '@id': `${SITE_URL}/#organization` },
  }

  const listLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `${a.canonicalName} vs ${b.canonicalName}`,
    numberOfItems: 2,
    itemListElement: products.map((p, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      item: {
        '@type': 'SoftwareApplication',
        name: p.canonicalName,
        url: `${SITE_URL}/${seoLocale}/rankings/${p.slug}`,
        ...(p.category ? { applicationCategory: p.category.name } : {}),
        publisher: {
          '@type': 'Organization',
          name: vendorDisplayName(p.vendor),
          url: `${SITE_URL}${getCompanyHref(canonicalVendor(p.vendor), seoLocale)}`,
        },
      },
    })),
  }

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${seoLocale}` },
      { '@type': 'ListItem', position: 2, name: 'Synthszr Charts', item: `${SITE_URL}/${seoLocale}/rankings` },
      ...(category
        ? [{
            '@type': 'ListItem',
            position: 3,
            name: category.name,
            item: `${SITE_URL}/${seoLocale}/rankings?category=${encodeURIComponent(category.slug)}`,
          }]
        : []),
      { '@type': 'ListItem', position: category ? 4 : 3, name: `${a.canonicalName} vs. ${b.canonicalName}` },
    ],
  }

  return (
    <>
      <main className="max-w-4xl mx-auto px-4 py-10">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(pageLd) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(listLd) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }} />

        <Suspense fallback={null}>
          <BloomLanguageSwitcher currentLocale={locale} />
        </Suspense>
        <RankingsBanner />

        <nav className="flex items-center gap-1.5 text-sm text-black/80 mb-6 flex-wrap rounded-xl bg-[#75fbbd] px-3 py-2">
          <Link href={`/${lang}/rankings`} className="hover:text-black">{t('rankings.breadcrumb_all')}</Link>
          {category && (
            <>
              <span className="text-black/50">›</span>
              <Link href={`/${lang}/rankings?category=${encodeURIComponent(category.slug)}`} className="hover:text-black">
                {categoryLabel}
              </Link>
            </>
          )}
          <span className="text-black/50">›</span>
          <span className="text-black font-medium truncate">{a.canonicalName} vs. {b.canonicalName}</span>
        </nav>

        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mb-3">
          {a.canonicalName} vs. {b.canonicalName}
        </h1>
        <p className="text-[15px] text-foreground/85 leading-relaxed mb-6">{synthesis}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
          {products.map((p) => {
            const cVendor = canonicalVendor(p.vendor)
            const cName = vendorDisplayName(p.vendor)
            return (
              <section key={p.slug} className="rounded-xl border border-border p-4 bg-card">
                <div className="flex items-start gap-3">
                  <VendorAvatar vendor={cVendor} size={36} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/${lang}/rankings/${p.slug}`} className="text-lg font-bold hover:underline block truncate">
                      {p.canonicalName}
                    </Link>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      <Link href={getCompanyHref(cVendor, lang)} className="hover:underline">{cName}</Link>
                      {p.releasedAt && <> · {t('rankings.since')} {p.releasedAt}</>}
                      {' · '}{p.mentionCount}×
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-2xl font-bold tabular-nums leading-none">{p.score ?? '—'}</div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground/70">{t('rankings.momentum')}</div>
                  </div>
                </div>
                {p.description && (
                  <p className="text-sm text-muted-foreground mt-3 line-clamp-3">{p.description}</p>
                )}
                <div className="mt-3 flex items-center gap-3 text-xs">
                  <Link href={`/${lang}/rankings/${p.slug}`} className="font-medium hover:underline">
                    {isDe ? 'Detailseite →' : 'Product details →'}
                  </Link>
                  {p.rank && (
                    <span className="px-2 py-0.5 rounded bg-[#00785a] text-white font-semibold">
                      #{p.rank}
                    </span>
                  )}
                </div>
              </section>
            )
          })}
        </div>

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-3">
            {isDe ? 'Direkter Feature- & Kennzahlen-Vergleich' : 'Side-by-Side Specs & Metrics'}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-secondary/40">
                  <th className="text-left p-3 w-44 font-medium text-muted-foreground">{t('rankings.compare_feature')}</th>
                  {products.map((p) => (
                    <th key={p.slug} className="text-left p-3 font-bold">
                      <Link href={`/${lang}/rankings/${p.slug}`} className="hover:underline">{p.canonicalName}</Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border">
                  <td className="p-3 text-muted-foreground">{t('rankings.momentum')}</td>
                  {products.map((p) => (
                    <td key={p.slug} className="p-3 font-bold tabular-nums">{p.score ?? '—'}/100</td>
                  ))}
                </tr>
                <tr className="border-b border-border bg-secondary/20">
                  <td className="p-3 text-muted-foreground">{isDe ? 'Erwähnungen' : 'Mentions'}</td>
                  {products.map((p) => (
                    <td key={p.slug} className="p-3 tabular-nums">{p.mentionCount}</td>
                  ))}
                </tr>
                <tr className="border-b border-border">
                  <td className="p-3 text-muted-foreground">{t('rankings.compare_vendor')}</td>
                  {products.map((p) => {
                    const cVendor = canonicalVendor(p.vendor)
                    return (
                      <td key={p.slug} className="p-3">
                        <Link href={getCompanyHref(cVendor, lang)} className="hover:underline">{vendorDisplayName(p.vendor)}</Link>
                      </td>
                    )
                  })}
                </tr>
                <tr className="border-b border-border bg-secondary/20">
                  <td className="p-3 text-muted-foreground">{t('rankings.compare_release')}</td>
                  {products.map((p) => <td key={p.slug} className="p-3">{p.releasedAt ?? '—'}</td>)}
                </tr>
                {dims.map((d, idx) => (
                  <tr key={d} className={`border-b border-border last:border-b-0 ${idx % 2 === 0 ? '' : 'bg-secondary/20'}`}>
                    <td className="p-3 text-muted-foreground">{d}</td>
                    {products.map((p) => {
                      const f = p.features.find((x) => canonDim(x.dimension) === d)
                      return (
                        <td key={p.slug} className={`p-3 ${f ? 'font-medium' : 'text-muted-foreground/70'}`}>
                          {f?.value ?? '—'}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {moreComparisons.length > 0 && (
          <section className="mb-8">
            <h2 className="text-lg font-semibold mb-3">
              {isDe ? 'Weitere Vergleiche' : 'More Comparisons'}
            </h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {moreComparisons.map((c) => (
                <li key={c.pairSlug}>
                  <Link
                    href={`/${lang}/rankings/vs/${c.pairSlug}`}
                    className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm hover:border-foreground transition-colors"
                  >
                    <span className="font-medium truncate">{c.nameA} vs. {c.nameB}</span>
                    <span className="ml-2 text-xs text-muted-foreground shrink-0">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="mt-10 text-xs text-muted-foreground/70 border-t pt-4 flex items-center justify-between flex-wrap gap-2">
          <span>{t('rankings.footer_product')}</span>
          <Link href={`/${lang}/rankings/compare?slugs=${encodeURIComponent(`${a.slug},${b.slug}`)}`} className="underline hover:text-foreground">
            {isDe ? 'Im Interaktiv-Vergleich öffnen' : 'Open in interactive compare'}
          </Link>
        </footer>
      </main>
      <SiteFooter locale={lang} />
    </>
  )
}
