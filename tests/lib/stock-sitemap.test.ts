import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'order', 'in', 'limit']) {
        chain[m] = vi.fn(() => chain)
      }
      let currentRangeFrom = 0
      chain.range = vi.fn((from: number) => {
        currentRangeFrom = from
        return chain
      })
      chain.then = (resolve: (v: unknown) => void) => {
        if (currentRangeFrom > 0) {
          return resolve({ data: [], error: null })
        }
        if (table === 'languages') {
          return resolve({ data: [{ code: 'de' }, { code: 'en' }], error: null })
        }
        return resolve({ data: [], error: null })
      }
      return chain
    },
  }),
}))

vi.mock('@/lib/glossary/terms', () => ({
  getPublishedTermListShared: vi.fn(async () => []),
}))

vi.mock('@/lib/rankings/leaderboard', () => ({
  getRankedProducts: vi.fn(async () => []),
}))

vi.mock('@/lib/companies/mention-rows', () => ({
  fetchAllCompanyMentions: vi.fn(async () => [
    { company_slug: 'PDD-Holdings' },
    { company_slug: 'arize-ai' },
    { company_slug: 'Arize AI' },
  ]),
}))

vi.mock('@/lib/rankings/category-intros', () => ({
  categorySlugsWithIntro: vi.fn(() => []),
}))

describe('sitemap — Stock-Analysen', () => {
  it('lists only the canonical targets of old company links', async () => {
    const { default: sitemap } = await import('@/app/sitemap')
    const paths = (await sitemap()).map(e => new URL(e.url).pathname)
    for (const lang of ['de', 'en']) {
      expect(paths).not.toContain(`/${lang}/companies/pdd-holdings`)
      expect(paths).not.toContain(`/${lang}/companies/arize-ai`)
      expect(paths.filter(p => p === `/${lang}/companies/arize%20ai`)).toHaveLength(1)
      expect(paths.filter(p => p === `/${lang}/stocks/pinduoduo-pdd`)).toHaveLength(1)
    }
  })

  it('enthält kanonische /stocks/{slug}-{ticker}-Einträge für de und en mit vollen Alternates', async () => {
    const { default: sitemap } = await import('@/app/sitemap')
    const entries = await sitemap()
    const stockEntries = entries.filter((e) => e.url.includes('/stocks/'))

    expect(stockEntries.length).toBeGreaterThan(100)

    const tencentEn = stockEntries.find((e) => e.url.endsWith('/en/stocks/tencent-0700'))
    expect(tencentEn).toBeDefined()
    expect(tencentEn?.alternates?.languages).toEqual({
      'x-default': 'https://www.synthszr.com/de/stocks/tencent-0700',
      de: 'https://www.synthszr.com/de/stocks/tencent-0700',
      en: 'https://www.synthszr.com/en/stocks/tencent-0700',
    })

    // Alte reine Ticker-URL für Tencent darf nicht mehr in der Sitemap stehen
    expect(stockEntries.some((e) => e.url.endsWith('/stocks/0700'))).toBe(false)

    // Keine Doppelung bei identischem Namen/Ticker (SAP)
    expect(stockEntries.some((e) => e.url.endsWith('/de/stocks/sap'))).toBe(true)
    expect(stockEntries.some((e) => e.url.endsWith('/de/stocks/sap-sap'))).toBe(false)
  })
})
