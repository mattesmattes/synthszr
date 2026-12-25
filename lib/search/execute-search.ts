import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { KNOWN_COMPANIES, KNOWN_PREMARKET_COMPANIES } from '@/lib/data/companies'
import { getCategoryCappedProductsShared } from '@/lib/rankings/leaderboard'
import { embedQuery } from '@/lib/search/embeddings'
import { rerankPostHits } from '@/lib/search/rerank'
import { searchPublishedTerms, type GlossarySearchHit } from '@/lib/glossary/terms'
import { checkRateLimit, rateLimiters } from '@/lib/rate-limit'
import { PUBLIC_LOCALES } from '@/lib/i18n/config'

const ALLOWED_SEARCH_LOCALES = new Set<string>(PUBLIC_LOCALES)

export const MAX_SEARCH_QUERY_LEN = 200
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000
const MAX_SEARCH_CACHE_ENTRIES = 500
const searchAiGlobalLimiter = rateLimiters.searchAiGlobal()
const searchResultCache = new Map<string, { value: SearchResultData; expiresAt: number }>()

export function _resetSearchCache(): void {
  searchResultCache.clear()
}

function getCachedSearchResult(key: string): SearchResultData | null {
  const entry = searchResultCache.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    searchResultCache.delete(key)
    return null
  }
  return entry.value
}

function setCachedSearchResult(key: string, value: SearchResultData): void {
  const now = Date.now()
  if (searchResultCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
    for (const [k, v] of searchResultCache) {
      if (v.expiresAt <= now) searchResultCache.delete(k)
      if (searchResultCache.size < MAX_SEARCH_CACHE_ENTRIES) break
    }
    if (searchResultCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
      const oldestKey = searchResultCache.keys().next().value
      if (oldestKey !== undefined) searchResultCache.delete(oldestKey)
    }
  }
  searchResultCache.set(key, { value, expiresAt: now + SEARCH_CACHE_TTL_MS })
}

export interface PostHit {
  id: string
  title: string
  slug: string
  excerpt: string | null
  snippet: string | null
  type: 'manual' | 'ai'
  created_at: string
}

export interface CompanyHit {
  name: string
  slug: string
  type: 'public' | 'premarket'
}

export interface ProductHit {
  name: string
  slug: string
  category: string | null
  catRank: number
}

export interface SearchResultData {
  posts: PostHit[]
  companies: CompanyHit[]
  products: ProductHit[]
  glossary: GlossarySearchHit[]
}

const MAX_POSTS = 8
const MAX_COMPANIES = 6
const MAX_PRODUCTS = 6
const MAX_GLOSSARY = 6
const FETCH_LIMIT = 500
const EMBEDDING_TOP_K = 30
const EMBEDDING_THRESHOLD = 0.35
const RERANK_MIN_QUERY_LEN = 5
const RERANK_MIN_CANDIDATES = 2

function tiptapToPlain(content: unknown): string {
  if (!content) return ''
  if (typeof content === 'string') {
    try {
      return tiptapToPlain(JSON.parse(content))
    } catch {
      return content
    }
  }
  let plain = ''
  const collect = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const n = node as Record<string, unknown>
    if (typeof n.text === 'string') plain += n.text + ' '
    if (Array.isArray(n.content)) n.content.forEach(collect)
  }
  collect(content)
  return plain
}

function buildSnippet(plain: string, query: string): string | null {
  const idx = plain.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return null
  const start = Math.max(0, idx - 60)
  const end = Math.min(plain.length, idx + query.length + 80)
  return (start > 0 ? '… ' : '') + plain.slice(start, end).trim() + (end < plain.length ? ' …' : '')
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export async function executeSearch(opts: {
  query: string
  locale: string
  full?: boolean
}): Promise<SearchResultData> {
  const rawQuery = (opts.query || '').trim().slice(0, MAX_SEARCH_QUERY_LEN)
  const rawLocale = (opts.locale || 'de').trim().toLowerCase()
  const locale = ALLOWED_SEARCH_LOCALES.has(rawLocale) ? rawLocale : 'de'
  const isDefaultLocale = locale === 'de'
  const full = Boolean(opts.full)
  const maxPosts = full ? 30 : MAX_POSTS
  const maxCompanies = full ? 24 : MAX_COMPANIES
  const maxProducts = full ? 24 : MAX_PRODUCTS
  const maxGlossary = full ? 24 : MAX_GLOSSARY

  if (rawQuery.length < 2) {
    return { posts: [], companies: [], products: [], glossary: [] }
  }

  const lowerQuery = rawQuery.toLowerCase()
  const cacheKey = `${locale}:${full ? '1' : '0'}:${lowerQuery}`
  const cached = getCachedSearchResult(cacheKey)
  if (cached) {
    return cached
  }

  const aiBudget = await checkRateLimit('search-ai:global', searchAiGlobalLimiter ?? undefined, {
    failClosedOnError: true,
    fallbackLimit: 60,
    fallbackWindowMs: 60_000,
  })
  const allowAiCalls = aiBudget.success

  const supabase = await createClient()
  const admin = createAdminClient()

  const embeddingPromise = allowAiCalls
    ? (async () => {
        try {
          const queryVec = await embedQuery(rawQuery)
          if (queryVec.length === 0) return []
          const { data, error } = await admin.rpc('match_generated_posts', {
            query_embedding: queryVec as unknown as string,
            match_threshold: EMBEDDING_THRESHOLD,
            match_count: EMBEDDING_TOP_K,
          })
          if (error) {
            console.warn('[Search] match_generated_posts RPC failed:', error.message)
            return []
          }
          return (data as Array<{
            id: string; title: string; slug: string
            excerpt: string | null; content: unknown
            created_at: string; similarity: number
          }>) || []
        } catch (err) {
          console.warn('[Search] embedding lookup failed:', err)
          return []
        }
      })()
    : Promise.resolve([])

  const aiCorpusPromise = isDefaultLocale
    ? supabase
        .from('generated_posts')
        .select('id, title, slug, excerpt, created_at')
        .eq('status', 'published')
        .order('created_at', { ascending: false })
        .limit(FETCH_LIMIT)
    : supabase
        .from('content_translations')
        .select('generated_post_id, title, slug, excerpt, generated_posts!inner(id, status, created_at)')
        .eq('language_code', locale)
        .eq('translation_status', 'completed')
        .eq('generated_posts.status', 'published')
        .not('generated_post_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(FETCH_LIMIT)

  const likePattern = `%${escapeLike(rawQuery)}%`
  const bodyPromise = isDefaultLocale
    ? supabase
        .from('generated_posts')
        .select('id, title, slug, excerpt, content, created_at')
        .eq('status', 'published')
        .ilike('content', likePattern)
        .order('created_at', { ascending: false })
        .limit(EMBEDDING_TOP_K)
    : supabase
        .from('content_translations')
        .select('generated_post_id, title, slug, excerpt, content, generated_posts!inner(id, status, created_at)')
        .eq('language_code', locale)
        .eq('translation_status', 'completed')
        .eq('generated_posts.status', 'published')
        .not('generated_post_id', 'is', null)
        .ilike('content', likePattern)
        .limit(EMBEDDING_TOP_K)

  const glossaryPromise: Promise<GlossarySearchHit[]> = searchPublishedTerms(rawQuery, locale, maxGlossary).catch(
    (err) => {
      console.warn('[Search] glossary lookup failed:', err)
      return []
    },
  )

  const [manualResult, aiResult, embeddingHits, bodyResult, glossary] = await Promise.all([
    isDefaultLocale
      ? supabase
          .from('posts')
          .select('id, title, slug, excerpt, created_at')
          .eq('published', true)
          .order('created_at', { ascending: false })
          .limit(FETCH_LIMIT)
      : Promise.resolve({ data: [] as never[] }),
    aiCorpusPromise,
    embeddingPromise,
    bodyPromise,
    glossaryPromise,
  ])

  type NormalizedPost = {
    id: string
    title: string
    slug: string
    excerpt: string | null
    created_at: string
    type: 'manual' | 'ai'
  }

  const aiNormalized: NormalizedPost[] = []
  if (isDefaultLocale) {
    for (const p of (aiResult.data || []) as Array<NormalizedPost>) {
      aiNormalized.push({ ...p, type: 'ai' })
    }
  } else {
    type TranslationJoin = {
      generated_post_id: string
      title: string | null
      slug: string | null
      excerpt: string | null
      generated_posts: { id: string; status: string; created_at: string } | { id: string; status: string; created_at: string }[] | null
    }
    for (const t of (aiResult.data || []) as unknown as TranslationJoin[]) {
      if (!t.generated_post_id || !t.title || !t.slug || !t.generated_posts) continue
      const parent = Array.isArray(t.generated_posts) ? t.generated_posts[0] : t.generated_posts
      if (!parent) continue
      aiNormalized.push({
        id: t.generated_post_id,
        title: t.title,
        slug: t.slug,
        excerpt: t.excerpt ?? null,
        created_at: parent.created_at,
        type: 'ai',
      })
    }
  }

  const allPosts: NormalizedPost[] = [
    ...((manualResult.data || []) as Array<NormalizedPost>).map((p) => ({ ...p, type: 'manual' as const })),
    ...aiNormalized,
  ]

  const hits: PostHit[] = []
  for (const p of allPosts) {
    const title = (p.title || '').toLowerCase()
    const excerpt = (p.excerpt || '').toLowerCase()
    const inTitle = title.includes(lowerQuery)
    const inExcerpt = excerpt.includes(lowerQuery)
    if (!inTitle && !inExcerpt) continue

    const snippet: string | null = inExcerpt
      ? buildSnippet(p.excerpt || '', rawQuery)
      : null

    hits.push({
      id: p.id,
      title: p.title,
      slug: p.slug,
      excerpt: p.excerpt ?? null,
      snippet,
      type: p.type,
      created_at: p.created_at,
    })
  }

  let translationMap: Map<string, {
    title: string | null; slug: string | null; excerpt: string | null; content: unknown
  }> | null = null
  if (!isDefaultLocale && embeddingHits.length > 0) {
    const ids = embeddingHits.map((h) => h.id)
    const { data: translations } = await supabase
      .from('content_translations')
      .select('generated_post_id, title, slug, excerpt, content')
      .in('generated_post_id', ids)
      .eq('language_code', locale)
      .eq('translation_status', 'completed')
    translationMap = new Map(
      (translations || []).map((t) => [t.generated_post_id, t])
    )
  }

  for (const p of embeddingHits) {
    let title = p.title
    let slug = p.slug
    let excerpt = p.excerpt ?? null
    let content = p.content
    if (translationMap) {
      const t = translationMap.get(p.id)
      if (!t || !t.slug || !t.title) continue
      title = t.title
      slug = t.slug
      excerpt = t.excerpt ?? null
      content = t.content
    }
    const fallbackPlain = tiptapToPlain(content)
    const matchSnippet = buildSnippet(fallbackPlain, rawQuery)
    hits.push({
      id: p.id,
      title,
      slug,
      excerpt,
      snippet: matchSnippet ?? (fallbackPlain.slice(0, 200).trim() + (fallbackPlain.length > 200 ? ' …' : '')),
      type: 'ai',
      created_at: p.created_at,
    })
  }

  if (isDefaultLocale) {
    type BodyRow = { id: string; title: string; slug: string; excerpt: string | null; content: unknown; created_at: string }
    for (const p of (bodyResult.data || []) as BodyRow[]) {
      hits.push({
        id: p.id,
        title: p.title,
        slug: p.slug,
        excerpt: p.excerpt ?? null,
        snippet: buildSnippet(tiptapToPlain(p.content), rawQuery),
        type: 'ai',
        created_at: p.created_at,
      })
    }
  } else {
    type BodyTranslationRow = {
      generated_post_id: string
      title: string | null
      slug: string | null
      excerpt: string | null
      content: unknown
      generated_posts: { id: string; status: string; created_at: string } | { id: string; status: string; created_at: string }[] | null
    }
    for (const t of (bodyResult.data || []) as unknown as BodyTranslationRow[]) {
      if (!t.generated_post_id || !t.title || !t.slug || !t.generated_posts) continue
      const parent = Array.isArray(t.generated_posts) ? t.generated_posts[0] : t.generated_posts
      if (!parent) continue
      hits.push({
        id: t.generated_post_id,
        title: t.title,
        slug: t.slug,
        excerpt: t.excerpt ?? null,
        snippet: buildSnippet(tiptapToPlain(t.content), rawQuery),
        type: 'ai',
        created_at: parent.created_at,
      })
    }
  }

  const seenSlugs = new Set<string>()
  const dedupedPosts = hits
    .sort((a, b) => {
      if (a.slug === b.slug) return a.type === 'manual' ? -1 : 1
      return b.created_at.localeCompare(a.created_at)
    })
    .filter((p) => {
      if (seenSlugs.has(p.slug)) return false
      seenSlugs.add(p.slug)
      return true
    })

  const shouldRerank =
    allowAiCalls &&
    rawQuery.length >= RERANK_MIN_QUERY_LEN &&
    dedupedPosts.length >= RERANK_MIN_CANDIDATES
  const reranked = shouldRerank
    ? await rerankPostHits(rawQuery, dedupedPosts)
    : dedupedPosts
  const finalPosts = reranked.slice(0, maxPosts)

  const companies: CompanyHit[] = []
  for (const [name, slug] of Object.entries(KNOWN_COMPANIES)) {
    if (companies.length >= maxCompanies) break
    if (name.toLowerCase().includes(lowerQuery)) {
      companies.push({ name, slug, type: 'public' })
    }
  }
  for (const [name, slug] of Object.entries(KNOWN_PREMARKET_COMPANIES)) {
    if (companies.length >= maxCompanies) break
    if (name.toLowerCase().includes(lowerQuery)) {
      companies.push({ name, slug, type: 'premarket' })
    }
  }
  companies.sort((a, b) => {
    const aPrefix = a.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1
    const bPrefix = b.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1
    if (aPrefix !== bPrefix) return aPrefix - bPrefix
    return a.name.localeCompare(b.name)
  })

  let products: ProductHit[] = []
  try {
    const capped = await getCategoryCappedProductsShared(50, false)
    products = capped
      .filter((p) => p.canonicalName.toLowerCase().includes(lowerQuery))
      .sort((a, b) => {
        const aPrefix = a.canonicalName.toLowerCase().startsWith(lowerQuery) ? 0 : 1
        const bPrefix = b.canonicalName.toLowerCase().startsWith(lowerQuery) ? 0 : 1
        if (aPrefix !== bPrefix) return aPrefix - bPrefix
        return a.catRank - b.catRank
      })
      .slice(0, maxProducts)
      .map((p) => ({ name: p.canonicalName, slug: p.slug, category: p.primaryCategory, catRank: p.catRank }))
  } catch (err) {
    console.warn('[Search] products lookup failed:', err)
  }

  const result: SearchResultData = { posts: finalPosts, companies, products, glossary }
  setCachedSearchResult(cacheKey, result)
  return result
}
