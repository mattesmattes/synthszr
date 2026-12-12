import { describe, expect, it, vi } from 'vitest'
import {
  getCompanyHref,
  getCompanyToStockRedirectPath,
} from '@/lib/stock-synthszr/slug'
import { getStockIdentifiers } from '@/lib/data/stock-identifiers'
import { buildStockPageJsonLd } from '@/lib/stock-synthszr/seo'
import { LLMS_TXT } from '@/lib/agents/discovery'
import robots from '@/app/robots'

describe('Company → Stock canonical consolidation helpers', () => {
  it('routes public companies directly to /{locale}/stocks/{canonicalSlug}', () => {
    expect(getCompanyHref('nvidia', 'de')).toBe('/de/stocks/nvidia-nvda')
    expect(getCompanyHref('alphabet', 'en')).toBe('/en/stocks/google-googl')
    expect(getCompanyHref('sap', 'en')).toBe('/en/stocks/sap')
  })

  it('keeps premarket companies under /{locale}/companies/{slug}', () => {
    expect(getCompanyHref('openai', 'de')).toBe('/de/companies/openai')
    expect(getCompanyHref('Anthropic', 'en')).toBe('/en/companies/anthropic')
  })

  it('computes 301 redirect path only for public companies under /companies/[slug]', () => {
    expect(getCompanyToStockRedirectPath('/companies/nvidia')).toBe('/stocks/nvidia-nvda')
    expect(getCompanyToStockRedirectPath('/companies/Nvidia/')).toBe('/stocks/nvidia-nvda')
    expect(getCompanyToStockRedirectPath('/companies/alphabet')).toBe('/stocks/google-googl')
    expect(getCompanyToStockRedirectPath('/companies/openai')).toBeNull()
    expect(getCompanyToStockRedirectPath('/stocks/nvidia-nvda')).toBeNull()
  })
})

describe('buildStockPageJsonLd', () => {
  it('emits AnalysisNewsArticle with about Corporation, citations, and BreadcrumbList', () => {
    const tencent = getStockIdentifiers('0700', 'HK')
    const blocks = buildStockPageJsonLd({
      name: 'Tencent',
      identifiers: tencent,
      canonicalUrl: 'https://www.synthszr.com/en/stocks/tencent-0700',
      locale: 'en',
      createdAt: '2026-12-10T09:00:00Z',
      data: {
        executive_summary: 'Strong ad growth.',
        key_takeaways: ['Takeaway 1'],
        action_ideas: [{ rating: 'BUY', thesis: 'Attractive multiple' }],
        contrarian_insights: ['Regulatory risk'],
        sources: ['https://example.com/report', 'reuters.com/tech'],
        final_recommendation: { rating: 'BUY', rationale: 'Solid growth' },
      },
    })

    expect(blocks).toHaveLength(2)
    const article = blocks[0]
    const breadcrumbs = blocks[1]

    expect(article['@type']).toBe('AnalysisNewsArticle')
    expect(article.inLanguage).toBe('en')
    expect((article.publisher as Record<string, unknown>)['@id']).toBe('https://www.synthszr.com/#organization')
    expect((article.about as Record<string, unknown>)['@type']).toBe('Corporation')
    expect((article.about as Record<string, unknown>).tickerSymbol).toBe('0700.HK')
    expect(article.citation).toEqual(['https://example.com/report', 'https://reuters.com/tech'])

    expect(breadcrumbs['@type']).toBe('BreadcrumbList')
    const items = breadcrumbs.itemListElement as Array<Record<string, unknown>>
    expect(items.map((i) => i.name)).toEqual(['Synthszr', 'Stocks', 'Tencent'])
  })
})

describe('robots.txt & LLMS_TXT GEO coverage', () => {
  it('disallows /docs/ and /admin/ while allowing AI search bots and MCP', () => {
    const cfg = robots()
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules]
    const wildcard = rules.find((r) => r.userAgent === '*')
    expect(wildcard?.disallow).toEqual(expect.arrayContaining(['/docs/', '/admin/', '/api/', '/login']))
    expect(wildcard?.allow).toEqual(expect.arrayContaining(['/', '/api/mcp', '/api/agents/', '/api/rankings/products']))
    const agents = rules.map((r) => r.userAgent)
    expect(agents).toEqual(expect.arrayContaining(['OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot', 'GPTBot']))
  })

  it('advertises stocks, premarket companies, EN editions, markdown negotiation, and llms-full.txt', () => {
    expect(LLMS_TXT).toContain('https://www.synthszr.com/llms-full.txt')
    expect(LLMS_TXT).toContain('Accept: text/markdown')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/stocks')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/companies')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/glossary')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/rankings')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/rankings/poster')
    expect(LLMS_TXT).toContain('https://www.synthszr.com/en/author/mattes-schrader')
  })
})

describe('sitemap pagination and company deduplication', () => {
  it('paginates translations past 1,000 rows, drops non-HTML agent files, and excludes public companies from /companies/', async () => {
    vi.resetModules()

    const page1Translations = Array.from({ length: 1000 }, (_, i) => ({
      generated_post_id: `post-${i}`,
      language_code: 'en',
      slug: `post-en-${i}`,
    }))
    const page2Translations = [
      {
        generated_post_id: 'post-1000',
        language_code: 'en',
        slug: 'post-en-1000',
      },
    ]

    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        from: (table: string) => {
          const chain: Record<string, unknown> = {}
          for (const m of ['select', 'eq', 'order', 'in', 'limit']) {
            chain[m] = vi.fn(() => chain)
          }
          let rangeFrom = 0
          chain.range = vi.fn((from: number) => {
            rangeFrom = from
            return chain
          })
          chain.then = (resolve: (v: unknown) => void) => {
            if (table === 'languages') {
              return resolve({ data: [{ code: 'de' }, { code: 'en' }], error: null })
            }
            if (table === 'generated_posts') {
              if (rangeFrom > 0) return resolve({ data: [], error: null })
              return resolve({
                data: [
                  { id: 'post-0', slug: 'post-de-0', created_at: '2026-12-01T00:00:00Z', updated_at: null },
                  { id: 'post-1000', slug: 'post-de-1000', created_at: '2026-12-02T00:00:00Z', updated_at: null },
                ],
                error: null,
              })
            }
            if (table === 'content_translations') {
              return resolve({
                data: rangeFrom === 0 ? page1Translations : rangeFrom === 1000 ? page2Translations : [],
                error: null,
              })
            }
            return resolve({ data: [], error: null })
          }
          return chain
        },
      }),
    }))

    vi.doMock('@/lib/glossary/terms', () => ({
      getPublishedTermListShared: vi.fn(async () => []),
    }))
    vi.doMock('@/lib/rankings/leaderboard', () => ({
      getRankedProducts: vi.fn(async () => []),
    }))
    vi.doMock('@/lib/companies/mention-rows', () => ({
      fetchAllCompanyMentions: vi.fn(async () => [
        { company_slug: 'nvidia' },
        { company_slug: 'openai' },
      ]),
    }))
    vi.doMock('@/lib/rankings/category-intros', () => ({
      categorySlugsWithIntro: vi.fn(() => []),
    }))

    const { default: sitemap } = await import('@/app/sitemap')
    const entries = await sitemap()
    const urls = entries.map((e) => e.url)

    expect(urls).toContain('https://www.synthszr.com/en/posts/post-en-1000')
    expect(urls).toContain('https://www.synthszr.com/en/stocks')
    expect(urls).toContain('https://www.synthszr.com/de/rankings/poster')
    expect(urls).toContain('https://www.synthszr.com/de/companies/openai')
    expect(urls).not.toContain('https://www.synthszr.com/de/companies/nvidia')
    expect(urls).not.toContain('https://www.synthszr.com/llms.txt')
    expect(urls).not.toContain('https://www.synthszr.com/agents/skill.md')
  })
})
