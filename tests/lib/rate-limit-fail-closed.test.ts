import { describe, expect, it, vi, beforeEach } from 'vitest'
import { checkRateLimit, _resetFallbackRateLimitStore } from '@/lib/rate-limit'

describe('checkRateLimit failClosedOnError', () => {
  beforeEach(() => {
    _resetFallbackRateLimitStore()
  })

  it('fails closed immediately on Upstash runtime error when failClosedOnError is true', async () => {
    const throwingLimiter = {
      limit: vi.fn().mockRejectedValue(new Error('Upstash ECONNRESET')),
    } as any

    const res = await checkRateLimit('test-key', throwingLimiter, { failClosedOnError: true })
    expect(res.success).toBe(false)
    expect(res.remaining).toBe(0)
  })

  it('uses bounded fallback when failClosedOnError is omitted', async () => {
    const throwingLimiter = {
      limit: vi.fn().mockRejectedValue(new Error('Upstash ECONNRESET')),
    } as any

    const res = await checkRateLimit('fallback-key', throwingLimiter, { fallbackLimit: 2, fallbackWindowMs: 60_000 })
    expect(res.success).toBe(true)
    expect(res.remaining).toBe(1)
  })
})
