/**
 * POST /api/podcast/jobs
 * Create a new podcast generation job (returns immediately with job ID)
 *
 * GET /api/podcast/jobs
 * List recent jobs
 */

import { after, NextRequest, NextResponse } from 'next/server'
import { activeStudioJob, runStudioScript } from '@/lib/podcast/studio-production'
import { STUDIO_OWNER, type StudioRequest } from '@/lib/podcast/studio-phases'
import { stripLoneSurrogates } from '@/lib/claude/sanitize'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseScriptText, type PodcastLine } from '@/lib/tts/script-parser'
import { isGeminiTTSModel, isGeminiVoiceId } from '@/lib/tts/gemini-voices'
import { OPENAI_REALTIME_VOICE_IDS, isOpenAIRealtimeModel, isOpenAIRealtimeVoice } from '@/lib/tts/podcast-voices'

export const maxDuration = 800

interface CreateJobRequest {
  studio?: StudioRequest & { id: string }
  script?: string | PodcastLine[]
  hostVoiceId: string
  guestVoiceId: string
  provider?: 'elevenlabs' | 'openai' | 'gemini'
  model?: string
  title?: string
  postId?: string        // generated_posts.id - links to post_podcasts on completion
  sourceLocale?: string  // Locale used for script generation (de, en, cs, nds)
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  try {
    const body: CreateJobRequest = await request.json()

    if (!body.script && !body.studio) {
      return NextResponse.json({ error: 'Script is required' }, { status: 400 })
    }

    const studio = body.studio
    let scriptText = ''
    let lines: PodcastLine[] = []
    if (studio) {
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(studio.id) ||
          typeof studio.postId !== 'string' || !studio.postId.trim() ||
          !['de', 'en', 'cs', 'nds'].includes(studio.locale) ||
          !Number.isFinite(studio.durationMinutes) || studio.durationMinutes < 5 || studio.durationMinutes > 30 ||
          typeof studio.testRun !== 'boolean' || (studio.smalltalkTopic != null && typeof studio.smalltalkTopic !== 'string') ||
          !body.hostVoiceId || !body.guestVoiceId || !['openai', 'gemini'].includes(body.provider ?? '')) {
        return NextResponse.json({ error: 'Ungültiger Studio-Auftrag' }, { status: 400 })
      }
    } else if (body.script) {
      lines = typeof body.script === 'string' ? parseScriptText(body.script) : body.script
      scriptText = typeof body.script === 'string' ? body.script : lines.map(l => `${l.speaker}: ${l.text}`).join('\n')
      if (!lines.length) return NextResponse.json({ error: 'Script has no valid dialogue lines' }, { status: 400 })
    }

    // Gemini-TTS (Podcast Studio, seit 2026-11-16): Modell und Stimmen prüfen,
    // bevor der 800-s-Worker mit falschen Werten startet.
    if (body.provider === 'gemini') {
      if (!isGeminiTTSModel(body.model)) {
        return NextResponse.json({ error: 'Unbekanntes Gemini-TTS-Modell' }, { status: 400 })
      }
      if (!isGeminiVoiceId(body.hostVoiceId) || !isGeminiVoiceId(body.guestVoiceId)) {
        return NextResponse.json({ error: 'Unbekannte Gemini-Stimme' }, { status: 400 })
      }
    }

    if ((body.provider ?? 'openai') === 'openai' && isOpenAIRealtimeModel(body.model)) {
      if (!isOpenAIRealtimeVoice(body.hostVoiceId) || !isOpenAIRealtimeVoice(body.guestVoiceId)) {
        return NextResponse.json(
          { error: `Stimme wird von ${body.model} nicht unterstützt. Unterstützt: ${OPENAI_REALTIME_VOICE_IDS.join(', ')}.` },
          { status: 400 },
        )
      }
    }

    // podcast_jobs ist RLS-gesperrt → service_role statt anon
    const supabase = createAdminClient()

    // Create job
    const { data: job, error } = await supabase
      .from('podcast_jobs')
      .insert({
        ...(studio ? {
          id: studio.id, created_by: STUDIO_OWNER, job_kind: 'script_audio', studio_phase: 'queued', progress: 0,
          script_request: {
            postId: studio.postId, locale: studio.locale, durationMinutes: studio.durationMinutes, testRun: studio.testRun,
            smalltalkTopic: stripLoneSurrogates(studio.smalltalkTopic?.trim().slice(0, 500) ?? ''),
          },
        } : {}),
        script: scriptText,
        host_voice_id: body.hostVoiceId,
        guest_voice_id: body.guestVoiceId,
        provider: body.provider || 'openai',
        model: body.model,
        title: body.title,
        total_lines: lines.length,
        status: 'pending',
        post_id: studio ? (studio.testRun ? null : studio.postId) : body.postId || null,
        source_locale: studio?.locale || body.sourceLocale || 'en',
      })
      .select()
      .single()

    if (studio && error?.code === '23505') {
      const current = await activeStudioJob(supabase)
      if (current) return NextResponse.json({ jobId: current.id, existing: true }, { status: 202 })
      return NextResponse.json({ error: 'Dieser Auftrag wurde bereits verarbeitet.' }, { status: 409 })
    }
    if (error) {
      console.error('[Podcast Jobs] Failed to create job:', error)
      return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
    }

    console.log(`[Podcast Jobs] Created job ${job.id} with ${lines.length} lines`)

    if (studio) {
      // The durable row exists before we acknowledge the click. A scheduled
      // tick can take over if the immediate start never runs.
      after(async () => { await runStudioScript(job.id) })
      return NextResponse.json({ jobId: job.id }, { status: 202 })
    }

    return NextResponse.json({
      success: true,
      jobId: job.id,
      totalLines: lines.length,
      estimatedSeconds: lines.length * 5, // ~5s per line
    })
  } catch (error) {
    console.error('[Podcast Jobs] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  // podcast_jobs ist RLS-gesperrt → service_role statt anon
  const supabase = createAdminClient()

  const { data: jobs, error } = await supabase
    .from('podcast_jobs')
    .select('id, status, progress, current_line, total_lines, audio_url, duration_seconds, error_message, created_at, completed_at')
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    return NextResponse.json({ error: 'Failed to fetch jobs' }, { status: 500 })
  }

  return NextResponse.json({ jobs })
}
