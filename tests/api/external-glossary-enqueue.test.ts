import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockEnqueueExternalCandidates = vi.fn()
const mockGenerateCandidates = vi.fn()
const mockReadCrawlState = vi.fn()
const mockCreateOrGetJob = vi.fn()
const mockCheckRateLimit = vi.fn()
const mockRevalidatePath = vi.fn()

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({}),
}))

vi.mock('@/lib/glossary/crawl', () => ({
  enqueueExternalCandidates: (...args: unknown[]) => mockEnqueueExternalCandidates(...args),
  generateCandidates: (...args: unknown[]) => mockGenerateCandidates(...args),
  readCrawlState: (...args: unknown[]) => mockReadCrawlState(...args),
}))

vi.mock('@/lib/glossary/jobs/service', () => ({
  createOrGetJob: (...args: unknown[]) => mockCreateOrGetJob(...args),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  getClientIP: () => '127.0.0.1',
  rateLimiters: { standard: () => null },
  rateLimitResponse: () => new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 }),
}))

import { POST } from '@/app/api/glossary/enqueue-external/route'
import { canonicalizeExternalTechTerm } from '@/lib/glossary/external-tech-normalize'

describe('External Glossary Enqueue API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.SYNTHSZR_GLOSSARY_SYNC_SECRET = 'test-sync-secret'
    mockCheckRateLimit.mockResolvedValue({ success: true, remaining: 9, reset: 0, limit: 10 })
    mockCreateOrGetJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
    mockGenerateCandidates.mockResolvedValue({ generated: [{ name: 'Supabase', slug: 'supabase' }] })
  })

  it('canonicalizeExternalTechTerm fixes voice dictation typos cleanly', () => {
    expect(canonicalizeExternalTechTerm('Superbase')).toBe('Supabase')
    expect(canonicalizeExternalTechTerm('Cloud API')).toBe('Claude API')
    expect(canonicalizeExternalTechTerm('Gemini')).toBe('Gemini API')
    expect(canonicalizeExternalTechTerm('Google Generative AI')).toBe('Gemini API')
    expect(canonicalizeExternalTechTerm('Supabase (PostgreSQL)')).toBe('Supabase')
    expect(canonicalizeExternalTechTerm('Resend (E-Mail)')).toBe('Resend')
    expect(canonicalizeExternalTechTerm('Versal')).toBe('Vercel')
    expect(canonicalizeExternalTechTerm('Redis (Upstash)')).toBe('Upstash Redis')
    expect(canonicalizeExternalTechTerm('<script>x</script>Vitest')).toBe('xVitest')
    expect(canonicalizeExternalTechTerm('<scr<script>ipt>Vitest')).toBe('Vitest')
    expect(canonicalizeExternalTechTerm('<'.repeat(500) + 'Vitest')).toBeNull()
    expect(canonicalizeExternalTechTerm('__proto__')).toBeNull()
    expect(canonicalizeExternalTechTerm('constructor')).toBeNull()
    expect(canonicalizeExternalTechTerm('prototype')).toBeNull()
    expect(canonicalizeExternalTechTerm('https://example.com')).toBeNull()
  })

  it('rejects invalid JSON or empty terms with 400', async () => {
    const invalidJsonReq = new NextRequest('https://www.synthszr.com/api/glossary/enqueue-external', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-secret' },
      body: '{',
    })
    expect((await POST(invalidJsonReq)).status).toBe(400)

    const emptyTermsReq = new NextRequest('https://www.synthszr.com/api/glossary/enqueue-external', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-secret' },
      body: JSON.stringify({ terms: [] }),
    })
    expect((await POST(emptyTermsReq)).status).toBe(400)
  })

  it('rejects unauthenticated requests with 401', async () => {
    const req = new NextRequest('https://www.synthszr.com/api/glossary/enqueue-external', {
      method: 'POST',
      body: JSON.stringify({ terms: ['Supabase'] }),
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('enqueues missing terms and starts a generate job', async () => {
    mockEnqueueExternalCandidates.mockResolvedValue({
      queued: [
        { term: 'Supabase', slug: 'supabase' },
        { term: 'Vercel', slug: 'vercel' },
      ],
      alreadyExisting: [{ term: 'Next.js', slug: 'next-js' }],
      excluded: [],
    })

    const req = new NextRequest('https://www.synthszr.com/api/glossary/enqueue-external', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-secret' },
      body: JSON.stringify({ terms: ['Superbase', 'Versal', 'Next.js'] }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.queued).toHaveLength(2)
    expect(json.jobId).toBe('job-1')
    expect(mockCreateOrGetJob).toHaveBeenCalledWith(expect.anything(), 'generate')
    expect(mockGenerateCandidates).not.toHaveBeenCalled()
  })

  it('generates 1 term immediately and revalidates when generateOneNow is true', async () => {
    mockEnqueueExternalCandidates.mockResolvedValue({
      queued: [{ term: 'Supabase', slug: 'supabase' }],
      alreadyExisting: [],
      excluded: [],
    })

    const req = new NextRequest('https://www.synthszr.com/api/glossary/enqueue-external', {
      method: 'POST',
      headers: { authorization: 'Bearer test-sync-secret' },
      body: JSON.stringify({ terms: ['Superbase'], generateOneNow: true }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.generatedNow).toEqual([{ name: 'Supabase', slug: 'supabase' }])
    expect(mockEnqueueExternalCandidates).toHaveBeenCalledWith(
      expect.anything(),
      ['Superbase'],
      1000,
    )
    expect(mockGenerateCandidates).toHaveBeenCalledWith(expect.anything(), 1, ['supabase'])
    expect(mockRevalidatePath).toHaveBeenCalledWith('/de/glossary')
  })
})
