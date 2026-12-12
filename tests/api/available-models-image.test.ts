import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isFavoriteModel } from '@/components/admin/settings/types'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getFullModelConfig: vi.fn(),
}))

vi.mock('@/lib/auth/session', () => ({
  getSession: mocks.getSession,
}))

vi.mock('@/lib/ai/model-config', () => ({
  getFullModelConfig: mocks.getFullModelConfig,
  saveModelConfig: vi.fn(),
}))

const originalGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY
const originalFetch = global.fetch

beforeEach(() => {
  mocks.getSession.mockResolvedValue({ isAdmin: true, email: 'admin@synthszr.com' })
  mocks.getFullModelConfig.mockResolvedValue({ image_generation: 'google/gemini-3-pro-image' })
})

afterEach(() => {
  if (originalGoogleKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY
  else process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalGoogleKey
  global.fetch = originalFetch
})

describe('GET /api/admin/available-models image models', () => {
  it('returns curated image models including google/gemini-nano-banana-3 and excludes nano-banana from text models', async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-google-key'
    global.fetch = vi.fn().mockImplementation((url: unknown) => {
      const target = String(url)
      if (target.includes('generativelanguage.googleapis.com')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              models: [
                { name: 'models/gemini-2.5-pro' },
                { name: 'models/gemini-nano-banana-3' },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    }) as unknown as typeof fetch

    const { GET } = await import('@/app/api/admin/available-models/route')
    const res = await GET(new Request('https://www.synthszr.com/api/admin/available-models?refresh=true'))
    expect(res.status).toBe(200)

    const body = await res.json()
    const imageModels = (body.models as Array<{ id: string; category?: string }>).filter(
      (m) => m.category === 'image',
    )
    const textModels = (body.models as Array<{ id: string; category?: string }>).filter(
      (m) => (m.category ?? 'text') === 'text',
    )

    expect(imageModels.map((m) => m.id)).toEqual([
      'google/gemini-3-pro-image',
      'google/gemini-nano-banana-3',
      'openai/gpt-image-2',
    ])
    expect(textModels.some((m) => m.id.includes('nano-banana'))).toBe(false)
    expect(textModels.some((m) => m.id === 'gemini-2.5-pro')).toBe(true)
  })

  it('marks google/gemini-nano-banana-3 as favorite model', () => {
    expect(isFavoriteModel('google/gemini-nano-banana-3')).toBe(true)
  })
})
