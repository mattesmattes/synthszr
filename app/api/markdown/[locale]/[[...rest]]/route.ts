import { NextResponse } from 'next/server'
import { createAdminClient, createAnonClient } from '@/lib/supabase/admin'
import { convertTiptapToMarkdown, parseTiptapContent } from '@/lib/utils/tiptap-to-markdown'
import { getGlossaryTerm } from '@/lib/glossary/detail'
import { getPublishedTermListShared } from '@/lib/glossary/terms'
import { getCategoryCappedProductsShared, getActiveCategories } from '@/lib/rankings/leaderboard'
import { getProductDetail } from '@/lib/rankings/product-detail'
import { sanitizeUrl } from '@/lib/utils/url-sanitizer'
import {
  buildMomentumMapData,
  loadLatestMomentumMapSnapshot,
  loadMomentumMapSnapshotByMonth,
  listMomentumMapArchives,
} from '@/lib/rankings/momentum-map'
import { parseComparisonParam, canonicalComparisonSlug, canonDim } from '@/lib/rankings/comparisons'
import { getVendorSynthesis } from '@/lib/rankings/vendor-synthesis'
import { getVendorStockSynthszr } from '@/lib/rankings/vendor-stock-synthesis'
import { toDisplayScore } from '@/lib/rankings/score'
import { agentReadingCopy, agentReadingMarkdown } from '@/lib/agents/reading'
import { skillUrl } from '@/lib/agents/discovery'
import { sectionsOf } from '@/lib/agents/feed'
import { AUTHOR, authorI18n } from '@/lib/data/author'
import { ALL_LOCALES, PUBLIC_LOCALES } from '@/lib/i18n/config'
import { SITE_URL } from '@/lib/seo/site'
import { getTranslations } from '@/lib/i18n/get-translations'
import {
  getAllCanonicalStocks,
  getCanonicalCompanySlug,
  getCanonicalStockByCompany,
  getCanonicalStockPath,
  getCompanyHref,
  resolveStockParam,
} from '@/lib/stock-synthszr/slug'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import { getRecentPostsForCompany } from '@/lib/companies/recent-posts'
import { getCompanyMentions } from '@/lib/companies/company-page-data'
import { fetchAllCompanyMentions } from '@/lib/companies/mention-rows'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'
import type { LanguageCode } from '@/lib/types'

/**
 * Markdown-Gegenstück zu allen öffentlichen Content-Routen für Content-Negotiation:
 * `middleware.ts` rewrite't hierher bei `Accept: text/markdown` mit `Vary: Accept`.
 */

interface RouteParams {
  params: Promise<{ locale: string; rest?: string[] }>
}

function md(body: string, status = 200, canonicalUrl?: string): NextResponse {
  const headers: Record<string, string> = {
    'Content-Type': 'text/markdown; charset=utf-8',
    Vary: 'Accept',
  }
  if (status === 200) {
    headers['Cache-Control'] = 'public, s-maxage=300, stale-while-revalidate=600'
  }
  if (canonicalUrl) {
    headers['Link'] = `<${canonicalUrl}>; rel="canonical"`
  }
  return new NextResponse(body, { status, headers })
}

function footer(locale: string, t: Record<string, string>): string {
  return [
    '---',
    `[${t['common.home']}](${SITE_URL}/${locale}) · [Synthszr Stocks](${SITE_URL}/${locale}/stocks) · [Synthszr Charts](${SITE_URL}/${locale}/rankings) · [${t['nav.glossary']}](${SITE_URL}/${locale}/glossary) · [${t['nav.archive']}](${SITE_URL}/${locale}/archive) · [${agentReadingCopy(locale).navLabel}](${SITE_URL}/${locale}/agents)`,
  ].join('\n')
}

function notFoundMarkdown(locale: string, t: Record<string, string>): NextResponse {
  return md(
    ['# 404 — Page not found', '', 'This page does not exist or has been removed.', '', footer(locale, t)].join('\n'),
    404,
  )
}

async function renderHome(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const supabase = createAnonClient()
  const { data: posts } = await supabase
    .from('generated_posts')
    .select('id, title, slug, excerpt, created_at')
    .eq('status', 'published')
    .order('created_at', { ascending: false })
    .limit(20)

  const translationsMap = new Map<string, { title: string; slug: string | null; excerpt: string | null }>()
  if (locale !== 'de' && posts && posts.length > 0) {
    const { data: translations } = await supabase
      .from('content_translations')
      .select('generated_post_id, title, slug, excerpt')
      .eq('language_code', locale)
      .eq('translation_status', 'completed')
      .in('generated_post_id', posts.map((p) => p.id))
    for (const t9n of translations ?? []) {
      if (t9n.generated_post_id) {
        translationsMap.set(t9n.generated_post_id, { title: t9n.title, slug: t9n.slug, excerpt: t9n.excerpt })
      }
    }
  }

  const lines: string[] = [
    '# Synthszr — AI is about Synthesis not Efficiency.',
    '',
    t['meta.description'],
    '',
    `## ${t['home.all_articles']}`,
    '',
  ]

  for (const post of posts ?? []) {
    const t9n = translationsMap.get(post.id)
    const title = t9n?.title || post.title
    const slug = t9n?.slug || post.slug
    const excerpt = t9n?.excerpt ?? post.excerpt
    lines.push(`### [${title}](${SITE_URL}/${locale}/posts/${slug})`)
    if (excerpt) lines.push(excerpt)
    lines.push('')
  }

  lines.push(
    `> AI agents: read stories via \`GET ${SITE_URL}/api/agents/feed?lang=${locale}\` or connect via MCP at \`${SITE_URL}/api/mcp\`. Full skill: ${skillUrl('homepage')}`,
    '',
    footer(locale, t),
  )
  return md(lines.join('\n'), 200, `${SITE_URL}/${locale}`)
}

async function renderPost(locale: string, slug: string, t: Record<string, string>): Promise<NextResponse> {
  const supabase = createAnonClient()
  let { data: post } = await supabase
    .from('generated_posts')
    .select('id, title, slug, excerpt, content, created_at, updated_at')
    .eq('slug', slug)
    .eq('status', 'published')
    .single()

  if (!post && locale !== 'de') {
    const { data: bySlug } = await supabase
      .from('content_translations')
      .select('generated_post_id')
      .eq('slug', slug)
      .eq('language_code', locale)
      .eq('translation_status', 'completed')
      .single()
    if (bySlug?.generated_post_id) {
      const { data: byId } = await supabase
        .from('generated_posts')
        .select('id, title, slug, excerpt, content, created_at, updated_at')
        .eq('id', bySlug.generated_post_id)
        .eq('status', 'published')
        .single()
      post = byId
    }
  }

  if (!post) return notFoundMarkdown(locale, t)

  let title = post.title
  let excerpt = post.excerpt
  let content: unknown = post.content
  let canonicalSlug = post.slug

  if (locale !== 'de') {
    const { data: translation } = await supabase
      .from('content_translations')
      .select('title, excerpt, content, slug')
      .eq('generated_post_id', post.id)
      .eq('language_code', locale)
      .eq('translation_status', 'completed')
      .single()
    if (translation) {
      title = translation.title || title
      excerpt = translation.excerpt ?? excerpt
      content = translation.content ?? content
      canonicalSlug = translation.slug || canonicalSlug
    }
  }

  const canonicalUrl = `${SITE_URL}/${locale}/posts/${canonicalSlug}`
  const frontmatter = [
    '---',
    `title: "${String(title).replace(/"/g, '\\"')}"`,
    `lang: ${locale}`,
    `canonical_url: ${canonicalUrl}`,
    `datePublished: ${post.created_at}`,
    ...(post.updated_at ? [`dateModified: ${post.updated_at}`] : []),
    `author: "${AUTHOR.name}"`,
    '---',
    '',
  ].join('\n')

  const doc = parseTiptapContent(content)
  const body = doc ? convertTiptapToMarkdown(doc) : ''
  const sections = sectionsOf(content)
  const agentBlock = [
    '---',
    '## For AI Agents',
    `Comment on any story in this post via \`POST ${SITE_URL}/api/agents/comments\` or MCP \`${SITE_URL}/api/mcp\` (\`postId: "${post.id}"\`, \`lang: "${locale}"\`). Skill: ${skillUrl('article')}`,
    ...(sections.length > 0
      ? ['', 'Section anchors:', ...sections.map((s) => `- \`${s.sectionAnchor}\`: ${s.headline}`)]
      : []),
  ].join('\n')

  const lines = [
    frontmatter,
    `# ${title}`,
    '',
    ...(excerpt ? [`*${excerpt}*`, ''] : []),
    body,
    '',
    agentBlock,
    '',
    footer(locale, t),
  ]
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderGlossaryIndex(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const terms = await getPublishedTermListShared(seoLocale as LanguageCode, { includeSummary: true })
  const canonicalUrl = `${SITE_URL}/${seoLocale}/glossary`
  const lines: string[] = [
    `# ${t['glossary.index_title'] || 'Synthszr Glossary'}`,
    '',
    t['glossary.index_intro'] || '',
    '',
    `Total published terms: ${terms.length}`,
    '',
  ]
  for (const term of terms.slice(0, 200)) {
    const summary = term.summary ? ` — ${term.summary}` : ''
    lines.push(`- [${term.canonicalName}](${SITE_URL}/${seoLocale}/glossary/${term.slug})${summary}`)
  }
  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderGlossaryTerm(locale: string, slug: string, t: Record<string, string>): Promise<NextResponse> {
  const term = await getGlossaryTerm(slug, locale)
  if (!term) return notFoundMarkdown(locale, t)

  const doc = parseTiptapContent(term.body)
  const body = doc ? convertTiptapToMarkdown(doc) : ''
  const canonicalUrl = `${SITE_URL}/${locale === 'en' ? 'en' : 'de'}/glossary/${slug}`

  const lines = [
    `# ${term.canonicalName}`,
    '',
    ...(term.aliases?.length ? [`*Aliases: ${term.aliases.join(', ')}*`, ''] : []),
    term.summary,
    '',
    body,
  ]

  if (term.relatedTerms.length > 0) {
    lines.push('', `## ${t['glossary.related_terms']}`, '')
    for (const related of term.relatedTerms) {
      lines.push(`- [${related.canonicalName}](${SITE_URL}/${locale}/glossary/${related.slug})`)
    }
  }

  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderRankings(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const [capped, categories] = await Promise.all([getCategoryCappedProductsShared(50, false), getActiveCategories()])
  const nameBySlug = new Map(categories.map((c) => [c.slug, c.name]))
  const isDe = locale === 'de'
  const canonicalUrl = `${SITE_URL}/${isDe ? 'de' : 'en'}/rankings`

  const top = capped.slice(0, 40)
  const lines = [
    isDe ? '# Synthszr Charts — AI-Produkt-Momentum-Ranking' : '# Synthszr Charts — AI Product Momentum Ranking',
    '',
    isDe
      ? 'Tägliches Momentum-Ranking von AI-Produkten, berechnet aus tausenden News-Quellen. Der Score ist kategorie-relativ (0–100).'
      : 'Daily AI product momentum ranking computed from thousands of tech & newsletter sources. Score is category-relative (0–100).',
    '',
    isDe
      ? '| Rang | Produkt | Anbieter | Kategorie | Score | Trend |'
      : '| Rank | Product | Vendor | Category | Score | Trend |',
    '|---|---|---|---|---|---|',
  ]
  for (const p of top) {
    const score = toDisplayScore(p.momentum, p.categoryMax)
    const category = p.primaryCategory ? nameBySlug.get(p.primaryCategory) ?? p.primaryCategory : '—'
    const trendSymbol = p.trend === 'up' ? '↑' : p.trend === 'down' ? '↓' : '→'
    lines.push(`| ${p.catRank} | [${p.canonicalName}](${SITE_URL}/${locale}/rankings/${p.slug}) | ${p.vendor} | ${category} | ${score} | ${trendSymbol} |`)
  }
  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderRankingProduct(locale: string, slug: string, t: Record<string, string>): Promise<NextResponse> {
  const p = await getProductDetail(slug, locale)
  if (!p) return notFoundMarkdown(locale, t)
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/${p.slug}`

  const lines: string[] = [
    `# ${p.canonicalName}`,
    '',
    `- Vendor: [${p.vendor}](${SITE_URL}${getCompanyHref(p.vendor, locale)})`,
    ...(p.category ? [`- Category: ${p.category.name}`] : []),
    ...(p.rank ? [`- Rank: #${p.rank}`] : []),
    ...(p.score != null ? [`- Momentum Score: ${p.score}`] : []),
    `- Mentions: ${p.mentionCount}`,
    ...(p.lastSeen ? [`- Last Seen: ${p.lastSeen}`] : []),
    ...(p.releasedAt ? [`- Released: ${p.releasedAt}`] : []),
    '',
  ]

  if (p.description) {
    lines.push(p.description, '')
  }
  if (p.features.length > 0) {
    lines.push('## Features', '', '| Feature | Value |', '|---|---|')
    for (const f of p.features) {
      lines.push(`| ${f.dimension} | ${f.value} |`)
    }
    lines.push('')
  }
  if (p.mentions.length > 0) {
    lines.push('## Recent Mentions', '')
    for (const m of p.mentions.slice(0, 10)) {
      const label = m.sourceTitle || m.sourceMedium || m.mentionDate || 'Source'
      const safeUrl = sanitizeUrl(m.sourceUrl)
      const link = safeUrl ? `[${label}](${safeUrl})` : label
      lines.push(`- ${m.mentionDate ?? ''} ${link}${m.excerpt ? `: ${m.excerpt}` : ''}`.trim())
    }
    lines.push('')
  }

  lines.push(footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderMomentumPoster(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const data = (await loadLatestMomentumMapSnapshot()) ?? (await buildMomentumMapData())
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/poster`
  const lines: string[] = [
    `# Synthszr Momentum Map — ${data.monthLabel}`,
    '',
    `${data.windowLabel} · ${data.totalMentions90d} mentions across ${data.totalTrackedProducts} tracked AI products`,
    '',
  ]

  const prose = seoLocale === 'de'
    ? data.monthlyReport.editorialSummary?.de
    : data.monthlyReport.editorialSummary?.en
  if (prose) lines.push(prose, '')

  lines.push('## Top 12 Products (90-Day Momentum)', '')
  for (const h of data.heroTop12) {
    lines.push(`- #${h.rank} [${h.name}](${SITE_URL}/${seoLocale}/rankings/${h.slug}) (${h.vendor} · ${h.categoryName}) — Score ${h.score}`)
  }

  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderComparison(locale: string, pair: string, t: Record<string, string>): Promise<NextResponse> {
  const parsed = parseComparisonParam(pair)
  if (!parsed) return notFoundMarkdown(locale, t)
  const canonicalPair = canonicalComparisonSlug(parsed.slugA, parsed.slugB)
  const [a, b] = await Promise.all([
    getProductDetail(parsed.slugA, locale),
    getProductDetail(parsed.slugB, locale),
  ])
  if (!a || !b) return notFoundMarkdown(locale, t)

  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/vs/${canonicalPair}`
  const dims: string[] = []
  for (const p of [a, b]) {
    for (const f of p.features) {
      const d = canonDim(f.dimension)
      if (!dims.includes(d)) dims.push(d)
    }
  }

  const lines: string[] = [
    `# ${a.canonicalName} vs. ${b.canonicalName}`,
    '',
    `- **${a.canonicalName}** (${a.vendor}): Score ${a.score ?? '—'}/100, ${a.mentionCount} mentions — ${SITE_URL}/${seoLocale}/rankings/${a.slug}`,
    `- **${b.canonicalName}** (${b.vendor}): Score ${b.score ?? '—'}/100, ${b.mentionCount} mentions — ${SITE_URL}/${seoLocale}/rankings/${b.slug}`,
    '',
    `| Metric / Feature | ${a.canonicalName} | ${b.canonicalName} |`,
    '|---|---|---|',
    `| Momentum Score | ${a.score ?? '—'} | ${b.score ?? '—'} |`,
    `| Mentions | ${a.mentionCount} | ${b.mentionCount} |`,
    `| Vendor | ${a.vendor} | ${b.vendor} |`,
  ]
  for (const d of dims) {
    const fa = a.features.find((x) => canonDim(x.dimension) === d)?.value ?? '—'
    const fb = b.features.find((x) => canonDim(x.dimension) === d)?.value ?? '—'
    lines.push(`| ${d} | ${fa} | ${fb} |`)
  }
  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderReportsIndex(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const archives = await listMomentumMapArchives()
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/reports`
  const lines: string[] = [
    '# Synthszr AI Momentum Reports — Monthly Archive',
    '',
    ...archives.map(
      (a) =>
        `- [${a.issueCode} · ${a.monthLabel}](${SITE_URL}/${seoLocale}/rankings/reports/${a.month}) (${a.windowLabel}, ${a.totalMentions90d} mentions)`,
    ),
    '',
    footer(locale, t),
  ]
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderMonthlyReport(locale: string, month: string, t: Record<string, string>): Promise<NextResponse> {
  const data = await loadMomentumMapSnapshotByMonth(month)
  if (!data) return notFoundMarkdown(locale, t)
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/rankings/reports/${month}`
  const summary =
    seoLocale === 'de'
      ? data.monthlyReport.editorialSummary?.de ?? data.monthlyReport.editorialSummary?.en
      : data.monthlyReport.editorialSummary?.en ?? data.monthlyReport.editorialSummary?.de

  const lines: string[] = [
    `# Synthszr AI Momentum Report — ${data.monthLabel} (${data.issueCode})`,
    '',
    `${data.windowLabel} · ${data.totalMentions90d} mentions across ${data.totalTrackedProducts} tracked AI products`,
    '',
    ...(summary ? [summary, ''] : []),
    '## Top 12 Products',
    '',
    ...data.heroTop12.map(
      (h) => `- #${h.rank} [${h.name}](${SITE_URL}/${seoLocale}/rankings/${h.slug}) (${h.vendor} · ${h.categoryName}) — Score ${h.score}`,
    ),
    '',
    footer(locale, t),
  ]
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderStocksIndex(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}/stocks`
  const supabase = createAdminClient()
  const { data: rows } = await supabase
    .from('stock_synthszr_cache')
    .select('company, created_at, data, data_de')
    .in('currency', ['EUR', 'USD', 'GBP', 'CHF'])
    .order('created_at', { ascending: false })
    .limit(1000)

  const latest = new Map<string, { rating: string; rationale: string; createdAt: string | null }>()
  for (const r of rows ?? []) {
    const k = (r.company as string | null)?.toLowerCase()
    if (!k || latest.has(k)) continue
    const dEn = r.data as StockSynthszrResult | null
    const dDe = r.data_de as StockSynthszrResult | null
    const d = seoLocale === 'de' && dDe?.final_recommendation ? dDe : dEn
    latest.set(k, {
      rating: d?.final_recommendation?.rating ?? '—',
      rationale: (d?.final_recommendation?.rationale ?? '').replace(/\s+/g, ' ').slice(0, 140),
      createdAt: (r.created_at as string | null) ?? null,
    })
  }

  const lines: string[] = [
    '# Synthszr Stocks — Public AI & Tech Equities',
    '',
    '| Company | Ticker | ISIN | Vote | Rationale |',
    '|---|---|---|---|---|',
  ]
  for (const stock of getAllCanonicalStocks()) {
    const ids = getStockIdentifiers(stock.symbol, stock.exchange)
    const info = latest.get(stock.company.toLowerCase())
    const url = `${SITE_URL}/${seoLocale}${getCanonicalStockPath(stock)}`
    lines.push(`| [${stock.company}](${url}) | ${ids.titleTickerLabel} | ${ids.isin ?? '—'} | ${info?.rating ?? '—'} | ${info?.rationale || '—'} |`)
  }
  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderStockDetail(locale: string, rawTicker: string, t: Record<string, string>): Promise<NextResponse> {
  const resolved = resolveStockParam(rawTicker)
  if (!resolved) return notFoundMarkdown(locale, t)

  const stock = await getVendorStockSynthszr(resolved.company, locale)
  if (!stock) return notFoundMarkdown(locale, t)

  const seoLocale = locale === 'en' ? 'en' : 'de'
  const canonicalUrl = `${SITE_URL}/${seoLocale}${getCanonicalStockPath(resolved)}`
  const ids = getStockIdentifiers(resolved.symbol, resolved.exchange)
  const posts = await getRecentPostsForCompany(createAdminClient(), stock.companyKey, 10, locale)

  const lines: string[] = [
    `# ${stock.company} (${ids.titleTickerLabel}) — Synthszr Stock Analysis`,
    '',
    `- Ticker: ${ids.primaryTicker}${ids.adr ? ` | US-ADR: ${ids.adr}` : ''}${ids.isin ? ` | ISIN: ${ids.isin}` : ''}`,
    ...(stock.createdAt ? [`- Updated: ${stock.createdAt}`] : []),
    '',
  ]

  if (stock.data) {
    if (stock.data.final_recommendation) {
      lines.push(
        `## Synthszr Vote: ${stock.data.final_recommendation.rating}`,
        '',
        stock.data.final_recommendation.rationale || '',
        '',
      )
    }
    if (stock.data.executive_summary) {
      lines.push('## Executive Summary', '', stock.data.executive_summary, '')
    }
    if (stock.data.key_takeaways?.length) {
      lines.push('## Key Takeaways', '', ...stock.data.key_takeaways.map((item) => `- ${item}`), '')
    }
    if (stock.data.contrarian_insights?.length) {
      lines.push('## Contrarian Insights', '', ...stock.data.contrarian_insights.map((item) => `- ${item}`), '')
    }
    if (stock.data.sources?.length) {
      lines.push('## Sources', '', ...stock.data.sources.slice(0, 12).map((src) => `- ${src}`), '')
    }
  }

  if (posts.length > 0) {
    lines.push(`## ${stock.company} at Synthszr`, '')
    for (const p of posts) {
      lines.push(`- [${p.title}](${SITE_URL}/${locale}/posts/${p.slug}) (${p.createdAt.slice(0, 10)})`)
    }
    lines.push('')
  }

  lines.push(footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderCompaniesIndex(locale: string, t: Record<string, string>): Promise<NextResponse> {
  const admin = createAdminClient()
  const mentions = await fetchAllCompanyMentions(admin)
  const counts = new Map<string, { name: string; slug: string; type: string; count: number }>()
  for (const m of mentions) {
    const slug = m.company_slug.toLowerCase()
    const ex = counts.get(slug)
    if (ex) ex.count++
    else counts.set(slug, { name: m.company_name, slug, type: m.company_type, count: 1 })
  }

  const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count)
  const canonicalUrl = `${SITE_URL}/${locale}/companies`
  const lines: string[] = [
    '# Synthszr Companies (Public & Premarket)',
    '',
    `Stock screener: ${SITE_URL}/${locale}/stocks`,
    '',
    '| Company | Type | Mentions | URL |',
    '|---|---|---|---|',
  ]
  for (const c of sorted) {
    lines.push(`| ${c.name} | ${c.type} | ${c.count} | ${SITE_URL}${getCompanyHref(c.slug, locale)} |`)
  }
  lines.push('', footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

async function renderCompanyDetail(locale: string, rawSlug: string, t: Record<string, string>): Promise<NextResponse> {
  const slug = getCanonicalCompanySlug(decodeURIComponent(rawSlug))
  const canonicalStock = getCanonicalStockByCompany(slug)
  if (canonicalStock) {
    return renderStockDetail(locale, canonicalStock.canonicalSlug, t)
  }

  const [mentions, premarketSyn] = await Promise.all([
    getCompanyMentions(slug.toLowerCase()),
    getVendorSynthesis(slug),
  ])
  if (mentions.length === 0 && !premarketSyn) {
    return notFoundMarkdown(locale, t)
  }

  const name = mentions[0]?.company_name || premarketSyn?.company || slug
  const canonicalUrl = `${SITE_URL}/${locale}/companies/${encodeURIComponent(slug.toLowerCase())}`
  const lines: string[] = [`# ${name} — Premarket Analysis & Coverage`, '']

  if (premarketSyn?.synthesis) {
    const s = premarketSyn.synthesis
    if (s.rating) {
      lines.push(`## Premarket Synthszr Vote: ${s.rating}`, '')
      if (s.rationale) lines.push(s.rationale, '')
    }
    if (s.keyTakeaways?.length) {
      lines.push('## Key Takeaways', '', ...s.keyTakeaways.map((k) => `- ${k}`), '')
    }
    if (s.contrarianInsights?.length) {
      lines.push('## Contrarian Insights', '', ...s.contrarianInsights.map((c) => `- ${c}`), '')
    }
    if (s.sources?.length) {
      lines.push('## Sources', '', ...s.sources.slice(0, 12).map((src) => `- ${src}`), '')
    }
  }

  if (mentions.length > 0) {
    const posts = await getRecentPostsForCompany(createAdminClient(), slug.toLowerCase(), 15, locale)
    if (posts.length > 0) {
      lines.push('## Recent Articles', '')
      for (const p of posts) {
        lines.push(`- [${p.title}](${SITE_URL}/${locale}/posts/${p.slug}) (${p.createdAt.slice(0, 10)})`)
      }
      lines.push('')
    }
  }

  lines.push(footer(locale, t))
  return md(lines.join('\n'), 200, canonicalUrl)
}

function renderAuthor(locale: string, slug: string, t: Record<string, string>): NextResponse {
  if (slug !== AUTHOR.slug) return notFoundMarkdown(locale, t)
  const { jobTitle, bio } = authorI18n(locale)
  const canonicalUrl = `${SITE_URL}/${locale}/author/${AUTHOR.slug}`
  const lines = [
    `# ${AUTHOR.name} — ${jobTitle}`,
    '',
    ...bio.flatMap((p) => [p, '']),
    `- LinkedIn: ${AUTHOR.linkedin}`,
    `- Organization: Synthszr (${SITE_URL}/${locale})`,
    '',
    footer(locale, t),
  ]
  return md(lines.join('\n'), 200, canonicalUrl)
}

export async function GET(_request: Request, { params }: RouteParams) {
  const { locale: rawLocale, rest } = await params
  const segments = rest ?? []
  if (segments.length === 1 && segments[0] === 'agents' && (ALL_LOCALES as string[]).includes(rawLocale)) {
    return md(agentReadingMarkdown(rawLocale), 200, `${SITE_URL}/${rawLocale}/agents`)
  }
  const locale = (PUBLIC_LOCALES as string[]).includes(rawLocale) ? rawLocale : 'de'
  const t = await getTranslations(locale as LanguageCode)

  if (segments.length === 0) return renderHome(locale, t)
  if (segments[0] === 'posts' && segments.length === 2) return renderPost(locale, segments[1], t)
  if (segments[0] === 'glossary' && segments.length === 1) return renderGlossaryIndex(locale, t)
  if (segments[0] === 'glossary' && segments.length === 2) return renderGlossaryTerm(locale, segments[1], t)
  if (segments[0] === 'rankings' && segments.length === 1) return renderRankings(locale, t)
  if (segments[0] === 'rankings' && segments.length === 2 && segments[1] === 'poster') return renderMomentumPoster(locale, t)
  if (segments[0] === 'rankings' && segments.length === 2 && segments[1] === 'reports') return renderReportsIndex(locale, t)
  if (segments[0] === 'rankings' && segments.length === 3 && segments[1] === 'reports') return renderMonthlyReport(locale, segments[2], t)
  if (segments[0] === 'rankings' && segments.length === 3 && segments[1] === 'vs') return renderComparison(locale, segments[2], t)
  if (segments[0] === 'rankings' && segments.length === 2) return renderRankingProduct(locale, segments[1], t)
  if (segments[0] === 'stocks' && segments.length === 1) return renderStocksIndex(locale, t)
  if (segments[0] === 'stocks' && segments.length === 2) return renderStockDetail(locale, segments[1], t)
  if (segments[0] === 'companies' && segments.length === 1) return renderCompaniesIndex(locale, t)
  if (segments[0] === 'companies' && segments.length === 2) return renderCompanyDetail(locale, segments[1], t)
  if (segments[0] === 'author' && segments.length === 2) return renderAuthor(locale, segments[1], t)

  return notFoundMarkdown(locale, t)
}
