import Link from 'next/link'
import ReactDOM from 'react-dom'
import { notFound, permanentRedirect } from 'next/navigation'
import { getProductDetail } from '@/lib/rankings/product-detail'
import { resolveSlugRedirect } from '@/lib/seo/slug-redirects'
import { Suspense } from 'react'
import { getTranslations } from '@/lib/i18n/get-translations'
import type { LanguageCode } from '@/lib/types'
import { BloomLanguageSwitcher } from '@/components/bloom-language-switcher'
import { SiteFooter } from '@/components/site-footer'
import { getVendorSynthesis } from '@/lib/rankings/vendor-synthesis'
import { getVendorStockSynthszr } from '@/lib/rankings/vendor-stock-synthesis'
import { VendorAvatar } from '@/components/rankings/vendor-avatar'
import { SingleMomentumChart } from '@/components/rankings/single-momentum-chart'
import { PremarketSynthesisBlock } from '@/components/rankings/premarket-synthesis-block'
import { StockSynthesisBlock } from '@/components/rankings/stock-synthesis-block'
import { RelatedProducts } from '@/components/rankings/related-products'
import { MentionList } from '@/components/rankings/mention-list'
import { PinButton, PinBar } from '@/components/rankings/pin-controls'
import { RankingsBanner } from '@/components/rankings/rankings-banner'
import type { Metadata } from 'next'
import { generateLocalizedMetadata } from '@/lib/i18n/metadata'
import { LOCALE_STRINGS } from '@/lib/i18n/config'
import { SITE_URL, safeJsonLd } from '@/lib/seo/site'
import { isIndexableRankingProduct, buildProductSeoMeta } from '@/lib/rankings/seo'
import { canonicalVendor, vendorDisplayName } from '@/lib/rankings/vendor-canonical'
import { getCompanyHref } from '@/lib/stock-synthszr/slug'

// ISR statt force-dynamic: Daten ändern sich nur per täglichem Cron. Kein
// generateStaticParams → kein Build-time-Prerender (das war der Grund für das
// alte force-dynamic), Seiten rendern on-demand und cachen 5 min am Edge.
// Bei ~5000 Produktseiten ist das der Unterschied zwischen crawlbar und nicht.
export const revalidate = 300

// Leeres generateStaticParams aktiviert on-demand ISR: ohne diese Funktion
// behandelt Vercel Dynamic-Segment-Routen als voll-dynamisch und ignoriert
// revalidate (verifiziert in Prod: no-store trotz revalidate=300).
export async function generateStaticParams() {
  return []
}

interface PageProps {
  params: Promise<{ lang: string; slug: string }>
}

function sentimentClass(score: number | null): string {
  if (score == null) return 'bg-secondary text-foreground/80'
  if (score >= 0.3) return 'bg-[#CCFF00]/40 text-foreground'
  if (score <= -0.3) return 'bg-red-100 text-red-700'
  return 'bg-secondary text-foreground/80'
}

function fmtDate(d: string | null, lang: string): string {
  if (!d) return '—'
  try {
    return new Date(d).toLocaleDateString(LOCALE_STRINGS[lang as LanguageCode] ?? 'de-DE', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return '—'
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { lang, slug } = await params
  const locale = lang as LanguageCode
  const p = await getProductDetail(slug, lang)
  if (!p) return { title: 'Produkt nicht gefunden | Synthszr Charts', robots: { index: false, follow: false } }

  const vendorName = vendorDisplayName(p.vendor) // Kanon-Firmenname (aws → „Amazon"), konsistent zum Seiten-Body
  const { title, description } = buildProductSeoMeta(
    {
      canonicalName: p.canonicalName,
      vendorName,
      score: p.score,
      mentionCount: p.mentionCount,
      description: p.description,
      categoryName: p.category?.name ?? null,
      features: p.features,
    },
    locale,
  )
  const indexable = isIndexableRankingProduct({
    slug: p.slug,
    mentionCount: p.mentionCount,
    featuresCount: p.features.length,
    hasDescription: Boolean(p.description),
  })

  const meta = generateLocalizedMetadata({
    title,
    description,
    path: `/rankings/${slug}`,
    locale,
    // Produkt-Content existiert nur de/en — cs/fr/nds zeigen EN-Fallback und
    // gehören nicht in den hreflang-Cluster (sonst Thin-Duplicate-Signale).
    availableLocales: ['de', 'en'],
    noIndex: !indexable,
  })

  return indexable
    ? meta
    : { ...meta, robots: { index: false, follow: true } }
}

export default async function ProductDetailPage({ params }: PageProps) {
  // 98 Vendor-Logos laden von google.com/s2/favicons (301 → t1.gstatic.com) —
  // Preconnect spart DNS+TLS für beide Origins vor dem ersten Icon-Fetch.
  ReactDOM.preconnect('https://www.google.com')
  ReactDOM.preconnect('https://t1.gstatic.com')

  const { lang, slug } = await params
  const p = await getProductDetail(slug, lang)
  if (!p) {
    const redirectTo = await resolveSlugRedirect('ranking', slug)
    if (redirectTo && redirectTo !== slug) {
      permanentRedirect(`/${lang}/rankings/${redirectTo}`)
    }
    notFound()
  }
  const companyVendor = canonicalVendor(p.vendor)          // aws/amazon-web-services → amazon
  const companyName = vendorDisplayName(p.vendor)          // → „Amazon"
  // Börsennotierte (Ticker) → Stock-Synthszr hat Vorrang; Premarket (glitch.green) NUR
  // für nicht-börsennotierte (private) Vendors. Umgekehrt matchte die glitch-Volltext-
  // suche kurze Namen falsch (z.B. 'meta' → 'KoBold Metals') und verfälschte die Firma.
  const [translations, vendorStock] = await Promise.all([
    getTranslations(lang as LanguageCode),
    getVendorStockSynthszr(companyVendor, lang),
  ])
  const vendorSyn = vendorStock ? null : await getVendorSynthesis(companyVendor)
  const t = (key: string) => translations[key] ?? key

  // Kein aggregateRating/offers: Momentum-Score ist kein Review — erfundene
  // Rating-Markups riskieren Manual Actions.
  const productUrl = `${SITE_URL}/${lang}/rankings/${p.slug}`
  const productLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: p.canonicalName,
    mainEntityOfPage: productUrl,
    url: productUrl,
    inLanguage: lang,
    ...(p.description ? { description: p.description } : {}),
    ...(p.version ? { softwareVersion: p.version } : {}),
    ...(p.releasedAt ? { datePublished: p.releasedAt } : {}),
    ...(p.lastSeen ? { dateModified: p.lastSeen } : {}),
    ...(p.category ? { applicationCategory: p.category.name } : {}),
    ...(p.features.length > 0 ? { featureList: p.features.map((f) => `${f.dimension}: ${f.value}`) } : {}),
    publisher: {
      '@type': 'Organization',
      name: companyName,
      url: `${SITE_URL}${getCompanyHref(companyVendor, lang)}`,
    },
  }
  const crumbs = [
    { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${lang}` },
    { '@type': 'ListItem', position: 2, name: 'Synthszr Charts', item: `${SITE_URL}/${lang}/rankings` },
    ...(p.category
      ? [{ '@type': 'ListItem', position: 3, name: p.category.name, item: `${SITE_URL}/${lang}/rankings?category=${p.category.slug}` }]
      : []),
  ]
  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [...crumbs, { '@type': 'ListItem', position: crumbs.length + 1, name: p.canonicalName }],
  }

  return (
    <>
    <main className="max-w-3xl mx-auto px-4 py-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(productLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }} />
      <Suspense fallback={null}>
        <BloomLanguageSwitcher currentLocale={lang as LanguageCode} />
      </Suspense>
      <RankingsBanner />
      {/* Feste Mintflaeche, also feste dunkle Schrift — text-foreground waere im
          Dunkelmodus weiss auf Mint gewesen. */}
      <nav className="flex items-center gap-1.5 text-sm text-black/80 mb-8 flex-wrap rounded-xl bg-[#75fbbd] px-3 py-2">
        <Link href={`/${lang}/rankings`} className="hover:text-black">{t('rankings.breadcrumb_all')}</Link>
        {p.category && (
          <>
            <span className="text-black/50">›</span>
            <Link href={`/${lang}/rankings?category=${p.category.slug}`} className="hover:text-black">{translations[`rankings.cat.${p.category.slug}`] ?? p.category.name}</Link>
          </>
        )}
        <span className="text-black/50">›</span>
        <span className="text-black font-medium truncate">{p.canonicalName}</span>
      </nav>

      <header className="mb-4 flex items-start gap-3">
        <VendorAvatar vendor={companyVendor} size={44} />
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{p.canonicalName}</h1>
            {p.rank && (
              p.category ? (
                <Link href={`/${lang}/rankings?category=${p.category.slug}`} className="text-xs font-semibold px-2 py-0.5 rounded bg-[#00785a] text-white whitespace-nowrap hover:bg-[#00674d] transition-colors">
                  #{p.rank} {t('rankings.rank_in')} {translations[`rankings.cat.${p.category.slug}`] ?? p.category.name}
                </Link>
              ) : (
                <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[#00785a] text-white whitespace-nowrap">#{p.rank}</span>
              )
            )}
          </div>
          <p className="text-muted-foreground text-xs mt-0.5">
            <Link href={getCompanyHref(companyVendor, lang)} className="hover:underline">{companyName}</Link>
            {p.version && <> · v{p.version}</>}
            {p.qualifier && <> · {p.qualifier}</>}
            {p.releasedAt && <> · {t('rankings.since')} {p.releasedAt}</>}
            {' · '}{p.mentionCount}× · {t('rankings.last_seen')} {fmtDate(p.lastSeen, lang)}
          </p>
        </div>
        <div className="ml-auto shrink-0 flex items-start gap-2">
          <PinButton slug={p.slug} />
          <div className="text-right">
            <div className="text-3xl font-bold leading-none tabular-nums">{p.score ?? '—'}</div>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground/70">{t('rankings.momentum')}</div>
          </div>
        </div>
      </header>

      {/* Produktbeschreibung (aus Web-Research) */}
      {p.description && (
        <p className="text-[15px] text-foreground leading-relaxed mb-6">{p.description}</p>
      )}

      {/* Momentum-Verlauf */}
      <div className="rounded-xl border border-border p-3 mb-6">
        <SingleMomentumChart points={p.history} height={120} />
      </div>

      {/* Sentiment */}
      {p.sentiment && (
        <div className="mb-6">
          <h2 className="text-lg font-semibold mb-2">{lang === 'de' ? 'Tonalität' : 'Sentiment'}</h2>
          <span className={`inline-block px-3 py-1 rounded-full text-sm font-semibold ${sentimentClass(p.sentiment.score)}`}>
            {p.sentiment.label}
            {p.sentiment.score != null && <span className="opacity-70"> · {p.sentiment.score > 0 ? '+' : ''}{p.sentiment.score.toFixed(2)}</span>}
          </span>
        </div>
      )}

      {/* Features */}
      {p.features.length > 0 && (
        <div className="mb-8">
          <h2 className="text-lg font-semibold mb-3">{t('rankings.features')}</h2>
          <table className="w-full border border-border rounded-xl overflow-hidden text-sm">
            <tbody>
              {p.features.map((f, i) => (
                <tr key={i} className={i % 2 ? 'bg-secondary/60' : ''}>
                  <td className="w-48 align-top px-3 py-2 text-muted-foreground border-r border-border">{f.dimension}</td>
                  <td className="px-3 py-2 font-medium">{f.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {p.category && (
        <RelatedProducts
          lang={lang}
          categorySlug={p.category.slug}
          categoryName={translations[`rankings.cat.${p.category.slug}`] ?? p.category.name}
          excludeSlug={p.slug}
          currentName={p.canonicalName}
          heading={t('rankings.related')}
        />
      )}

      {/* Belege */}
      <h2 className="text-lg font-semibold mb-3">{t('rankings.evidence')} ({p.mentions.length})</h2>
      <MentionList mentions={p.mentions} />

      {vendorSyn && <PremarketSynthesisBlock company={vendorSyn.company} synthesis={vendorSyn.synthesis} locale={lang} />}
      {vendorStock && <StockSynthesisBlock company={vendorStock.company} companyKey={vendorStock.companyKey} initial={vendorStock.data} createdAt={vendorStock.createdAt} stale={vendorStock.stale} locale={lang} />}

      <footer className="mt-10 text-xs text-muted-foreground/70 border-t pt-4">
        {t('rankings.footer_product')}
      </footer>
      <PinBar lang={lang} />
    </main>
    <SiteFooter locale={lang} />
    </>
  )
}
