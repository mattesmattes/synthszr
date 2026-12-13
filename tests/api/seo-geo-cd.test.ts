import { describe, expect, it } from 'vitest'
import { isIndexableRankingProduct, buildProductSeoMeta } from '@/lib/rankings/seo'
import { canonicalComparisonSlug, parseComparisonParam } from '@/lib/rankings/comparisons'
import { buildClusters, type SlugRow } from '@/lib/glossary/dedupe-run'
import { getUntranslatedLocaleRedirectPath } from '@/middleware'
import { getCompanyToStockRedirectPath } from '@/lib/stock-synthszr/slug'
import { escapeCdata, renderRssXml } from '@/lib/rss/build-feed'
import { GET as mcpGet } from '@/app/api/mcp/route'

describe('Paket C: Thin-Ranking Schwelle & CTR-Meta', () => {
  it('filters unknown-* products below 5 mentions / 2 features and weak thin pages', () => {
    expect(isIndexableRankingProduct({ slug: 'unknown-foo', mentionCount: 4, featuresCount: 5 })).toBe(false)
    expect(isIndexableRankingProduct({ slug: 'unknown-foo', mentionCount: 5, featuresCount: 1 })).toBe(false)
    expect(isIndexableRankingProduct({ slug: 'unknown-foo', mentionCount: 5, featuresCount: 2 })).toBe(true)

    expect(isIndexableRankingProduct({ slug: 'claude-code', mentionCount: 1, featuresCount: 5, hasDescription: true })).toBe(false)
    expect(isIndexableRankingProduct({ slug: 'claude-code', mentionCount: 2, featuresCount: 0, hasDescription: false })).toBe(false)
    expect(isIndexableRankingProduct({ slug: 'claude-code', mentionCount: 2, featuresCount: 2, hasDescription: false })).toBe(true)
    expect(isIndexableRankingProduct({ slug: 'claude-code', mentionCount: 2, featuresCount: 0, hasDescription: true })).toBe(true)
    expect(isIndexableRankingProduct({ slug: 'claude-code', mentionCount: 3, featuresCount: 0 })).toBe(true)
  })

  it('builds DE & EN SEO title and description with score and price snippet', () => {
    const deMeta = buildProductSeoMeta(
      {
        canonicalName: 'Claude Code',
        vendorName: 'Anthropic',
        score: 94,
        mentionCount: 42,
        description: 'Agentisches Terminal-Tool für Entwickler.',
        categoryName: 'Coding Assistants',
        features: [{ dimension: 'Preis', value: '$20/Monat Pro' }],
      },
      'de',
    )
    expect(deMeta.title).toContain('Score 94/100')
    expect(deMeta.title).toContain('Claude Code (Anthropic)')
    expect(deMeta.description).toContain('94/100')
    expect(deMeta.description).toContain('42 Quellen')
    expect(deMeta.description).toContain('$20/Monat Pro')
    expect(deMeta.description.length).toBeLessThanOrEqual(155)

    const enMeta = buildProductSeoMeta(
      {
        canonicalName: 'Claude Code',
        vendorName: 'Anthropic',
        score: 94,
        mentionCount: 42,
        description: null,
        categoryName: 'Coding Assistants',
        features: [{ dimension: 'Price', value: '$20/mo' }],
      },
      'en',
    )
    expect(enMeta.title).toContain('Score 94/100, Specs & Momentum')
    expect(enMeta.description).toContain('42 tech sources')
    expect(enMeta.description).toContain('$20/mo')
  })
})

describe('Paket C: Locale 301 & Company → Stock redirect', () => {
  it('redirects untranslated non-DE/EN sections cleanly to /en/*', () => {
    expect(getUntranslatedLocaleRedirectPath('/cs/rankings/huawei-ascend-950dt')).toBe('/en/rankings/huawei-ascend-950dt')
    expect(getUntranslatedLocaleRedirectPath('/nds/glossary/ki')).toBe('/en/glossary/ki')
    expect(getUntranslatedLocaleRedirectPath('/fr/stocks/nvidia-nvda')).toBe('/en/stocks/nvidia-nvda')
    expect(getUntranslatedLocaleRedirectPath('/cs/companies/openai')).toBe('/en/companies/openai')
    expect(getUntranslatedLocaleRedirectPath('/de/rankings/foo')).toBeNull()
    expect(getUntranslatedLocaleRedirectPath('/en/glossary/ki')).toBeNull()
    expect(getUntranslatedLocaleRedirectPath('/cs/posts/abc')).toBeNull()
  })

  it('redirects /cs/companies/nvidia directly to /en/stocks/nvidia-nvda in one hop', () => {
    expect(getCompanyToStockRedirectPath('/cs/companies/nvidia')).toBe('/en/stocks/nvidia-nvda')
    expect(getCompanyToStockRedirectPath('/de/companies/nvidia')).toBe('/de/stocks/nvidia-nvda')
    expect(getCompanyToStockRedirectPath('/companies/nvidia')).toBe('/stocks/nvidia-nvda')
  })
})

describe('Paket C: Glossar wechselseitige Alias-Cluster', () => {
  it('clusters mutual alias pairs (riemann-hypothese <-> riemannsche-vermutung) but ignores one-way aliases', () => {
    const rows: SlugRow[] = [
      {
        id: '1',
        slug: 'riemann-hypothese',
        canonical_name: 'Riemann-Hypothese',
        aliases: ['Riemannsche Vermutung', 'RH'],
        created_at: '2026-08-01T00:00:00Z',
      },
      {
        id: '2',
        slug: 'riemannsche-vermutung',
        canonical_name: 'Riemannsche Vermutung',
        aliases: ['Riemann-Hypothese', 'Riemann Hypothesis'],
        created_at: '2026-08-02T00:00:00Z',
      },
      {
        id: '3',
        slug: 'zahlentheorie',
        canonical_name: 'Zahlentheorie',
        aliases: ['Riemann-Hypothese'], // einseitig: Riemann-Hypothese verweist NICHT zurück
        created_at: '2026-08-03T00:00:00Z',
      },
    ]

    const clusters = buildClusters(rows)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].map((r) => r.slug).sort()).toEqual([
      'riemann-hypothese',
      'riemannsche-vermutung',
    ])
  })
})

describe('Paket D: Vergleichsseiten, RSS & MCP Research Tools', () => {
  it('canonicalizes and parses -vs- comparison slugs', () => {
    expect(canonicalComparisonSlug('cursor', 'claude-code')).toBe('claude-code-vs-cursor')
    expect(parseComparisonParam('claude-code-vs-cursor')).toEqual({
      slugA: 'claude-code',
      slugB: 'cursor',
      isCanonical: true,
    })
    expect(parseComparisonParam('cursor-vs-claude-code')).toEqual({
      slugA: 'cursor',
      slugB: 'claude-code',
      isCanonical: false,
    })
    expect(parseComparisonParam('foo-vs-foo')).toBeNull()
    expect(parseComparisonParam('a-vs-b-vs-c')).toBeNull()
    expect(parseComparisonParam('only-one')).toBeNull()
  })

  it('escapes CDATA safely and renders localized RSS with enclosure & content:encoded', () => {
    expect(escapeCdata('foo ]]> bar')).toBe('foo ]]]]><![CDATA[> bar')
    const xml = renderRssXml('en', [
      {
        id: 'p1',
        title: 'AI Briefing & Synthesis',
        slug: 'ai-briefing',
        excerpt: 'Summary ]]> end',
        created_at: '2026-12-12T08:00:00Z',
        audio_url: 'https://cdn.example.com/ep1.mp3',
      },
    ])
    expect(xml).toContain('<atom:link href="https://www.synthszr.com/en/feed.xml"')
    expect(xml).toContain('<language>en</language>')
    expect(xml).toContain('<content:encoded><![CDATA[')
    expect(xml).toContain('Summary ]]&gt; end')
    expect(xml).not.toContain('Summary ]]> end')
    expect(xml).toContain('<enclosure url="https://cdn.example.com/ep1.mp3" type="audio/mpeg"')
  })

  it('exposes all 8 tools in MCP GET metadata', async () => {
    const res = await mcpGet()
    expect(res.status).toBe(200)
    const body = (await res.json()) as { tools: Array<{ name: string }> }
    const names = body.tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'synthszr_list_stories',
        'synthszr_register_agent',
        'synthszr_post_take',
        'synthszr_agent_status',
        'synthszr_get_stock_rating',
        'synthszr_get_company_profile',
        'synthszr_get_ai_rankings',
        'synthszr_lookup_glossary',
      ]),
    )
    expect(names).toHaveLength(8)
  })
})
