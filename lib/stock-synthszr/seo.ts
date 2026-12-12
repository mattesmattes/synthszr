import { AUTHOR } from '@/lib/data/author'
import { SITE_URL } from '@/lib/seo/site'
import { cleanMetaDescription } from '@/lib/i18n/metadata'
import type { ResolvedStockIdentifiers } from '@/lib/data/stock-identifiers'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'
import type { LanguageCode } from '@/lib/types'

function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatAnalysisDate(iso: string | null | undefined, locale: LanguageCode): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  if (locale === 'de') {
    const dd = String(date.getUTCDate()).padStart(2, '0')
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0')
    const yyyy = date.getUTCFullYear()
    return `${dd}.${mm}.${yyyy}`
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

/**
 * SEO-Titel für Unternehmensanalysen: nennt neben dem Firmennamen den vollständigen
 * Börsenticker inkl. Suffix und bei internationalen Titeln den ADR/Dual-Listing-Ticker.
 */
export function buildStockSeoTitle(input: {
  name: string
  identifiers: ResolvedStockIdentifiers
  locale: LanguageCode
}): string {
  const { name, identifiers, locale } = input
  return locale === 'de'
    ? `${name} (${identifiers.titleTickerLabel}) — Aktienanalyse | Synthszr Stocks`
    : `${name} (${identifiers.titleTickerLabel}) — Stock Analysis | Synthszr Stocks`
}

/**
 * Dynamische Meta-Description aus Rating, Analysedatum und zentraler These
 * (statt generischem Template-Text). Fällt sauber zurück, wenn noch kein Cache existiert.
 */
export function buildStockMetaDescription(input: {
  name: string
  identifiers: ResolvedStockIdentifiers
  data: StockSynthszrResult | null
  createdAt: string | null
  locale: LanguageCode
}): string {
  const { name, identifiers, data, createdAt, locale } = input
  const dateLabel = formatAnalysisDate(createdAt ?? data?.created_at, locale)
  const isinSuffix = identifiers.isin ? `, ISIN ${identifiers.isin}` : ''

  if (data) {
    const rating = data.final_recommendation?.rating
    const thesisRaw =
      data.final_recommendation?.rationale?.trim() ||
      data.executive_summary?.trim() ||
      data.key_takeaways?.[0]?.trim() ||
      ''
    const thesis = thesisRaw ? stripMarkdown(thesisRaw) : ''

    const ratingPart = rating
      ? dateLabel
        ? `Rating: ${rating} (${dateLabel})`
        : `Rating: ${rating}`
      : dateLabel
        ? (locale === 'de' ? `Stand ${dateLabel}` : `As of ${dateLabel}`)
        : ''

    if (ratingPart && thesis) {
      return cleanMetaDescription(
        `${name} (${identifiers.titleTickerLabel}): ${ratingPart}. ${thesis}`,
        158,
      )
    }
    if (thesis) {
      return cleanMetaDescription(
        `${name} (${identifiers.titleTickerLabel}${isinSuffix}): ${thesis}`,
        158,
      )
    }
    if (ratingPart) {
      return cleanMetaDescription(
        locale === 'de'
          ? `${name} (${identifiers.titleTickerLabel}${isinSuffix}) — ${ratingPart}. KI-gestützte Aktienanalyse auf Synthszr Stocks.`
          : `${name} (${identifiers.titleTickerLabel}${isinSuffix}) — ${ratingPart}. AI-assisted stock analysis on Synthszr Stocks.`,
        158,
      )
    }
  }

  return cleanMetaDescription(
    locale === 'de'
      ? `Aktienanalyse zu ${name} (${identifiers.titleTickerLabel}${isinSuffix}): Rating, zentrale These, Handlungsideen und Gegenargumente.`
      : `Stock analysis of ${name} (${identifiers.titleTickerLabel}${isinSuffix}): rating, core thesis, action ideas and counterarguments.`,
    158,
  )
}

/**
 * Strukturierte Daten (JSON-LD) inkl. Börsenticker, ADR/Dual-Listings und ISIN.
 */
export function buildStockJsonLd(input: {
  name: string
  identifiers: ResolvedStockIdentifiers
  canonicalUrl: string
}): Record<string, unknown> {
  const { name, identifiers, canonicalUrl } = input
  const extraIdentifiers: Array<Record<string, string>> = []

  if (identifiers.isin) {
    extraIdentifiers.push({
      '@type': 'PropertyValue',
      propertyID: 'ISIN',
      value: identifiers.isin,
    })
  }
  for (const ticker of identifiers.allTickers) {
    extraIdentifiers.push({
      '@type': 'PropertyValue',
      propertyID: 'tickerSymbol',
      value: ticker,
    })
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'Corporation',
    name,
    tickerSymbol: identifiers.primaryTicker,
    ...(identifiers.allTickers.length > 1
      ? { alternateName: identifiers.allTickers.filter((t) => t !== identifiers.primaryTicker) }
      : {}),
    ...(extraIdentifiers.length > 0 ? { identifier: extraIdentifiers } : {}),
    url: canonicalUrl,
  }
}

/**
 * Vollständiges Schema-Markup für `/[lang]/stocks/[ticker]`:
 * `AnalysisNewsArticle` (mit `about: Corporation`, `author`, `publisher`, `citation`)
 * plus `BreadcrumbList` passend zur sichtbaren Navigation.
 */
export function buildStockPageJsonLd(input: {
  name: string
  identifiers: ResolvedStockIdentifiers
  canonicalUrl: string
  locale: LanguageCode
  data: StockSynthszrResult | null
  createdAt: string | null
}): Array<Record<string, unknown>> {
  const { name, identifiers, canonicalUrl, locale, data, createdAt } = input
  const corporation = buildStockJsonLd({ name, identifiers, canonicalUrl })
  const description = buildStockMetaDescription({
    name,
    identifiers,
    data,
    createdAt,
    locale,
  })
  const citations = (data?.sources || [])
    .filter((src): src is string => typeof src === 'string' && src.trim().length > 0)
    .slice(0, 12)
    .map((src) => (src.startsWith('http') ? src : `https://${src}`))

  const articleLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'AnalysisNewsArticle',
    headline: buildStockSeoTitle({ name, identifiers, locale }),
    description,
    mainEntityOfPage: canonicalUrl,
    url: canonicalUrl,
    inLanguage: locale,
    isAccessibleForFree: true,
    ...(createdAt ? { datePublished: createdAt, dateModified: createdAt } : {}),
    author: {
      '@type': 'Person',
      name: AUTHOR.name,
      url: `${SITE_URL}/${locale}/author/${AUTHOR.slug}`,
      sameAs: [AUTHOR.linkedin],
    },
    publisher: {
      '@id': `${SITE_URL}/#organization`,
      '@type': 'Organization',
      name: 'Synthszr',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/apple-touch-icon.png` },
    },
    about: corporation,
    ...(citations.length > 0 ? { citation: citations } : {}),
  }

  const breadcrumbLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Synthszr', item: `${SITE_URL}/${locale}` },
      { '@type': 'ListItem', position: 2, name: 'Stocks', item: `${SITE_URL}/${locale}/stocks` },
      { '@type': 'ListItem', position: 3, name },
    ],
  }

  return [articleLd, breadcrumbLd]
}
