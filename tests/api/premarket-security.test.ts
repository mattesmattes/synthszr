import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  fetchPremarketSyntheses: vi.fn(),
  checkRateLimit: vi.fn(),
}))

vi.mock('@/lib/premarket/client', () => ({
  fetchPremarketSyntheses: mocks.fetchPremarketSyntheses,
}))

vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>()
  return {
    ...actual,
    checkRateLimit: mocks.checkRateLimit,
  }
})

import { GET as viewGet } from '@/app/api/premarket/view/route'
import { POST as batchPost } from '@/app/api/premarket/batch-ratings/route'
import { resolveAllowedPremarketQuery, resolveAllowedPremarketSearch } from '@/lib/premarket/allowlist'

describe('premarket allowlist & public proxy security', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.checkRateLimit.mockResolvedValue({ success: true, remaining: 10, reset: Date.now() + 60_000, limit: 30 })
    mocks.fetchPremarketSyntheses.mockResolvedValue({
      ok: true,
      data: [{
        instrument: { name: 'OpenAI', isin: null, currency: 'USD' },
        premarket: { name: 'OpenAI' },
        latestPrice: 100,
        synthesis: { rating: 'BUY', keyTakeaways: ['k1'], rationale: 'r' },
      }],
    })
  })

  it('validates search names against KNOWN_PREMARKET_COMPANIES and strict ISIN format', () => {
    expect(resolveAllowedPremarketSearch('openai')).toBeTruthy()
    expect(resolveAllowedPremarketSearch('random-cache-bust-12345')).toBeNull()
    expect(resolveAllowedPremarketQuery({ isin: 'US0378331005' })).toEqual({ search: undefined, isin: 'US0378331005' })
    expect(resolveAllowedPremarketQuery({ isin: 'not-an-isin' })).toBeNull()
  })

  it('blocks unknown search queries on GET /api/premarket/view without calling upstream', async () => {
    const res = await viewGet(new NextRequest('https://synthszr.com/api/premarket/view?search=random-bust-999'))
    expect(res.status).toBe(404)
    expect(mocks.fetchPremarketSyntheses).not.toHaveBeenCalled()
    // Both per-IP and global rate limits must use failClosedOnError: true
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      expect.stringContaining('premarket-view:'),
      undefined,
      expect.objectContaining({ failClosedOnError: true }),
    )
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      'premarket:global',
      undefined,
      expect.objectContaining({ failClosedOnError: true }),
    )
  })

  it('returns generic 500 error instead of raw upstream error.message on view failure', async () => {
    mocks.fetchPremarketSyntheses.mockRejectedValueOnce(new Error('SECRET_UPSTREAM_STACK_TRACE'))
    const res = await viewGet(new NextRequest('https://synthszr.com/api/premarket/view?search=OpenAI'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toContain('SECRET_UPSTREAM_STACK_TRACE')
  })

  it('filters unknown companies out before upstream fan-out on POST /api/premarket/batch-ratings', async () => {
    const res = await batchPost(new NextRequest('https://synthszr.com/api/premarket/batch-ratings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companies: ['OpenAI', 'unknown-bust-token-abc'] }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(mocks.fetchPremarketSyntheses).toHaveBeenCalledTimes(1)
    expect(body.ratings).toHaveLength(2)
    expect(body.ratings[1]).toMatchObject({ company: 'unknown-bust-token-abc', cached: false, rating: null })
  })
})
