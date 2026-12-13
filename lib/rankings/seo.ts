import { shortenForMeta } from '@/lib/seo/meta-description'
import type { LanguageCode } from '@/lib/types'

/**
 * Entscheidet, ob eine AI-Produktseite im Google-Index landen soll.
 * - `unknown-*` Produkte (ungeklärter Vendor) brauchen starke Evidenz (>=5 Mentions + >=2 Features).
 * - Reguläre Produkte brauchen >=3 Mentions, oder >=2 Mentions mit Substanz (>=2 Features oder Beschreibung).
 * Seiten unterhalb der Schwelle erhalten `noindex, follow`, sodass interne Links weiter fließen.
 */
export function isIndexableRankingProduct(p: {
  slug: string
  mentionCount: number
  featuresCount?: number
  hasDescription?: boolean
}): boolean {
  const features = p.featuresCount ?? 0
  if (p.slug.startsWith('unknown-')) {
    return p.mentionCount >= 5 && features >= 2
  }
  return p.mentionCount >= 3 || (p.mentionCount >= 2 && (features >= 2 || Boolean(p.hasDescription)))
}

function extractPriceSnippet(features: Array<{ dimension: string; value: string }>): string | null {
  const match = features.find((f) => /preis|price|pricing|kosten/i.test(f.dimension))
  if (!match?.value) return null
  const clean = match.value.replace(/\s+/g, ' ').trim()
  if (!clean) return null
  return clean.length > 36 ? `${clean.slice(0, 35).trimEnd()}…` : clean
}

export function buildProductSeoMeta(
  p: {
    canonicalName: string
    vendorName: string
    score: number | null
    mentionCount: number
    description: string | null
    categoryName: string | null
    features: Array<{ dimension: string; value: string }>
  },
  locale: LanguageCode,
): { title: string; description: string } {
  const priceText = extractPriceSnippet(p.features)
  const scoreDisplay = p.score != null ? `${p.score}/100` : '–'

  if (locale === 'de') {
    const title =
      p.score != null
        ? `${p.canonicalName} (${p.vendorName}): Score ${p.score}/100 & Daten | Synthszr`
        : `${p.canonicalName} (${p.vendorName}): AI-Ranking & Daten | Synthszr`

    const rawDesc = p.description
      ? `${shortenForMeta(p.description, 95)} Score ${scoreDisplay} (${p.mentionCount} Quellen${priceText ? `, ${priceText}` : ''}).`
      : `${p.canonicalName} von ${p.vendorName}${p.categoryName ? ` (${p.categoryName})` : ''}: Momentum-Score ${scoreDisplay} aus ${p.mentionCount} Tech-Quellen${priceText ? ` · ${priceText}` : ''}.`

    return { title, description: shortenForMeta(rawDesc, 155) }
  }

  const title =
    p.score != null
      ? `${p.canonicalName} (${p.vendorName}): Score ${p.score}/100, Specs & Momentum | Synthszr`
      : `${p.canonicalName} (${p.vendorName}): AI Product Momentum & Specs | Synthszr`

  const rawDesc = p.description
    ? `${shortenForMeta(p.description, 95)} Score ${scoreDisplay} (${p.mentionCount} sources${priceText ? `, ${priceText}` : ''}).`
    : `${p.canonicalName} by ${p.vendorName}${p.categoryName ? ` (${p.categoryName})` : ''}: Momentum Score ${scoreDisplay} from ${p.mentionCount} tech sources${priceText ? ` · ${priceText}` : ''}.`

  return { title, description: shortenForMeta(rawDesc, 155) }
}
