import { createAdminClient } from '@/lib/supabase/admin'
import { getCategoryCappedProductsShared, getActiveCategories } from '@/lib/rankings/leaderboard'
import { toDisplayScore } from '@/lib/rankings/score'
import { getAllCanonicalStocks, getCanonicalStockPath } from '@/lib/stock-synthszr/slug'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import { SITE_URL } from '@/lib/seo/site'
import { AUTHOR } from '@/lib/data/author'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'

export const revalidate = 3600

export async function GET() {
  const supabase = createAdminClient()

  const [{ data: latestPosts }, { data: stockCacheRows }, cappedProducts, categories] = await Promise.all([
    supabase
      .from('generated_posts')
      .select('id, title, slug, excerpt, created_at')
      .eq('status', 'published')
      .order('created_at', { ascending: false })
      .limit(15),
    supabase
      .from('stock_synthszr_cache')
      .select('company, created_at, data')
      .in('currency', ['EUR', 'USD', 'GBP', 'CHF'])
      .order('created_at', { ascending: false })
      .limit(400),
    getCategoryCappedProductsShared(50, false),
    getActiveCategories(),
  ])

  const enPostsById = new Map<string, { title: string; slug: string; excerpt: string | null }>()
  if (latestPosts && latestPosts.length > 0) {
    const { data: translations } = await supabase
      .from('content_translations')
      .select('generated_post_id, title, slug, excerpt')
      .eq('language_code', 'en')
      .eq('translation_status', 'completed')
      .in('generated_post_id', latestPosts.map((p) => p.id))
    for (const tr of translations ?? []) {
      if (tr.generated_post_id && tr.slug) {
        enPostsById.set(tr.generated_post_id, {
          title: tr.title,
          slug: tr.slug,
          excerpt: tr.excerpt,
        })
      }
    }
  }

  const latestRatingByCompany = new Map<string, { rating: string; rationale: string; createdAt: string | null }>()
  for (const row of stockCacheRows ?? []) {
    const key = (row.company as string | null)?.toLowerCase()
    if (!key || latestRatingByCompany.has(key)) continue
    const data = row.data as StockSynthszrResult | null
    const rating = data?.final_recommendation?.rating
    if (!rating) continue
    latestRatingByCompany.set(key, {
      rating,
      rationale: (data?.final_recommendation?.rationale ?? '').replace(/\s+/g, ' ').slice(0, 180),
      createdAt: (row.created_at as string | null) ?? null,
    })
  }

  const categoryNames = new Map(categories.map((c) => [c.slug, c.name]))
  const lines: string[] = [
    '# Synthszr — Full Machine-Readable Context',
    '',
    `> Source: ${SITE_URL} | Publisher: ${AUTHOR.name} (${SITE_URL}/en/author/${AUTHOR.slug})`,
    `> Summary file: ${SITE_URL}/llms.txt | Content negotiation: Accept: text/markdown on canonical HTML URLs`,
    '',
    '## Latest Daily AI-News Syntheses',
    '',
  ]

  for (const post of latestPosts ?? []) {
    const en = enPostsById.get(post.id)
    const date = post.created_at ? post.created_at.slice(0, 10) : ''
    if (en) {
      lines.push(`- [${date}] **${en.title}** — EN: ${SITE_URL}/en/posts/${en.slug} | DE: ${SITE_URL}/de/posts/${post.slug}`)
    } else {
      lines.push(`- [${date}] **${post.title}** — DE: ${SITE_URL}/de/posts/${post.slug}`)
    }
  }

  lines.push(
    '',
    '## Top AI Products by Momentum (Synthszr Charts)',
    '',
    `Full interactive leaderboard: ${SITE_URL}/en/rankings · Monthly Momentum Map: ${SITE_URL}/en/rankings/poster`,
    '',
    '| Rank | Product | Vendor | Category | Score | URL |',
    '|---|---|---|---|---|---|',
  )

  for (const p of cappedProducts.slice(0, 40)) {
    const score = toDisplayScore(p.momentum, p.categoryMax)
    const cat = p.primaryCategory ? categoryNames.get(p.primaryCategory) ?? p.primaryCategory : '—'
    lines.push(`| ${p.catRank} | ${p.canonicalName} | ${p.vendor} | ${cat} | ${score} | ${SITE_URL}/en/rankings/${p.slug} |`)
  }

  lines.push(
    '',
    '## Current Public Equity Synthszr Votes (Synthszr Stocks)',
    '',
    `Full stock screener: ${SITE_URL}/en/stocks · Premarket companies: ${SITE_URL}/en/companies`,
    '',
  )

  for (const stock of getAllCanonicalStocks()) {
    const info = latestRatingByCompany.get(stock.company.toLowerCase())
    if (!info) continue
    const ids = getStockIdentifiers(stock.symbol, stock.exchange)
    const isinPart = ids.isin ? ` · ISIN ${ids.isin}` : ''
    lines.push(
      `- **${stock.company} (${ids.primaryTicker}${isinPart}) — ${info.rating}**: ${info.rationale} (${SITE_URL}/en${getCanonicalStockPath(stock)})`
    )
  }

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  })
}
