import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { readFileSync } from 'node:fs'
import { pcm16ToWav } from '@/lib/audio/wav'
import * as worker from '@/app/api/podcast/jobs/process/route'
import { POST as createJob } from '@/app/api/podcast/jobs/route'
import { POST as generateScript } from '@/app/api/podcast/generate-script/route'
import { GET as advance } from '@/app/api/podcast/jobs/advance/route'
import { GET as readStudio } from '@/app/api/podcast/jobs/studio/route'
import { GET as readJob } from '@/app/api/podcast/jobs/[jobId]/route'
import { POST as resumeJob } from '@/app/api/podcast/jobs/[jobId]/resume/route'
import { recordPodcastJob } from '@/lib/podcast/record-job'
import { extractEpisodeMemory } from '@/lib/podcast/memory'

const mock = vi.hoisted(() => ({
  after: vi.fn(), put: vi.fn(), render: vi.fn(), recognize: vi.fn(), client: vi.fn(),
  advance: vi.fn(), extract: vi.fn(), session: vi.fn(), generate: vi.fn(), metadata: vi.fn(),
}))
vi.mock('@/lib/podcast/generate-studio-script', () => ({ generateStudioScript: mock.generate }))
vi.mock('@/lib/podcast/episode-metadata', () => ({ translateEpisodeMetadata: mock.metadata }))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: mock.after }))
vi.mock('@/lib/auth/session', () => ({ getSession: mock.session, requireAdmin: async () => null }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mock.client }))
vi.mock('@/lib/tts/openai-tts', () => ({ getTTSSettings: async () => ({ mixing_settings: { intro_enabled: false, outro_enabled: false } }) }))
vi.mock('@/lib/tts/render-line', () => ({ renderLine: mock.render, defaultModelFor: vi.fn() }))
vi.mock('@/lib/tts/local-transcript', () => ({ transcribeLocal: mock.recognize, releaseRecognizer: async () => {} }))
vi.mock('@vercel/blob', () => ({ put: mock.put }))
vi.mock('@/lib/podcast/personality', () => ({ getPersonalityState: async () => ({ episode_count: 356 }), advanceState: mock.advance }))
vi.mock('@/lib/ai/model-config', () => ({ getModelForUseCase: async () => 'test' }))
vi.mock('@/lib/ai/usage-log', () => ({ withUsageLogging: (c: unknown) => c }))
vi.mock('@/lib/embeddings/generator', () => ({ generateEmbedding: async () => [] }))
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: mock.extract } } }))

const script = 'HOST: [dry] Testing.\nGUEST: Ready.'
const id = 'p357'
const request = (body: object) => new NextRequest('https://test.invalid/api/podcast/jobs/process', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

async function studioJob(postId?: string) {
  const response = await createJob(request({
    script, hostVoiceId: 'shimmer', guestVoiceId: 'ash', provider: 'openai',
    model: 'gpt-realtime-2.1-mini', sourceLocale: 'en', postId,
  }))
  expect(response.status).toBe(200)
  return (await response.json()).jobId as string
}
type Row = Record<string, unknown>

// A fresh in-memory query per call, including conditional updates. Real route,
// parsing, signal checks, mixing, frame count and memory verification run here.
function database() {
  const tables: Record<string, Row[]> = {
    generated_posts: [{ id, title: 'Robot bakery', status: 'published' }], post_podcasts: [], podcast_jobs: [],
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
        if (row.created_by && rows.some(r => r.created_by === row.created_by && ['pending', 'processing'].includes(String(r.status)))) {
          return { select: () => ({ single: () => ({ error: { code: '23505' } }) }) }
        }
        const created = { id: 'manual-' + rows.length, ...row }
        rows.push(created)
        filters.push(r => r.id === created.id)
        return q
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
  return { tables }
}

beforeEach(() => {
  vi.resetAllMocks()
  mock.session.mockResolvedValue({ user: 'admin' })
  mock.metadata.mockResolvedValue({ title: 'The bakery', subtitle: 'Robots', description: 'Robots at work.' })
  vi.stubEnv('ANTHROPIC_API_KEY', 'test')
  vi.stubEnv('CRON_SECRET', 'tick-secret')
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

describe('manual Studio production', () => {
  it('neither starts on publish nor schedules recordings, including requests from stale editors', async () => {
    const editor = readFileSync('app/admin/generated-articles/edit/[id]/page.tsx', 'utf8')
    expect(editor).not.toContain('/api/podcast/')
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8'))
    expect(crons).not.toContainEqual(expect.objectContaining({ path: '/api/podcast/jobs/process' }))
    expect(Object.keys(worker)).not.toContain('GET')
    const result = await generateScript(request({ postId: id, autoProduce: true }))
    expect(result.status).toBe(410)
    expect(mock.client).not.toHaveBeenCalled()
    expect(mock.after).not.toHaveBeenCalled()
  })

  it('requires a session and the requested Studio job, ignoring legacy reservations', async () => {
    const { tables } = database()
    tables.podcast_jobs.push({ id, status: 'pending', created_by: 'podcast-on-publish', script })
    const jobId = await studioJob(id)
    mock.session.mockResolvedValueOnce(null)
    expect((await worker.POST(request({ jobId }))).status).toBe(401)
    expect((await worker.POST(request({}))).status).toBe(400)
    expect((await worker.POST(request({ jobId: ' ' }))).status).toBe(400)
    expect((await worker.POST(request({ jobId: id }))).status).toBe(410)
    expect(tables.podcast_jobs.map(j => j.status)).toEqual(['pending', 'pending'])
    expect(mock.render).not.toHaveBeenCalled()
  })

  it('runs a Studio job once through a verified master and stored memory', async () => {
    const { tables } = database()
    const jobId = await studioJob(id)
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'pending', total_lines: 2, host_voice_id: 'shimmer', guest_voice_id: 'ash' })
    const results = await Promise.all([worker.POST(request({ jobId })), worker.POST(request({ jobId }))])
    expect(results.map(r => r.status)).toEqual([200, 200])
    expect(mock.render).toHaveBeenCalledTimes(2)
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'completed', progress: 100, duration_seconds: 2 })
    expect(tables.post_podcasts.map(r => r.locale)).toEqual(['de', 'en', 'cs', 'nds'])
    expect(mock.advance).toHaveBeenCalledTimes(1)
    expect(mock.after).toHaveBeenCalledOnce()
    await mock.after.mock.calls[0][0]()
    expect(tables.podcast_episode_memory[0]).toMatchObject({ job_id: jobId, episode_number: 357, post_id: id })
    expect(mock.extract.mock.calls[0][0].messages[0].content).toContain('HOST: Testing.')
  })

  it('checks a preview without linking it or changing the next episode', async () => {
    const { tables } = database()
    const jobId = await studioJob()
    expect((await worker.POST(request({ jobId }))).status).toBe(200)
    expect(mock.recognize).toHaveBeenCalledTimes(2)
    expect(tables.post_podcasts).toEqual([])
    expect(mock.advance).not.toHaveBeenCalled()
    expect(mock.after).not.toHaveBeenCalled()
  })

  it('stops before linking on audio failure', async () => {
    const { tables } = database()
    const jobId = await studioJob(id)
    Object.assign(tables.podcast_jobs[0], { script: 'HOST: Testing.', total_lines: 1 })
    mock.recognize.mockReset().mockResolvedValue('Sorry, no.')
    expect((await worker.POST(request({ jobId }))).status).toBe(500)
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

const jobId = '2f660b5c-afcb-4fd4-afbd-cfa24a387130'
const tick = () => advance(new NextRequest('https://test.invalid/api/podcast/jobs/advance', {
  headers: { authorization: 'Bearer tick-secret' },
}))
const submit = (testRun = false, key = jobId) => createJob(request({
  hostVoiceId: 'shimmer', guestVoiceId: 'ash', provider: 'openai', model: 'gpt-realtime-2.1-mini',
  studio: { id: key, postId: id, locale: 'en', durationMinutes: 15, smalltalkTopic: 'Robot bakery', testRun },
}))
const phase = async () => (await (await readStudio(request({}))).json()).job.studio_phase

describe('Studio background production', () => {
  it('uses only an explicit Studio job, including after disconnect and competing starts and ticks', async () => {
    const { tables } = database()
    expect((await advance(request({}))).status).toBe(401)
    expect((await submit()).status).toBe(202)
    expect(await phase()).toBe('queued')
    expect(mock.generate).not.toHaveBeenCalled()
    expect(await (await submit(false, '6f660b5c-afcb-4fd4-afbd-cfa24a387130')).json()).toMatchObject({ existing: true, jobId })
    expect(tables.podcast_jobs).toHaveLength(1)
    expect(mock.after).toHaveBeenCalledOnce()
    mock.generate.mockImplementation(async (body, report) => {
      expect(body).toMatchObject({ smalltalkTopic: 'Robot bakery', postId: id, locale: 'en', durationMinutes: 15 })
      await report('directing')
      expect(await phase()).toBe('directing')
      await report('reviewing')
      expect(await phase()).toBe('reviewing')
      return Response.json({ script, editorial: { issues: [] } })
    })
    // No browser callback after the initial POST.
    await Promise.all([mock.after.mock.calls[0][0](), tick()])
    expect(mock.generate).toHaveBeenCalledOnce()
    expect(await phase()).toBe('audio_pending')
    expect((await worker.POST(request({ jobId }))).status).toBe(409)
    expect(mock.render).not.toHaveBeenCalled()
    await Promise.all([tick(), tick()])
    expect(mock.render).toHaveBeenCalledTimes(2)
    expect(await phase()).toBe('done')
    const result = await readJob(request({}), { params: Promise.resolve({ jobId }) })
    expect(await result.json()).toMatchObject({ status: 'completed', progress: 100, script, audioUrl: 'https://test.invalid/audio' })
    expect(tables.podcast_episode_memory).toHaveLength(1)
    expect(mock.metadata).toHaveBeenCalledOnce()
    expect(tables.podcast_jobs[0].script_request).toMatchObject({ metadata: { title: 'The bakery' } })
    expect(tables.post_podcasts).toHaveLength(4)
    expect(await (await tick()).json()).toEqual({ result: 'idle' })
  })

  it('recovers a queued request without after(), keeps test runs unlinked and leaves old pending jobs alone', async () => {
    const { tables } = database()
    await submit(true)
    tables.podcast_jobs.push({ id: 'old', status: 'pending', created_by: 'podcast-on-publish' })
    await studioJob(id)
    mock.generate.mockResolvedValue(Response.json({ script }))
    await tick()
    await mock.after.mock.calls[0][0]()
    await tick()
    expect(tables.podcast_jobs.map(j => j.status)).toEqual(['completed', 'pending', 'pending'])
    expect(mock.generate).toHaveBeenCalledOnce()
    expect(tables.post_podcasts).toEqual([])
    expect(mock.advance).not.toHaveBeenCalled()
    expect(mock.extract).not.toHaveBeenCalled()
    expect(mock.metadata).not.toHaveBeenCalled()
  })

  it('persists an editorial failure and never retries the rejected script as audio', async () => {
    const { tables } = database()
    await submit()
    mock.generate.mockResolvedValue(Response.json({ error: 'Smalltalk fehlt' }, { status: 422 }))
    await tick()
    await tick()
    expect(tables.podcast_jobs[0]).toMatchObject({ status: 'failed', error_message: 'Smalltalk fehlt' })
    expect(mock.render).not.toHaveBeenCalled()
  })

  it('does not replay an interrupted recording and releases the lock after the runtime limit', async () => {
    const { tables } = database()
    await submit()
    Object.assign(tables.podcast_jobs[0], { status: 'processing', started_at: new Date().toISOString(), studio_phase: 'recording' })
    expect(await (await tick()).json()).toEqual({ result: 'running' })
    tables.podcast_jobs[0].started_at = new Date(Date.now() - 901_000).toISOString()
    await tick()
    expect(tables.podcast_jobs[0].status).toBe('failed')
    expect(mock.render).not.toHaveBeenCalled()
  })

  it('checkpoints recording across chunks, skips recorded lines on resume and finishes via mix_pending', async () => {
    const { tables } = database()
    const longScript = [
      'HOST: First line.',
      'GUEST: Second line.',
      'HOST: Third line.',
      'GUEST: Fourth line.',
    ].join('\n')
    const job = {
      id: 'chunk-job',
      script: longScript,
      host_voice_id: 'shimmer',
      guest_voice_id: 'ash',
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      title: 'chunk-test',
      status: 'pending',
      progress: 0,
      current_line: 0,
      total_lines: 4,
      source_locale: 'en',
      created_by: 'manual-admin',
      job_kind: 'audio',
      studio_phase: null,
      post_id: id,
    }
    tables.podcast_jobs.push(job)

    const signal = Int16Array.from({ length: 24000 }, (_, i) => Math.round(5000 * Math.sin(i * .08)))
    const wav = pcm16ToWav(Buffer.from(signal.buffer))
    mock.render.mockResolvedValue({ format: 'wav', buffer: wav, contentType: 'audio/wav' })
    mock.recognize.mockReset()
      .mockResolvedValueOnce('First line.')
      .mockResolvedValueOnce('Second line.')
      .mockResolvedValueOnce('Third line.')
      .mockResolvedValueOnce('Fourth line.')
    mock.put.mockImplementation(async (name: string) => ({ url: `https://test.invalid/${name}` }))
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(wav), { status: 200 }))

    // Chunk 1: stops after batch 1 (3 lines) because recordingBudgetMs is 0
    const r1 = await recordPodcastJob('chunk-job', 'manual', { recordingBudgetMs: 0, inlineMixBudgetMs: 0 })
    const p1 = await r1.json()
    expect(p1).toMatchObject({ success: true, needsContinuation: true, phase: 'recording', currentLine: 3, totalLines: 4 })
    expect(mock.render).toHaveBeenCalledTimes(3)
    expect(job.status).toBe('pending')

    // Chunk 2: records only line 4 (no duplicate synthesis!) and hands off to mix_pending
    const r2 = await recordPodcastJob('chunk-job', 'manual', { recordingBudgetMs: 0, inlineMixBudgetMs: 0 })
    const p2 = await r2.json()
    expect(p2).toMatchObject({ success: true, needsContinuation: true, phase: 'mixing', currentLine: 4, totalLines: 4 })
    expect(mock.render).toHaveBeenCalledTimes(4)
    expect(job.studio_phase).toBe('mix_pending')

    // Chunk 3: downloads the 4 stored segment URLs and mixes to completion without calling render again
    const r3 = await recordPodcastJob('chunk-job', 'manual', { awaitMemory: true })
    const p3 = await r3.json()
    expect(p3).toMatchObject({ success: true })
    expect(mock.render).toHaveBeenCalledTimes(4)
    expect(job.status).toBe('completed')
    expect(job.progress).toBe(100)
    expect(tables.post_podcasts).toHaveLength(4)
  })

  it('mixes a studio job stuck in audio_pending when all segment_urls are already present (no 409 wedge)', async () => {
    const { tables } = database()
    const signal = Int16Array.from({ length: 24000 }, (_, i) => Math.round(5000 * Math.sin(i * .08)))
    const wav = pcm16ToWav(Buffer.from(signal.buffer))
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(wav), { status: 200 }))
    mock.put.mockImplementation(async (name: string) => ({ url: `https://test.invalid/${name}` }))

    const job: Row = {
      id: 'studio-audio-complete',
      script: 'HOST: One.\nGUEST: Two.',
      host_voice_id: 'shimmer',
      guest_voice_id: 'ash',
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      status: 'pending',
      progress: 80,
      current_line: 2,
      total_lines: 2,
      segment_urls: ['https://test.invalid/0.wav', 'https://test.invalid/1.wav'],
      segment_metadata: [
        { index: 0, speaker: 'HOST', text: 'One.', spokenText: 'One.', url: 'https://test.invalid/0.wav' },
        { index: 1, speaker: 'GUEST', text: 'Two.', spokenText: 'Two.', url: 'https://test.invalid/1.wav' },
      ],
      source_locale: 'en',
      created_by: 'podcast-studio-v1',
      job_kind: 'script_audio',
      studio_phase: 'audio_pending',
      post_id: id,
    }
    tables.podcast_jobs.push(job)

    const res = await recordPodcastJob('studio-audio-complete', 'studio', { awaitMemory: true })
    const payload = await res.json()
    expect(res.status).toBe(200)
    expect(payload.success).toBe(true)
    expect(mock.render).not.toHaveBeenCalled()
    expect(job.status).toBe('completed')
    expect(job.studio_phase).toBe('done')
  })

  it('resumes a failed Studio job in audio_pending while keeping already recorded segments', async () => {
    const { tables } = database()
    const failedJob: Row = {
      id: 'studio-failed-resume',
      script: 'HOST: One.\nGUEST: Two.',
      status: 'failed',
      studio_phase: 'recording',
      progress: 60,
      current_line: 1,
      total_lines: 2,
      segment_urls: ['https://test.invalid/0.wav'],
      segment_metadata: [
        { index: 0, speaker: 'HOST', text: 'One.', spokenText: 'One.', url: 'https://test.invalid/0.wav' },
      ],
      error_message: 'Take 2 failed',
      created_by: 'podcast-studio-v1',
      job_kind: 'script_audio',
      started_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    }
    tables.podcast_jobs.push(failedJob)

    const res = await resumeJob(
      new NextRequest('https://test.invalid/api/podcast/jobs/studio-failed-resume/resume', { method: 'POST' }),
      { params: Promise.resolve({ jobId: 'studio-failed-resume' }) },
    )
    const data = await res.json()
    expect(res.status).toBe(202)
    expect(data).toMatchObject({ success: true, jobId: 'studio-failed-resume', studioPhase: 'audio_pending' })
    expect(failedJob).toMatchObject({
      status: 'pending',
      studio_phase: 'audio_pending',
      progress: 60,
      started_at: null,
      completed_at: null,
      error_message: null,
      segment_urls: ['https://test.invalid/0.wav'],
    })
    expect(mock.after).toHaveBeenCalledOnce()
  })

  it('marks a stale manual processing job (>850s) as failed on status poll', async () => {
    const { tables } = database()
    const id = await studioJob(idOrUndefined())
    Object.assign(tables.podcast_jobs[0], {
      status: 'processing',
      started_at: new Date(Date.now() - 860_000).toISOString(),
      progress: 99,
    })
    const res = await readJob(request({}), { params: Promise.resolve({ jobId: id }) })
    const data = await res.json()
    expect(data.status).toBe('failed')
    expect(data.errorMessage).toContain('800 s')
    expect(tables.podcast_jobs[0].status).toBe('failed')
  })
})

function idOrUndefined() {
  return id
}
