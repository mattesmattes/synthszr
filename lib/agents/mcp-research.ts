import { createAdminClient } from '@/lib/supabase/admin'
import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import { resolveStockParam, getCanonicalStockPath, getCanonicalStockByCompany } from '@/lib/stock-synthszr/slug'
import { getVendorStockSynthszr } from '@/lib/rankings/vendor-stock-synthesis'
import { getVendorSynthesis } from '@/lib/rankings/vendor-synthesis'
import { getRankedProducts } from '@/lib/rankings/leaderboard'
import { getProductDetail } from '@/lib/rankings/product-detail'
import { namespacesForCompany } from '@/lib/rankings/vendor-canonical'
import { getRecentPostsForCompany } from '@/lib/companies/recent-posts'
import { getGlossaryTerm } from '@/lib/glossary/detail'
import { getPublishedTermListShared } from '@/lib/glossary/terms'
import { resolveSlugRedirect } from '@/lib/seo/slug-redirects'
import { SITE_URL } from '@/lib/seo/site'

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase()
}

function resolvePremarketSlug(query: string): { slug: string; name: string } | null {
  const q = normalizeQuery(query)
  if (!q) return null
  for (const [name, slug] of Object.entries(KNOWN_PREMARKET_COMPANIES)) {
    if (slug.toLowerCase() === q || name.toLowerCase() === q) {
      return { slug: slug.toLowerCase(), name }
    }
  }
  return { slug: q.replace(/\s+/g, '-'), name: query.trim() }
}

function resolvePublicCompanyQuery(query: string) {
  const direct = resolveStockParam(query)
  if (direct) return direct
  const q = normalizeQuery(query)
  const knownSlug = Object.entries(KNOWN_COMPANIES).find(([k]) => k.toLowerCase() === q)?.[1]
  if (knownSlug) {
    return getCanonicalStockByCompany(knownSlug) ?? resolveStockParam(knownSlug)
  }
  return null
}

export async function mcpGetStockRating(args: { query: string; lang?: string }) {
  const seoLocale = args.lang === 'en' ? 'en' : 'de'
  const resolved = resolvePublicCompanyQuery(args.query)
  if (!resolved) {
    return { error: 'stock_not_found', query: args.query }
  }

  const [stock, ids] = await Promise.all([
    getVendorStockSynthszr(resolved.company, seoLocale),
    Promise.resolve(getStockIdentifiers(resolved.symbol, resolved.exchange)),
  ])
  if (!stock) {
    return { error: 'stock_not_found', query: args.query }
  }

  const canonicalUrl = `${SITE_URL}/${seoLocale}${getCanonicalStockPath(resolved)}`
  return {
    company: stock.company,
    companyKey: stock.companyKey,
    symbol: ids.primaryTicker,
    exchange: resolved.exchange,
    adr: ids.adr,
    altTickers: ids.altTickers,
    isin: ids.isin,
    rating: stock.data?.final_recommendation?.rating ?? null,
    rationale: stock.data?.final_recommendation?.rationale ?? null,
    executive_summary: stock.data?.executive_summary ?? null,
    key_takeaways: stock.data?.key_takeaways ?? [],
    action_ideas: stock.data?.action_ideas ?? [],
    contrarian_insights: stock.data?.contrarian_insights ?? [],
    sources: stock.data?.sources ?? [],
    updatedAt: stock.createdAt,
    canonicalUrl,
  }
}

export async function mcpGetCompanyProfile(args: { query: string; lang?: string }) {
  const seoLocale = args.lang === 'en' ? 'en' : 'de'
  const supabase = createAdminClient()
  const publicStock = resolvePublicCompanyQuery(args.query)

  if (publicStock) {
    const namespaces = namespacesForCompany(publicStock.company)
    const [stock, allProducts, recentPosts] = await Promise.all([
      getVendorStockSynthszr(publicStock.company, seoLocale),
      getRankedProducts({ limit: 500, minMentions: 1, includeHistory: false }),
      getRecentPostsForCompany(supabase, publicStock.company, 5, seoLocale),
    ])
    const topProducts = allProducts
      .filter((p) => namespaces.includes(p.vendor.toLowerCase()))
      .slice(0, 5)
      .map((p) => ({
        name: p.canonicalName,
        slug: p.slug,
        score: p.score,
        trend: p.trend,
        url: `${SITE_URL}/${seoLocale}/rankings/${p.slug}`,
      }))

    return {
      type: 'public' as const,
      company: stock?.company ?? publicStock.company,
      symbol: publicStock.symbol,
      exchange: publicStock.exchange,
      rating: stock?.data?.final_recommendation?.rating ?? null,
      rationale: stock?.data?.final_recommendation?.rationale ?? null,
      executive_summary: stock?.data?.executive_summary ?? null,
      topProducts,
      recentArticles: recentPosts.map((p) => ({
        title: p.title,
        date: p.createdAt,
        url: `${SITE_URL}/${seoLocale}/posts/${p.slug}`,
      })),
      canonicalUrl: `${SITE_URL}/${seoLocale}${getCanonicalStockPath(publicStock)}`,
    }
  }

  const premarket = resolvePremarketSlug(args.query)
  if (!premarket) return { error: 'company_not_found', query: args.query }

  const [syn, recentPosts, allProducts] = await Promise.all([
    getVendorSynthesis(premarket.slug),
    getRecentPostsForCompany(supabase, premarket.slug, 5, seoLocale),
    getRankedProducts({ limit: 500, minMentions: 1, includeHistory: false }),
  ])
  const namespaces = namespacesForCompany(premarket.slug)
  const topProducts = allProducts
    .filter((p) => namespaces.includes(p.vendor.toLowerCase()))
    .slice(0, 5)
    .map((p) => ({
      name: p.canonicalName,
      slug: p.slug,
      score: p.score,
      trend: p.trend,
      url: `${SITE_URL}/${seoLocale}/rankings/${p.slug}`,
    }))

  if (!syn && recentPosts.length === 0 && topProducts.length === 0) {
    return { error: 'company_not_found', query: args.query }
  }

  return {
    type: 'premarket' as const,
    company: syn?.company ?? premarket.name,
    slug: premarket.slug,
    rating: syn?.synthesis.rating ?? null,
    rationale: syn?.synthesis.rationale ?? null,
    keyTakeaways: syn?.synthesis.keyTakeaways ?? [],
    contrarianInsights: syn?.synthesis.contrarianInsights ?? [],
    sources: syn?.synthesis.sources ?? [],
    topProducts,
    recentArticles: recentPosts.map((p) => ({
      title: p.title,
      date: p.createdAt,
      url: `${SITE_URL}/${seoLocale}/posts/${p.slug}`,
    })),
    canonicalUrl: `${SITE_URL}/${seoLocale}/companies/${encodeURIComponent(premarket.slug)}`,
  }
}

export async function mcpGetAiRankings(args: {
  category?: string
  productSlug?: string
  limit?: number
  lang?: string
}) {
  const seoLocale = args.lang === 'en' ? 'en' : 'de'

  if (args.productSlug?.trim()) {
    let targetSlug = args.productSlug.trim().toLowerCase()
    let detail = await getProductDetail(targetSlug, seoLocale)
    if (!detail) {
      const redirected = await resolveSlugRedirect('ranking', targetSlug)
      if (redirected) {
        targetSlug = redirected
        detail = await getProductDetail(targetSlug, seoLocale)
      }
    }
    if (!detail) {
      return { error: 'product_not_found', productSlug: args.productSlug }
    }
    return {
      slug: detail.slug,
      canonicalName: detail.canonicalName,
      vendor: detail.vendor,
      category: detail.category,
      rank: detail.rank,
      score: detail.score,
      mentionCount: detail.mentionCount,
      releasedAt: detail.releasedAt,
      lastSeen: detail.lastSeen,
      description: detail.description,
      sentiment: detail.sentiment,
      features: detail.features,
      evidence: detail.mentions.slice(0, 5).map((m) => ({
        date: m.mentionDate,
        sourceTitle: m.sourceTitle,
        sourceMedium: m.sourceMedium,
        sourceUrl: m.sourceUrl,
        excerpt: m.excerpt,
      })),
      canonicalUrl: `${SITE_URL}/${seoLocale}/rankings/${detail.slug}`,
    }
  }

  const limit = Math.max(1, Math.min(25, Math.floor(args.limit ?? 10)))
  const items = await getRankedProducts({
    category: args.category?.trim() || undefined,
    limit,
    minMentions: 2,
    includeHistory: false,
  })

  return {
    category: args.category?.trim() || 'all',
    items: items.map((p) => ({
      rank: p.rank,
      canonicalName: p.canonicalName,
      vendor: p.vendor,
      slug: p.slug,
      score: p.score,
      trend: p.trend,
      mentionCount: p.mentionCount,
      canonicalUrl: `${SITE_URL}/${seoLocale}/rankings/${p.slug}`,
    })),
    canonicalUrl: args.category?.trim()
      ? `${SITE_URL}/${seoLocale}/rankings?category=${encodeURIComponent(args.category.trim())}`
      : `${SITE_URL}/${seoLocale}/rankings`,
  }
}

export async function mcpLookupGlossary(args: { slug?: string; query?: string; lang?: string }) {
  const seoLocale = args.lang === 'en' ? 'en' : 'de'

  if (args.slug?.trim()) {
    let targetSlug = args.slug.trim().toLowerCase()
    let term = await getGlossaryTerm(targetSlug, seoLocale)
    if (!term) {
      const redirected = await resolveSlugRedirect('glossary', targetSlug)
      if (redirected) {
        targetSlug = redirected
        term = await getGlossaryTerm(targetSlug, seoLocale)
      }
    }
    if (!term) return { error: 'term_not_found', slug: args.slug }
    return {
      slug: term.slug,
      canonicalName: term.canonicalName,
      aliases: term.aliases,
      summary: term.summary,
      relatedTerms: term.relatedTerms.map((r) => ({
        slug: r.slug,
        canonicalName: r.canonicalName,
        url: `${SITE_URL}/${seoLocale}/glossary/${r.slug}`,
      })),
      products: term.products,
      canonicalUrl: `${SITE_URL}/${seoLocale}/glossary/${term.slug}`,
    }
  }

  const q = normalizeQuery(args.query ?? '')
  if (!q) return { error: 'slug_or_query_required' }

  const terms = await getPublishedTermListShared(seoLocale, { includeSummary: true })
  const scored: Array<{ term: (typeof terms)[number]; weight: number }> = []
  for (const t of terms) {
    const name = t.canonicalName.toLowerCase()
    const slug = t.slug.toLowerCase()
    if (name === q || slug === q) scored.push({ term: t, weight: 3 })
    else if (name.startsWith(q) || slug.startsWith(q)) scored.push({ term: t, weight: 2 })
    else if (name.includes(q) || slug.includes(q)) scored.push({ term: t, weight: 1 })
  }
  scored.sort((a, b) => b.weight - a.weight || a.term.canonicalName.localeCompare(b.term.canonicalName))

  return {
    query: args.query,
    matches: scored.slice(0, 5).map(({ term }) => ({
      slug: term.slug,
      canonicalName: term.canonicalName,
      summary: term.summary ?? null,
      canonicalUrl: `${SITE_URL}/${seoLocale}/glossary/${term.slug}`,
    })),
  }
}
