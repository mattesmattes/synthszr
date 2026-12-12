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
