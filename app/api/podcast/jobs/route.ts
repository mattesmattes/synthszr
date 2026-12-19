/**
 * POST /api/podcast/jobs
 * Create a new podcast generation job (returns immediately with job ID)
 *
 * GET /api/podcast/jobs
 * List recent jobs
 */

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'
import { parseScriptText, type PodcastLine } from '@/lib/tts/script-parser'
import { isGeminiTTSModel, isGeminiVoiceId } from '@/lib/tts/gemini-voices'
import { OPENAI_REALTIME_VOICE_IDS, isOpenAIRealtimeModel, isOpenAIRealtimeVoice } from '@/lib/tts/podcast-voices'

interface CreateJobRequest {
  script: string | PodcastLine[]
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

    if (!body.script) {
      return NextResponse.json({ error: 'Script is required' }, { status: 400 })
    }

    // Parse script if string
    let lines: PodcastLine[]
    let scriptText: string

    if (typeof body.script === 'string') {
      lines = parseScriptText(body.script)
      scriptText = body.script
    } else {
      lines = body.script
      scriptText = lines.map(l => `${l.speaker}: ${l.text}`).join('\n')
    }

    if (lines.length === 0) {
      return NextResponse.json(
        { error: 'Script has no valid dialogue lines' },
        { status: 400 }
      )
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
        script: scriptText,
        host_voice_id: body.hostVoiceId,
        guest_voice_id: body.guestVoiceId,
        provider: body.provider || 'openai',
        model: body.model,
        title: body.title,
        total_lines: lines.length,
        status: 'pending',
        post_id: body.postId || null,           // Link to generated_posts for auto-sync
        source_locale: body.sourceLocale || 'en',
      })
      .select()
      .single()

    if (error) {
      console.error('[Podcast Jobs] Failed to create job:', error)
      return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
    }

    console.log(`[Podcast Jobs] Created job ${job.id} with ${lines.length} lines`)

    // Note: Processing is triggered by the client calling /api/podcast/jobs/process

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
