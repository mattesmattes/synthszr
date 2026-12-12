import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { NextFetchEvent } from 'next/server'
import {
  buildStockSlug,
  getAllCanonicalStocks,
  getStockRedirectPath,
  resolveStockParam,
} from '@/lib/stock-synthszr/slug'

vi.mock('@/lib/auth/session-store', () => ({
  verifySession: vi.fn(async () => null),
}))

describe('stock-synthszr slug helpers', () => {
  it('baut lesbare Slugs aus Name + Ticker ohne Doppelungen', () => {
    expect(buildStockSlug('tencent', '0700')).toBe('tencent-0700')
    expect(buildStockSlug('nvidia', 'NVDA')).toBe('nvidia-nvda')
    expect(buildStockSlug('goldman sachs', 'GS')).toBe('goldman-sachs-gs')
    expect(buildStockSlug('trip.com', 'TCOM')).toBe('trip-com-tcom')
    expect(buildStockSlug('sap', 'SAP')).toBe('sap')
    expect(buildStockSlug('bmw', 'BMW')).toBe('bmw')
    expect(buildStockSlug('meta', 'META')).toBe('meta')
  })

  it('hat keine Slug-Kollisionen über alle COMPANY_TICKERS', () => {
    const all = getAllCanonicalStocks()
    expect(all.length).toBeGreaterThan(50)
    const slugs = all.map((s) => s.canonicalSlug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('löst alte Ticker, Aliase, Großschreibung und kanonische Slugs korrekt auf', () => {
    expect(resolveStockParam('0700')).toMatchObject({
      company: 'tencent',
      symbol: '0700',
      canonicalSlug: 'tencent-0700',
      isCanonical: false,
    })

    expect(resolveStockParam('tencent-0700')).toMatchObject({
      company: 'tencent',
      symbol: '0700',
      canonicalSlug: 'tencent-0700',
      isCanonical: true,
    })

    expect(resolveStockParam('TENCENT-0700')).toMatchObject({
      canonicalSlug: 'tencent-0700',
      isCanonical: false,
    })

    expect(resolveStockParam('alphabet-googl')).toMatchObject({
      company: 'google',
      symbol: 'GOOGL',
      canonicalSlug: 'google-googl',
      isCanonical: false,
    })

    expect(resolveStockParam('sap')).toMatchObject({
      company: 'sap',
      symbol: 'SAP',
      canonicalSlug: 'sap',
      isCanonical: true,
    })

    expect(resolveStockParam('sap-sap')).toMatchObject({
      company: 'sap',
      symbol: 'SAP',
      canonicalSlug: 'sap',
      isCanonical: false,
    })

    expect(resolveStockParam('tencent')).toMatchObject({
      company: 'tencent',
      symbol: '0700',
      canonicalSlug: 'tencent-0700',
      isCanonical: false,
    })

    expect(resolveStockParam('unknown-xyz')).toBeNull()
  })

  it('ermittelt Redirect-Pfade nur für nicht-kanonische Stock-URLs', () => {
    expect(getStockRedirectPath('/stocks/0700')).toBe('/stocks/tencent-0700')
    expect(getStockRedirectPath('/stocks/tencent-0700')).toBeNull()
    expect(getStockRedirectPath('/stocks/tencent-0700/')).toBe('/stocks/tencent-0700')
    expect(getStockRedirectPath('/stocks/unknown')).toBeNull()
    expect(getStockRedirectPath('/posts/0700')).toBeNull()
  })
})

describe('middleware — 301-Redirects für Stock-URLs', () => {
  const fakeEvent = { waitUntil: vi.fn() } as unknown as NextFetchEvent

  it('leitet /en/stocks/0700 mit HTTP 301 auf /en/stocks/tencent-0700 weiter (inkl. Query)', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/en/stocks/0700?ref=test')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe(
      'https://www.synthszr.com/en/stocks/tencent-0700?ref=test',
    )
  })

  it('leitet /de/stocks/NVDA mit HTTP 301 auf /de/stocks/nvidia-nvda weiter', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/de/stocks/NVDA')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe(
      'https://www.synthszr.com/de/stocks/nvidia-nvda',
    )
  })

  it('lässt die kanonische URL /en/stocks/tencent-0700 ohne Redirect durch', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/en/stocks/tencent-0700')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })

  it('leitet inaktive Locale + alten Ticker in einem einzigen 301-Hop auf /de/stocks/tencent-0700', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/es/stocks/0700')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe(
      'https://www.synthszr.com/de/stocks/tencent-0700',
    )
  })

  it('leitet /stocks/0700 ohne Locale direkt auf den kanonischen Slug weiter', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/stocks/0700')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(
      'https://www.synthszr.com/de/stocks/tencent-0700',
    )
  })

  it('lässt unbekannte Ticker ohne Redirect durch (für 404 in page.tsx)', async () => {
    const { middleware } = await import('@/middleware')
    const req = new NextRequest('https://www.synthszr.com/en/stocks/notarealstock')
    const res = await middleware(req, fakeEvent)
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })
})
