import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  generateEmbedding: vi.fn(),
}))

vi.mock('@/lib/embeddings/generator', () => ({
  generateEmbedding: mocks.generateEmbedding,
  prepareTextForEmbedding: (title: string, content: string) => `${title} ${content}`.trim(),
}))

const shortRows = [
  { id: '1', title: 'Hi', content: '' },
  { id: '2', title: 'Ok', content: 'x' },
]

let selectCalls = 0

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const api: Record<string, unknown> = new Proxy({}, {
        get(_t, prop: string) {
          if (prop === 'then') {
            return (res: (v: unknown) => void) => {
              selectCalls++
              res({ data: shortRows, count: shortRows.length, error: null })
            }
          }
          return (_arg?: unknown, opts?: { count?: string; head?: boolean }) => {
            if (prop === 'select' && opts?.head) {
              return {
                is: () => Promise.resolve({ count: shortRows.length, error: null }),
              }
            }
            return api
          }
        },
      })
      return api
    },
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  selectCalls = 0
})

describe('backfillMissingEmbeddings (#18)', () => {
  it('terminates cleanly when maxBatches=0 and remaining rows are too short (<10 chars)', async () => {
    const { backfillMissingEmbeddings } = await import('@/lib/embeddings/backfill')
    const result = await backfillMissingEmbeddings(10, 0)
    expect(result.processed).toBe(0)
    expect(result.errors).toBe(0)
    expect(selectCalls).toBe(1)
    expect(mocks.generateEmbedding).not.toHaveBeenCalled()
  })
})
