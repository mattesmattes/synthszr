import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  getSession: vi.fn(),
  gmailGetProfile: vi.fn(),
  gmailConstructor: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: mocks.from }),
}))

vi.mock('@/lib/auth/session', () => ({
  getSession: mocks.getSession,
}))

vi.mock('@/lib/gmail/client', () => ({
  GmailClient: class MockGmailClient {
    constructor(token: string) {
      mocks.gmailConstructor(token)
    }
    getProfile() {
      return mocks.gmailGetProfile()
    }
  },
}))

beforeEach(() => {
  mocks.from.mockReset()
  mocks.getSession.mockReset()
  mocks.getSession.mockResolvedValue({ isAdmin: true, email: 'admin@synthszr.com' })
  mocks.gmailGetProfile.mockReset()
  mocks.gmailConstructor.mockReset()
})

describe('listRecentComments content projection', () => {
  it('omits content column from generated_posts select when section_headline is already populated', async () => {
    const { listRecentComments } = await import('@/lib/comments/recent')
    const selectsByTable: Record<string, string[]> = {}

    const client = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        chain.select = (cols: string) => {
          selectsByTable[table] = [...(selectsByTable[table] ?? []), cols]
          return chain
        }
        for (const m of ['gte', 'neq', 'order', 'eq']) chain[m] = () => chain
        chain.limit = () =>
          Promise.resolve({
            data:
              table === 'post_comments'
                ? [
                    {
                      id: 'c1',
                      post_source: 'generated_posts',
                      post_id: 'p1',
                      display_name: 'Ana',
                      body: 'Good point',
                      section_anchor: 'q-1',
                      section_headline: 'Bereits gespeichert',
                      status: 'published',
                      created_at: '2026-10-25T08:00:00Z',
                    },
                  ]
                : [],
            error: null,
          })
        chain.in = () =>
          Promise.resolve({
            data: table === 'generated_posts' ? [{ id: 'p1', slug: 's', title: 'Titel' }] : [],
            error: null,
          })
        return chain
      },
    } as never

    const res = await listRecentComments(client, { hours: 48, now: new Date('2026-10-25T10:00:00Z') })
    expect(selectsByTable.generated_posts).toEqual(['id, slug, title'])
    expect(res.comments[0].sectionHeadline).toBe('Bereits gespeichert')
  })

  it('includes content column when section_headline is empty and section_anchor is present', async () => {
    const { listRecentComments } = await import('@/lib/comments/recent')
    const selectsByTable: Record<string, string[]> = {}

    const client = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        chain.select = (cols: string) => {
          selectsByTable[table] = [...(selectsByTable[table] ?? []), cols]
          return chain
        }
        for (const m of ['gte', 'neq', 'order', 'eq']) chain[m] = () => chain
        chain.limit = () =>
          Promise.resolve({
            data:
              table === 'post_comments'
                ? [
                    {
                      id: 'c1',
                      post_source: 'generated_posts',
                      post_id: 'p1',
                      display_name: 'Ana',
                      body: 'Good point',
                      section_anchor: 'q-1',
                      section_headline: '',
                      status: 'published',
                      created_at: '2026-10-25T08:00:00Z',
                    },
                  ]
                : [],
            error: null,
          })
        chain.in = () =>
          Promise.resolve({
            data: [
              {
                id: 'p1',
                slug: 's',
                title: 'Titel',
                content: {
                  type: 'doc',
                  content: [
                    {
                      type: 'heading',
                      attrs: { level: 2, queueItemId: 'q-1' },
                      content: [{ type: 'text', text: 'Aus Content gelöst' }],
                    },
                  ],
                },
              },
            ],
            error: null,
          })
        return chain
      },
    } as never

    const res = await listRecentComments(client, { hours: 48, now: new Date('2026-10-25T10:00:00Z') })
    expect(selectsByTable.generated_posts).toEqual(['id, slug, title, content'])
    expect(res.comments[0].sectionHeadline).toBe('Aus Content gelöst')
  })
})

describe('GET /api/gmail/status?quick=1', () => {
  // Leer → Default-Postfach synthszrinbox@gmail.com, unabhängig von .env.local.
  beforeEach(() => { vi.stubEnv('GMAIL_NEWSLETTER_ACCOUNT', '') })
  afterEach(() => { vi.unstubAllEnvs() })

  function storedToken(email: string) {
    mocks.from.mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          email,
          updated_at: '2026-12-06T08:00:00.000Z',
          refresh_token: 'refresh-tok',
        },
        error: null,
      }),
    }))
  }

  it('returns updatedAt without invoking GmailClient.getProfile', async () => {
    storedToken('synthszrinbox@gmail.com')

    const { GET } = await import('@/app/api/gmail/status/route')
    const res = await GET(new NextRequest('https://www.synthszr.com/api/gmail/status?quick=1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({
      connected: true,
      email: 'synthszrinbox@gmail.com',
      expectedEmail: 'synthszrinbox@gmail.com',
      updatedAt: '2026-12-06T08:00:00.000Z',
    })
    expect(mocks.gmailConstructor).not.toHaveBeenCalled()
    expect(mocks.gmailGetProfile).not.toHaveBeenCalled()
  })

  it('meldet ein fremdes Konto auch im Schnellpfad als nicht verbunden', async () => {
    storedToken('news@synthszr.com')

    const { GET } = await import('@/app/api/gmail/status/route')
    const res = await GET(new NextRequest('https://www.synthszr.com/api/gmail/status?quick=1'))
    const body = await res.json()

    expect(body).toMatchObject({
      connected: false,
      email: 'news@synthszr.com',
      expectedEmail: 'synthszrinbox@gmail.com',
    })
    expect(body.error).toContain('Falsches Konto verbunden')
    expect(mocks.gmailConstructor).not.toHaveBeenCalled()
  })
})

describe('GET /api/admin/translations batched enrichment', () => {
  it('batches generated_posts and static_pages lookups via .in instead of N+1 .single calls', async () => {
    const queueRows = [
      { id: 'q1', status: 'pending', target_language: 'en', content_type: 'generated_post', content_id: 'gp-1' },
      { id: 'q2', status: 'completed', target_language: 'cs', content_type: 'generated_post', content_id: 'gp-2' },
      { id: 'q3', status: 'completed', target_language: 'en', content_type: 'generated_post', content_id: 'gp-1' },
      { id: 'q4', status: 'pending', target_language: 'en', content_type: 'static_page', content_id: 'sp-1' },
    ]

    const inCalls: Array<{ table: string; ids: unknown[] }> = []
    const singleMock = vi.fn()

    mocks.from.mockImplementation((table: string) => {
      const state: { isRange?: boolean; isHead?: boolean } = {}
      const chain: Record<string, unknown> = {
        select: vi.fn((_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) state.isHead = true
          return chain
        }),
        eq: vi.fn(() => chain),
        order: vi.fn(() => chain),
        single: singleMock,
        in: vi.fn((_col: string, ids: unknown[]) => {
          inCalls.push({ table, ids })
          if (table === 'generated_posts') {
            return Promise.resolve({
              data: [
                { id: 'gp-1', title: 'First AI Post', slug: 'first-ai-post' },
                { id: 'gp-2', title: 'Second AI Post', slug: 'second-ai-post' },
              ],
              error: null,
            })
          }
          if (table === 'static_pages') {
            return Promise.resolve({
              data: [{ id: 'sp-1', title: 'About', slug: 'about' }],
              error: null,
            })
          }
          return Promise.resolve({ data: [], error: null })
        }),
        range: vi.fn(() => {
          state.isRange = true
          return Promise.resolve({ data: queueRows, error: null })
        }),
        then: (resolve: (v: unknown) => void) => {
          if (state.isHead) return resolve({ count: 5, error: null })
          return resolve({ data: queueRows, error: null })
        },
      }
      return chain
    })

    const { GET } = await import('@/app/api/admin/translations/route')
    const res = await GET(new NextRequest('https://www.synthszr.com/api/admin/translations'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(singleMock).not.toHaveBeenCalled()
    expect(inCalls).toEqual([
      { table: 'generated_posts', ids: ['gp-1', 'gp-2'] },
      { table: 'static_pages', ids: ['sp-1'] },
    ])
    expect(body.queueItems[0].generated_posts).toEqual({ id: 'gp-1', title: 'First AI Post', slug: 'first-ai-post' })
    expect(body.queueItems[1].generated_posts).toEqual({ id: 'gp-2', title: 'Second AI Post', slug: 'second-ai-post' })
    expect(body.queueItems[3].static_pages).toEqual({ id: 'sp-1', title: 'About', slug: 'about' })
  })
})

describe('getQueueStats head-count queries', () => {
  it('computes exact counts and oldestSelectedAt from parallel head-count + limit(1) queries', async () => {
    mocks.from.mockImplementation(() => {
      const filters: Array<string> = []
      const chain: Record<string, unknown> = {
        select: vi.fn((cols: string) => {
          filters.push(`select:${cols}`)
          return chain
        }),
        gte: vi.fn((col: string) => {
          filters.push(`gte:${col}`)
          return chain
        }),
        eq: vi.fn((col: string, val: unknown) => {
          filters.push(`eq:${col}=${val}`)
          return chain
        }),
        or: vi.fn(() => {
          filters.push('or')
          return chain
        }),
        lt: vi.fn((col: string) => {
          filters.push(`lt:${col}`)
          return chain
        }),
        not: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        maybeSingle: vi.fn(() =>
          Promise.resolve({ data: { selected_at: '2026-12-06T11:00:00.000Z' }, error: null }),
        ),
        then: (resolve: (v: unknown) => void) => {
          if (filters.includes('eq:status=pending') && filters.includes('or')) {
            return resolve({ count: 120, error: null })
          }
          if (filters.includes('eq:status=pending') && filters.includes('lt:expires_at')) {
            return resolve({ count: 14, error: null })
          }
          if (filters.includes('eq:status=expired')) {
            return resolve({ count: 6, error: null })
          }
          if (filters.includes('eq:status=used')) {
            return resolve({ count: 35, error: null })
          }
          if (filters.includes('eq:status=skipped')) {
            return resolve({ count: 10, error: null })
          }
          if (filters.includes('eq:status=selected')) {
            return resolve({ count: 8, error: null })
          }
          return resolve({ count: 185, error: null })
        },
      }
      return chain
    })

    const { getQueueStats } = await import('@/lib/news-queue/service')
    const stats = await getQueueStats()

    expect(stats).toEqual({
      pending: 120,
      selected: 8,
      used: 35,
      expired: 20,
      skipped: 10,
      total: 185,
      oldestSelectedAt: '2026-12-06T11:00:00.000Z',
    })
  })
})
