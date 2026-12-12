import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { NextRequest } from 'next/server'
import {
  buildGoogleImageProviderOptions,
  isNonRetryableImageError,
} from '@/lib/gemini/image-generator'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createAdminClient: vi.fn(),
  put: vi.fn(),
  generateSatiricalImage: vi.fn(),
  applyDithering: vi.fn(),
  whiteToTransparent: vi.fn(),
}))

vi.mock('@/lib/auth/session', () => ({
  getSession: mocks.getSession,
  isAdminRequest: vi.fn().mockResolvedValue(true),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}))

vi.mock('@vercel/blob', () => ({
  put: mocks.put,
}))

vi.mock('@/lib/gemini/image-generator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/gemini/image-generator')>()
  return {
    ...actual,
    generateSatiricalImage: mocks.generateSatiricalImage,
    applyDithering: mocks.applyDithering,
    whiteToTransparent: mocks.whiteToTransparent,
  }
})

let tinyPngBase64 = ''

beforeAll(async () => {
  const buf = await sharp({
    create: { width: 4, height: 4, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .png()
    .toBuffer()
  tinyPngBase64 = buf.toString('base64')
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSession.mockResolvedValue({ isAdmin: true, email: 'admin@synthszr.com' })
  mocks.put.mockResolvedValue({ url: 'https://blob.example/thumb.png' })
  mocks.applyDithering.mockResolvedValue({ base64: tinyPngBase64, mimeType: 'image/png' })
  mocks.whiteToTransparent.mockResolvedValue({ base64: tinyPngBase64, mimeType: 'image/png' })
})

describe('buildGoogleImageProviderOptions', () => {
  it('uses minimal thinking and 1:1 imageConfig for Nano Banana 3 fast thumbnails', () => {
    expect(buildGoogleImageProviderOptions('google/gemini-nano-banana-3', true, 'square')).toEqual({
      responseModalities: ['IMAGE'],
      thinkingConfig: { thinkingLevel: 'minimal' },
      imageConfig: { aspectRatio: '1:1', imageSize: '1K' },
    })
  })

  it('uses 16:9 imageConfig without fast thinking override for Nano Banana 3 covers', () => {
    expect(buildGoogleImageProviderOptions('google/gemini-nano-banana-3', false, 'landscape')).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '16:9', imageSize: '1K' },
    })
  })

  it('uses low thinking and TEXT+IMAGE for gemini-3-pro-image fast mode', () => {
    expect(buildGoogleImageProviderOptions('google/gemini-3-pro-image', true, 'square')).toEqual({
      responseModalities: ['TEXT', 'IMAGE'],
      thinkingConfig: { thinkingLevel: 'low' },
      imageConfig: { aspectRatio: '1:1', imageSize: '1K' },
    })
  })

  it('omits imageConfig for legacy gemini-2.5-flash-image', () => {
    expect(buildGoogleImageProviderOptions('google/gemini-2.5-flash-image', true, 'square')).toEqual({
      responseModalities: ['TEXT', 'IMAGE'],
    })
  })
})

describe('isNonRetryableImageError', () => {
  it('flags permanent safety, billing, and 4xx errors as non-retryable', () => {
    expect(isNonRetryableImageError('400 Your request was rejected by the safety system. safety_violations=[political]')).toBe(true)
    expect(isNonRetryableImageError('429 You have no credits remaining.')).toBe(true)
    expect(isNonRetryableImageError('OPENAI_API_KEY not configured')).toBe(true)
    expect(isNonRetryableImageError('403 Forbidden')).toBe(true)
  })

  it('allows transient 5xx, rate-limit, and timeout errors to retry', () => {
    expect(isNonRetryableImageError('503 Service Unavailable')).toBe(false)
    expect(isNonRetryableImageError('502 Bad Gateway')).toBe(false)
    expect(isNonRetryableImageError('429 Too Many Requests')).toBe(false)
    expect(isNonRetryableImageError('The operation was aborted due to timeout')).toBe(false)
  })
})

describe('DELETE /api/admin/post-images', () => {
  it('excludes article_thumbnail rows by default so cover cleanup cannot delete active thumbnails', async () => {
    const chain = {
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockResolvedValue({ error: null }),
    }
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn().mockReturnValue(chain),
    })

    const { DELETE } = await import('@/app/api/admin/post-images/route')
    const req = new NextRequest('https://www.synthszr.com/api/admin/post-images', {
      method: 'DELETE',
      body: JSON.stringify({
        postId: 'post-1',
        statuses: ['pending', 'generating', 'failed'],
        excludeArticleThumbnails: true,
      }),
    })
    const res = await DELETE(req)
    expect(res.status).toBe(200)
    expect(chain.or).toHaveBeenCalledWith('image_type.is.null,image_type.neq.article_thumbnail')
  })
})

describe('POST /api/generate-article-thumbnails persistence & stale recovery', () => {
  it('inserts a fallback completed row if the generating row was deleted mid-flight before update', async () => {
    mocks.generateSatiricalImage.mockResolvedValue({
      success: true,
      imageBase64: tinyPngBase64,
      mimeType: 'image/png',
      model: 'google/gemini-nano-banana-3',
    })

    const insertCalls: Array<Record<string, unknown>> = []
    let insertCount = 0

    mocks.createAdminClient.mockReturnValue({
      from: vi.fn(() => {
        const builder: Record<string, unknown> = {
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          single: vi.fn(() => {
            if (insertCount === 0) {
              return Promise.resolve({ data: null, error: null })
            }
            if (insertCount === 1) {
              return Promise.resolve({ data: { id: 'img-row-1' }, error: null })
            }
            return Promise.resolve({ data: { id: 'img-row-fallback' }, error: null })
          }),
          insert: vi.fn((payload: Record<string, unknown>) => {
            insertCount++
            insertCalls.push(payload)
            return builder
          }),
          update: vi.fn(() => ({
            eq: vi.fn(() => ({
              select: vi.fn(() => Promise.resolve({ data: [], error: null })),
            })),
          })),
          delete: vi.fn(() => ({
            eq: vi.fn(() => Promise.resolve({ error: null })),
          })),
        }
        return builder
      }),
    })

    const { POST } = await import('@/app/api/generate-article-thumbnails/route')
    const req = new NextRequest('https://www.synthszr.com/api/generate-article-thumbnails', {
      method: 'POST',
      body: JSON.stringify({
        postId: 'post-1',
        articles: [{ index: 0, text: 'OpenAI headline', vote: null }],
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.generated).toBe(1)
    expect(body.results[0]).toMatchObject({
      index: 0,
      success: true,
      imageId: 'img-row-fallback',
      imageUrl: 'https://blob.example/thumb.png',
      model: 'google/gemini-nano-banana-3',
    })
    expect(insertCalls).toHaveLength(2)
    expect(insertCalls[1]).toMatchObject({
      post_id: 'post-1',
      image_url: 'https://blob.example/thumb.png',
      generation_status: 'completed',
      image_type: 'article_thumbnail',
    })
  })

  it('regenerates stale generating rows older than 3 minutes instead of skipping them', async () => {
    mocks.generateSatiricalImage.mockResolvedValue({
      success: true,
      imageBase64: tinyPngBase64,
      mimeType: 'image/png',
      model: 'google/gemini-nano-banana-3',
    })

    const deletedIds: string[] = []
    let phase = 'check'
    mocks.createAdminClient.mockReturnValue({
      from: vi.fn(() => {
        const builder: Record<string, unknown> = {
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          single: vi.fn(() => {
            if (phase === 'check') {
              phase = 'inserted'
              return Promise.resolve({
                data: {
                  id: 'stale-row-1',
                  generation_status: 'generating',
                  created_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
                },
                error: null,
              })
            }
            return Promise.resolve({ data: { id: 'fresh-row-1' }, error: null })
          }),
          delete: vi.fn(() => ({
            eq: vi.fn((_col: string, val: string) => {
              deletedIds.push(val)
              return Promise.resolve({ error: null })
            }),
          })),
          insert: vi.fn(() => builder),
          update: vi.fn(() => ({
            eq: vi.fn(() => ({
              select: vi.fn(() => Promise.resolve({ data: [{ id: 'fresh-row-1' }], error: null })),
            })),
          })),
        }
        return builder
      }),
    })

    const { POST } = await import('@/app/api/generate-article-thumbnails/route')
    const req = new NextRequest('https://www.synthszr.com/api/generate-article-thumbnails', {
      method: 'POST',
      body: JSON.stringify({
        postId: 'post-1',
        articles: [{ index: 0, text: 'Meta headline', vote: null }],
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(deletedIds).toEqual(['stale-row-1'])
    expect(body.results[0]).toMatchObject({
      success: true,
      imageId: 'fresh-row-1',
    })
  })
})
