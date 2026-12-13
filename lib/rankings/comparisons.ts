import { unstable_cache } from 'next/cache'
import { getCategoryCappedProductsShared } from '@/lib/rankings/leaderboard'

export const DIM_ALIAS: Record<string, string> = {
  'Preis pro 1M Token': 'Preis',
  'Preis pro 1M Tokens': 'Preis',
  'Price per 1M Tokens': 'Price',
  'Price per 1M Token': 'Price',
}

export function canonDim(d: string): string {
  return DIM_ALIAS[d] ?? d
}

const SLUG_PART_RE = /^[a-z0-9-]+$/

export function canonicalComparisonSlug(slugA: string, slugB: string): string {
  const [a, b] = [slugA.trim().toLowerCase(), slugB.trim().toLowerCase()].sort()
  return `${a}-vs-${b}`
}

export function parseComparisonParam(
  pair: string,
): { slugA: string; slugB: string; isCanonical: boolean } | null {
  const trimmed = pair.trim().toLowerCase()
  const parts = trimmed.split('-vs-')
  if (parts.length !== 2) return null
  const [slugA, slugB] = parts
  if (!slugA || !slugB || slugA === slugB) return null
  if (!SLUG_PART_RE.test(slugA) || !SLUG_PART_RE.test(slugB)) return null
  const canonical = canonicalComparisonSlug(slugA, slugB)
  return {
    slugA,
    slugB,
    isCanonical: trimmed === canonical,
  }
}

export interface CuratedComparisonPair {
  pairSlug: string
  slugA: string
  slugB: string
  nameA: string
  nameB: string
  categorySlug: string
  combinedMomentum: number
}

async function computeCuratedComparisonPairs(): Promise<CuratedComparisonPair[]> {
  const products = await getCategoryCappedProductsShared(50, false)
  const byCategory = new Map<string, typeof products>()

  for (const p of products) {
    if (!p.primaryCategory) continue
    if (p.slug.startsWith('unknown-') || p.mentionCount < 3) continue
    const list = byCategory.get(p.primaryCategory) ?? []
    if (list.length < 4) {
      list.push(p)
      byCategory.set(p.primaryCategory, list)
    }
  }

  const pairs = new Map<string, CuratedComparisonPair>()
  for (const [cat, list] of byCategory) {
    if (list.length < 2) continue
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const first = list[i]
        const second = list[j]
        const pairSlug = canonicalComparisonSlug(first.slug, second.slug)
        if (pairs.has(pairSlug)) continue
        const [a, b] = first.slug <= second.slug ? [first, second] : [second, first]
        pairs.set(pairSlug, {
          pairSlug,
          slugA: a.slug,
          slugB: b.slug,
          nameA: a.canonicalName,
          nameB: b.canonicalName,
          categorySlug: cat,
          combinedMomentum: Math.round((a.momentum + b.momentum) * 10) / 10,
        })
      }
    }
  }

  return [...pairs.values()]
    .sort((x, y) => y.combinedMomentum - x.combinedMomentum || x.pairSlug.localeCompare(y.pairSlug))
    .slice(0, 100)
}

const getCuratedComparisonPairsCached = unstable_cache(
  () => computeCuratedComparisonPairs(),
  ['rankings-curated-comparisons-v1'],
  { revalidate: 21600, tags: ['rankings'] },
)

export async function getCuratedComparisonPairs(): Promise<CuratedComparisonPair[]> {
  return getCuratedComparisonPairsCached()
}

export async function isCuratedComparisonPair(pairSlug: string): Promise<boolean> {
  const pairs = await getCuratedComparisonPairs()
  return pairs.some((p) => p.pairSlug === pairSlug)
}
