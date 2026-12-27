import { after, NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseScriptText } from '@/lib/tts/script-parser'
import { STUDIO_OWNER, type StudioPhase } from '@/lib/podcast/studio-phases'
import { advanceStudioProduction } from '@/lib/podcast/studio-production'

export const maxDuration = 800

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//.test(value)
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const { jobId } = await params
  if (!jobId?.trim()) {
    return NextResponse.json({ error: 'Job-ID fehlt' }, { status: 400 })
  }

  const supabase = createAdminClient()
  const { data: job, error } = await supabase
    .from('podcast_jobs')
    .select('id, status, studio_phase, progress, script, segment_urls, created_by')
    .eq('id', jobId)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!job) return NextResponse.json({ error: 'Job nicht gefunden' }, { status: 404 })
  if (job.status !== 'failed') {
    return NextResponse.json(
      { error: 'Auftrag ist nicht fehlgeschlagen und kann nicht fortgesetzt werden' },
      { status: 409 },
    )
  }
  if (job.created_by !== STUDIO_OWNER) {
    return NextResponse.json(
      { error: 'Nur Studio-Aufträge können fortgesetzt werden' },
      { status: 409 },
    )
  }

  const lines = job.script ? parseScriptText(job.script) : []
  const existingUrls = Array.isArray(job.segment_urls)
    ? (job.segment_urls as unknown[]).filter(isHttpUrl)
    : []

  let nextPhase: StudioPhase
  let nextProgress: number
  if (lines.length === 0) {
    nextPhase = 'queued'
    nextProgress = 0
  } else if (
    existingUrls.length >= lines.length ||
    ['mix_pending', 'mixing', 'saving', 'memory'].includes(job.studio_phase)
  ) {
    nextPhase = 'mix_pending'
    nextProgress = Math.max(job.progress ?? 88, 88)
  } else {
    nextPhase = 'audio_pending'
    nextProgress = Math.max(job.progress ?? 32, 32)
  }

  const { data: updated, error: updateError } = await supabase
    .from('podcast_jobs')
    .update({
      status: 'pending',
      studio_phase: nextPhase,
      progress: nextProgress,
      started_at: null,
      completed_at: null,
      error_message: null,
    })
    .eq('id', jobId)
    .eq('status', 'failed')
    .select('id')
    .maybeSingle()

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })
  if (!updated) {
    return NextResponse.json(
      { error: 'Auftrag wurde bereits fortgesetzt' },
      { status: 409 },
    )
  }

  after(async () => {
    await advanceStudioProduction()
  })

  return NextResponse.json(
    { success: true, jobId, studioPhase: nextPhase },
    { status: 202 },
  )
}
