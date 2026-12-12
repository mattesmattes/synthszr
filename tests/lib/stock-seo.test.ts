import { describe, expect, it } from 'vitest'
import { getAllCanonicalStocks } from '@/lib/stock-synthszr/slug'
import {
  formatExchangeTicker,
  getStockIdentifiers,
  isValidIsin,
} from '@/lib/data/stock-identifiers'
import {
  buildStockJsonLd,
  buildStockMetaDescription,
  buildStockSeoTitle,
} from '@/lib/stock-synthszr/seo'
import type { StockSynthszrResult } from '@/lib/stock-synthszr/types'

const SAMPLE_RESULT: StockSynthszrResult = {
  executive_summary: 'Tencent wächst stark im KI-Werbegeschäft und bei Cloud-Services.',
  key_takeaways: ['WeChat-Ads legen 20 % zu'],
  action_ideas: [{ rating: 'BUY', thesis: 'Bewertung attraktiv' }],
  contrarian_insights: ['Regulatorisches Risiko in China'],
  sources: [],
  final_recommendation: {
    rating: 'BUY',
    rationale:
      'Solides **Cashflow-Wachstum** bei [WeChat](https://example.com) und attraktiver Bewertung gegenüber US-Peers.',
  },
}

describe('stock-identifiers — Vollständigkeit & ISO-6166-Prüfziffern', () => {
  it('liefert für alle Unternehmen aus COMPANY_TICKERS eine mathematisch gültige ISIN', () => {
    const stocks = getAllCanonicalStocks()
    expect(stocks.length).toBeGreaterThanOrEqual(100)

    const missing: string[] = []
    const invalid: string[] = []

    for (const s of stocks) {
      const id = getStockIdentifiers(s.symbol, s.exchange)
      if (!id.isin) {
        missing.push(`${s.company} (${s.symbol})`)
      } else if (!isValidIsin(id.isin)) {
        invalid.push(`${s.company} (${s.symbol}): ${id.isin}`)
      }
    }

    expect(missing).toEqual([])
    expect(invalid).toEqual([])
  })

  it('ergänzt Börsensuffixe für Nicht-US-Aktien korrekt', () => {
    expect(formatExchangeTicker('0700', 'HK')).toBe('0700.HK')
    expect(formatExchangeTicker('P911', 'XETRA')).toBe('P911.DE')
    expect(formatExchangeTicker('005930', 'KO')).toBe('005930.KS')
    expect(formatExchangeTicker('SU', 'PA')).toBe('SU.PA')
    expect(formatExchangeTicker('NVDA', 'US')).toBe('NVDA')
  })

  it('baut internationale Kennungen für Tencent (0700.HK, TCEHY, ISIN)', () => {
    const id = getStockIdentifiers('0700', 'HK')
    expect(id.primaryTicker).toBe('0700.HK')
    expect(id.adr).toBe('TCEHY')
    expect(id.isin).toBe('KYG875721634')
    expect(id.titleTickerLabel).toBe('0700.HK / TCEHY')
    expect(id.allTickers).toEqual(['0700.HK', 'TCEHY', '0700'])
  })

  it('zeigt bei US-Dual-Listings wie Alibaba auch den HK-Ticker', () => {
    const id = getStockIdentifiers('BABA', 'US')
    expect(id.primaryTicker).toBe('BABA')
    expect(id.altTickers).toContain('9988.HK')
    expect(id.titleTickerLabel).toBe('BABA / 9988.HK')
  })
})

describe('stock-synthszr SEO helpers', () => {
  it('erzeugt SEO-Titel inkl. Börsensuffix und ADR', () => {
    const tencent = getStockIdentifiers('0700', 'HK')
    expect(
      buildStockSeoTitle({ name: 'Tencent', identifiers: tencent, locale: 'en' }),
    ).toBe('Tencent (0700.HK / TCEHY) — Stock Analysis | Synthszr Stocks')
    expect(
      buildStockSeoTitle({ name: 'Tencent', identifiers: tencent, locale: 'de' }),
    ).toBe('Tencent (0700.HK / TCEHY) — Aktienanalyse | Synthszr Stocks')
  })

  it('baut dynamische Meta-Description mit Rating, Datum und bereinigter These', () => {
    const tencent = getStockIdentifiers('0700', 'HK')
    const descDe = buildStockMetaDescription({
      name: 'Tencent',
      identifiers: tencent,
      data: SAMPLE_RESULT,
      createdAt: '2026-12-10T09:00:00Z',
      locale: 'de',
    })
    expect(descDe).toContain('Tencent (0700.HK / TCEHY)')
    expect(descDe).toContain('Rating: BUY (10.12.2026)')
    expect(descDe).toContain('Cashflow-Wachstum')
    expect(descDe).not.toContain('**')
    expect(descDe).not.toContain('https://example.com')
    expect(descDe.length).toBeLessThanOrEqual(159)

    const descEn = buildStockMetaDescription({
      name: 'Tencent',
      identifiers: tencent,
      data: SAMPLE_RESULT,
      createdAt: '2026-12-10T09:00:00Z',
      locale: 'en',
    })
    expect(descEn).toContain('Rating: BUY (Dec 10, 2026)')
    expect(descEn.length).toBeLessThanOrEqual(159)
  })

  it('fällt ohne Cache-Analyse sauber auf Kennungen inkl. ISIN zurück', () => {
    const tencent = getStockIdentifiers('0700', 'HK')
    const desc = buildStockMetaDescription({
      name: 'Tencent',
      identifiers: tencent,
      data: null,
      createdAt: null,
      locale: 'en',
    })
    expect(desc).toContain('0700.HK / TCEHY')
    expect(desc).toContain('ISIN KYG875721634')
    expect(desc.length).toBeLessThanOrEqual(159)
  })

  it('bettet ISIN, Primär-Ticker und ADR sauber ins JSON-LD ein', () => {
    const tencent = getStockIdentifiers('0700', 'HK')
    const ld = buildStockJsonLd({
      name: 'Tencent',
      identifiers: tencent,
      canonicalUrl: 'https://www.synthszr.com/en/stocks/tencent-0700',
    })
    expect(ld.tickerSymbol).toBe('0700.HK')
    expect(ld.alternateName).toEqual(['TCEHY', '0700'])
    expect(ld.identifier).toEqual(
      expect.arrayContaining([
        { '@type': 'PropertyValue', propertyID: 'ISIN', value: 'KYG875721634' },
        { '@type': 'PropertyValue', propertyID: 'tickerSymbol', value: '0700.HK' },
        { '@type': 'PropertyValue', propertyID: 'tickerSymbol', value: 'TCEHY' },
      ]),
    )
  })
})
