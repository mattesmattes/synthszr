import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { TTSSettings } from '@/lib/tts/openai-tts'
import { pcm16ToWav } from '@/lib/audio/wav'
import { prepareProduction, reserveProduction } from '@/lib/podcast/automatic-production'
import { GET } from '@/app/api/podcast/jobs/process/route'
import { extractEpisodeMemory } from '@/lib/podcast/memory'

const mock = vi.hoisted(() => ({
  after: vi.fn(), put: vi.fn(), render: vi.fn(), recognize: vi.fn(), client: vi.fn(),
  advance: vi.fn(), extract: vi.fn(),
}))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: mock.after }))
vi.mock('@/lib/auth/session', () => ({ getSession: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mock.client }))
vi.mock('@/lib/tts/openai-tts', () => ({ getTTSSettings: async () => ({ mixing_settings: { intro_enabled: false, outro_enabled: false } }) }))
vi.mock('@/lib/tts/render-line', () => ({ renderLine: mock.render, defaultModelFor: vi.fn() }))
vi.mock('@/lib/tts/local-transcript', () => ({ transcribeLocal: mock.recognize }))
vi.mock('@vercel/blob', () => ({ put: mock.put }))
vi.mock('@/lib/podcast/personality', () => ({ getPersonalityState: async () => ({ episode_count: 356 }), advanceState: mock.advance }))
vi.mock('@/lib/ai/model-config', () => ({ getModelForUseCase: async () => 'test' }))
vi.mock('@/lib/ai/usage-log', () => ({ withUsageLogging: (c: unknown) => c }))
vi.mock('@/lib/embeddings/generator', () => ({ generateEmbedding: async () => [] }))
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: mock.extract } } }))

const settings = { tts_enabled: true, podcast_tts_provider: 'openai', tts_model: 'gpt-realtime-2.1-mini',
  podcast_host_voice_en: 'shimmer', podcast_guest_voice_en: 'ash' } as TTSSettings
const script = 'HOST: [dry] Testing.\nGUEST: Ready.'
const id = 'p357'
const request = (token = 'test-token') => new NextRequest('https://test.invalid/api/podcast/jobs/process',
  { headers: { authorization: 'Bearer ' + token } })
type Row = Record<string, unknown>

// A fresh in-memory query per call, including conditional updates. Real route,
// parsing, signal checks, mixing, frame count and memory verification run here.
function database() {
  const tables: Record<string, Row[]> = {
    generated_posts: [{ id, status: 'published' }], post_podcasts: [], podcast_jobs: [],
    podcast_audio_files: [], podcast_episode_memory: [], podcast_personality_state: [], settings: [],
  }
  const db = { from(name: string) {
    const rows = tables[name]
    const filters: ((row: Row) => boolean)[] = []
    let update: Row | undefined, single = false
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq(key: string, value: unknown) { filters.push(row => row[key] === value); return q },
      not(key: string) { filters.push(row => row[key] != null); return q },
      in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return q },
      single() { single = true; return q }, maybeSingle() { single = true; return q },
      update(patch: Row) { update = patch; return q },
      insert(row: Row) {
        if (rows.some(r => r.id === row.id)) return { error: { code: '23505' } }
        rows.push(row)
        return { error: null }
      },
      upsert(value: Row | Row[]) { rows.push(...[value].flat()); return q },
      then(resolve: (res: unknown) => void) {
        const matches = rows.filter(row => filters.every(test => test(row)))
        if (update) for (const row of matches) Object.assign(row, update)
        resolve({ data: single ? matches[0] ?? null : matches, error: null })
      },
    }
    return q
  } }
  mock.client.mockReturnValue(db)
  return { tables, db: db as never }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CRON_SECRET', 'test-token')
  vi.stubEnv('ANTHROPIC_API_KEY', 'test')
  const signal = Int16Array.from({ length: 24000 }, (_, i) => Math.round(5000 * Math.sin(i * .08)))
  mock.render.mockResolvedValue({ format: 'wav', buffer: pcm16ToWav(Buffer.from(signal.buffer)), contentType: 'audio/wav' })
  mock.recognize.mockResolvedValueOnce('Testing.').mockResolvedValueOnce('Ready.')
  mock.put.mockResolvedValue({ url: 'https://test.invalid/audio' })
  mock.extract.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
    topics_covered: ['test'], host_positions: [], guest_positions: [], running_gags_introduced: [],
    running_gags_called_back: [], key_moments: [], open_threads: [], tone_summary: 'dry',
  }) }] })
})
afterEach(() => vi.unstubAllEnvs())

describe('automatic podcast production', () => {
  it('runs once from a published post through a verified master and stored memory', async () => {
    const { db, tables } = database()
    const attempts = await Promise.all([reserveProduction(db, id, settings), reserveProduction(db, id, settings)])
    expect(attempts.sort()).toEqual(['reserved', 'skipped'])
    await prepareProduction(db, id, async () => Response.json({ script }))
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'pending', total_lines: 2, host_voice_id: 'shimmer', guest_voice_id: 'ash' })
    const results = await Promise.all([GET(request()), GET(request())])
    expect(results.map(r => r.status)).toEqual([200, 200])
    expect(mock.render).toHaveBeenCalledTimes(2)
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'completed', progress: 100, duration_seconds: 2 })
    expect(tables.post_podcasts.map(r => r.locale)).toEqual(['de', 'en', 'cs', 'nds'])
    expect(mock.advance).toHaveBeenCalledTimes(1)
    expect(mock.after).toHaveBeenCalledOnce()
    await mock.after.mock.calls[0][0]()
    expect(tables.podcast_episode_memory[0]).toMatchObject({ job_id: id, episode_number: 357, post_id: id })
    expect(mock.extract.mock.calls[0][0].messages[0].content).toContain('HOST: Testing.')
    expect(await reserveProduction(db, id, settings)).toBe('skipped')
  })

  it('does not start on a draft, a disabled setting, an unauthorized tick, or a Studio job', async () => {
    const { db, tables } = database()
    expect((await GET(request('invalid'))).status).toBe(401)
    expect(await reserveProduction(db, id, { ...settings, tts_enabled: false })).toBe('disabled')
    tables.generated_posts[0].status = 'draft'
    expect(await reserveProduction(db, id, settings)).toBe('skipped')
    tables.podcast_jobs.push({ status: 'pending', id: 'test', script })
    await GET(request())
    expect(mock.render).not.toHaveBeenCalled()
    expect(tables.podcast_jobs[0].status).toBe('pending')
  })

  it('stops before recording on editorial failure and before linking on audio failure', async () => {
    const { db, tables } = database()
    await reserveProduction(db, id, settings)
    await prepareProduction(db, id, async () => Response.json({ error: 'truncated' }, { status: 422 }))
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'failed', error_message: 'truncated' })
    await GET(request())
    expect(mock.render).not.toHaveBeenCalled()
    Object.assign(tables.podcast_jobs[0], { script: 'HOST: Testing.', status: 'pending', total_lines: 1 })
    mock.recognize.mockReset().mockResolvedValue('Sorry, no.')
    expect((await GET(request())).status).toBe(500)
    expect(mock.render).toHaveBeenCalledTimes(3)
    expect(tables.podcast_jobs[0].status).toBe('failed')
    expect(mock.put).not.toHaveBeenCalled()
    expect(tables.post_podcasts).toEqual([])
    expect(mock.advance).not.toHaveBeenCalled()
    expect(mock.after).not.toHaveBeenCalled()
  })

  it('does not count a write returning an unrelated memory row as success', async () => {
    const { tables } = database()
    tables.podcast_episode_memory.push({ job_id: 'wrong' })
    expect(await extractEpisodeMemory({ jobId: id, postId: id, episodeNumber: 357, locale: 'en', script })).toBe(false)
  })
})
