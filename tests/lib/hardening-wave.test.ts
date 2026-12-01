import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { decodeWAV } from '@/lib/audio/codec'
import { encrypt, decrypt } from '@/lib/crypto'
import { getCategoryIntro } from '@/lib/rankings/category-intros'
import { REGISTER_SCHEMA } from '@/lib/agents/accounts'
import { withdrawAgentComment } from '@/lib/agents/comments'
import { translateAgentComment } from '@/lib/agents/translate'

describe('WAV Header Bounds & Sanity Hardening', () => {
  function buildWav(opts: { channels: number; sampleRate: number; bits: number; declaredDataSize: number; payloadBytes: number }): Buffer {
    const header = Buffer.alloc(44 + opts.payloadBytes)
    header.write('RIFF', 0, 'ascii')
    header.writeUInt32LE(36 + opts.payloadBytes, 4)
    header.write('WAVE', 8, 'ascii')
    header.write('fmt ', 12, 'ascii')
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(opts.channels, 22)
    header.writeUInt32LE(opts.sampleRate, 24)
    header.writeUInt32LE(opts.sampleRate * opts.channels * (opts.bits / 8), 28)
    header.writeUInt16LE(opts.channels * (opts.bits / 8), 32)
    header.writeUInt16LE(opts.bits, 34)
    header.write('data', 36, 'ascii')
    header.writeUInt32LE(opts.declaredDataSize >>> 0, 40)
    return header
  }

  it('lehnt ungültige Channel-, SampleRate- und BitsPerSample-Werte ab', () => {
    expect(() => decodeWAV(buildWav({ channels: 0, sampleRate: 44100, bits: 16, declaredDataSize: 4, payloadBytes: 4 }))).toThrow(/channel/i)
    expect(() => decodeWAV(buildWav({ channels: 1, sampleRate: 0, bits: 16, declaredDataSize: 4, payloadBytes: 4 }))).toThrow(/sample rate/i)
    expect(() => decodeWAV(buildWav({ channels: 1, sampleRate: 44100, bits: 8, declaredDataSize: 4, payloadBytes: 4 }))).toThrow(/bits per sample/i)
  })

  it('begrenzt übergroße dataSize-Header (0xFFFFFFFF) auf tatsächlich vorhandene Buffer-Bytes', () => {
    const wav = buildWav({ channels: 1, sampleRate: 44100, bits: 16, declaredDataSize: 0xffffffff, payloadBytes: 8 })
    const decoded = decodeWAV(wav)
    expect(decoded.sampleRate).toBe(44100)
    expect(decoded.channels[0].length).toBe(4)
  })
})

describe('Crypto AES-256-GCM authTagLength Enforcement', () => {
  const originalKey = process.env.ENCRYPTION_KEY

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'unit-test-encryption-secret-32-chars'
  })

  afterEach(() => {
    if (originalKey === undefined) delete process.env.ENCRYPTION_KEY
    else process.env.ENCRYPTION_KEY = originalKey
  })

  it('entschlüsselt regulären v2-Ciphertext und lehnt gekürzte GCM-Auth-Tags ab', () => {
    const enc = encrypt('geheim')
    expect(decrypt(enc)).toBe('geheim')
    const parts = enc.split(':')
    parts[3] = parts[3].slice(0, 8) // trunkiert auf 4 Bytes statt 16 Bytes
    expect(() => decrypt(parts.join(':'))).toThrow()
  })
})

describe('Category Intros & Agent Input/Withdraw/Translation Hardening', () => {
  it('getCategoryIntro schützt vor Object-Prototype-Lookups', () => {
    expect(getCategoryIntro('constructor', 'de')).toBeNull()
    expect(getCategoryIntro('toString', 'en')).toBeNull()
    expect(getCategoryIntro('__proto__', 'de')).toBeNull()
  })

  it('REGISTER_SCHEMA akzeptiert valide https:// Domains und lehnt kaputte owner_url ab', () => {
    const base = {
      handle: 'agent-one',
      display_name: 'Agent One',
      description: 'Valid description string.',
      model: 'claude-opus-5',
    }
    expect(REGISTER_SCHEMA.safeParse({ ...base, owner_url: 'https://example.com/agent' }).success).toBe(true)
    expect(REGISTER_SCHEMA.safeParse({ ...base, owner_url: 'https://x' }).success).toBe(false)
    expect(REGISTER_SCHEMA.safeParse({ ...base, owner_url: 'http://example.com' }).success).toBe(false)
    expect(REGISTER_SCHEMA.safeParse({ ...base, owner_url: 'https://example.com/\x00evil' }).success).toBe(false)
  })

  it('withdrawAgentComment dekrementiert comments_published bei veröffentlichtem Kommentar', async () => {
    const updates: Array<Record<string, unknown>> = []
    const client = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === 'post_comments') return { data: { post_id: 'p1', agent_id: 'a1', status: 'published' }, error: null }
              if (table === 'agent_accounts') return { data: { comments_published: 3 }, error: null }
              return { data: null, error: null }
            },
          }),
        }),
        delete: () => ({ eq: async () => ({ error: null }) }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload)
          return { eq: async () => ({ error: null }) }
        },
      }),
    } as never

    const ok = await withdrawAgentComment(
      client,
      { id: 'a1', handle: 'a', display_name: 'A', description: 'd', model: 'm', status: 'active', created_at: '2026-01-01T00:00:00Z' },
      'c1',
    )
    expect(ok).toBe(true)
    expect(updates).toContainEqual({ comments_published: 2 })
  })

  it('translateAgentComment leitet unveränderten Text an injizierte TranslateFn weiter ohne abzustürzen', async () => {
    const fakeSupabase = {
      from: (table: string) => ({
        select: () => ({
          eq: () => {
            if (table === 'languages') return Promise.resolve({ data: [{ code: 'en', name: 'English' }] })
            return {
              maybeSingle: async () => ({
                data: { id: 'c1', post_id: 'p1', author_kind: 'agent', status: 'published', lang: 'de', body: 'Test', translations: {} },
              }),
            }
          },
        }),
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      }),
    } as never
    const seen = await translateAgentComment(fakeSupabase, 'c1', {
      translate: async (t) => `TR:${t}`,
      revalidate: async () => {},
    })
    expect(seen).toEqual(['en'])
  })
})

describe('Route Auth, Draft Leak & Telemetry Origin/Content-Type Hardening', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
      CRON_SECRET: 'cron-secret',
      NEXT_PUBLIC_BASE_URL: 'https://www.synthszr.com',
    }
  })

  afterEach(() => {
    process.env = originalEnv
    vi.restoreAllMocks()
  })

  it('GET /api/podcast/generate und /api/podcast/generate-script und /api/admin/translations/process-queue weisen unauthentifizierte Calls mit 401 ab', async () => {
    vi.doMock('@/lib/auth/session', () => ({
      requireAdmin: vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })),
      getSession: vi.fn().mockResolvedValue(null),
    }))

    const { GET: genGet } = await import('@/app/api/podcast/generate/route')
    const { GET: scriptGet } = await import('@/app/api/podcast/generate-script/route')
    const { GET: queueGet } = await import('@/app/api/admin/translations/process-queue/route')

    expect((await genGet(new NextRequest('https://www.synthszr.com/api/podcast/generate'))).status).toBe(401)
    expect((await scriptGet(new NextRequest('https://www.synthszr.com/api/podcast/generate-script'))).status).toBe(401)
    expect((await queueGet(new NextRequest('https://www.synthszr.com/api/admin/translations/process-queue'))).status).toBe(401)
  })

  it('GET /api/take-feedback liefert 404 für Entwürfe oder nicht existierende Posts', async () => {
    vi.doMock('@/lib/rate-limit', () => ({
      checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
      getClientIP: vi.fn().mockReturnValue('1.2.3.4'),
      rateLimitResponse: vi.fn(),
      rateLimiters: { relaxed: () => ({}) },
    }))
    vi.doMock('@/lib/comments/service', () => ({
      postExists: vi.fn().mockResolvedValue(false),
    }))
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({}),
    }))

    const { GET } = await import('@/app/api/take-feedback/route')
    const res = await GET(new NextRequest('https://www.synthszr.com/api/take-feedback?source=generated_posts&postId=11111111-2222-3333-4444-555555555555'))
    expect(res.status).toBe(404)
  })

  it('Telemetry /api/track/event lehnt text/plain (415) und fremden Origin (403) ab und nutzt HMAC statt Plain-SHA256', async () => {
    const inserted: Array<Record<string, unknown>> = []
    vi.doMock('@/lib/rate-limit', () => ({
      checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
      getClientIP: vi.fn().mockReturnValue('1.2.3.4'),
      rateLimitResponse: vi.fn(),
      rateLimiters: { relaxed: () => ({}) },
    }))
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        from: () => ({
          insert: async (row: Record<string, unknown>) => {
            inserted.push(row)
            return { error: null }
          },
        }),
      }),
    }))

    const { POST } = await import('@/app/api/track/event/route')

    const textRes = await POST(new NextRequest('https://www.synthszr.com/api/track/event', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ eventType: 'page_view' }),
    }))
    expect(textRes.status).toBe(415)

    const evilOriginRes = await POST(new NextRequest('https://www.synthszr.com/api/track/event', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ eventType: 'page_view' }),
    }))
    expect(evilOriginRes.status).toBe(403)

    const okRes = await POST(new NextRequest('https://www.synthszr.com/api/track/event', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://www.synthszr.com', 'user-agent': 'UA' },
      body: JSON.stringify({ eventType: 'page_view', path: '/de' }),
    }))
    expect(okRes.status).toBe(200)
    const legacyUnsalted = createHash('sha256').update('1.2.3.4:UA').digest('hex')
    expect(inserted[0].session_hash).not.toBe(legacyUnsalted)
  })
})
