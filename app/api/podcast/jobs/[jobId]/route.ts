/**
 * GET /api/podcast/jobs/[jobId]
 * Get status of a specific podcast generation job
 */

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/session'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const authError = await requireAdmin(request)
  if (authError) return authError

  const { jobId } = await params
  // podcast_jobs ist RLS-gesperrt → service_role statt anon
  const supabase = createAdminClient()

  const { data: job, error } = await supabase
    .from('podcast_jobs')
    .select('*')
    .eq('id', jobId)
    .single()

  if (error || !job) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 })
  }

  let status = job.status
  let errorMessage = job.error_message
  let completedAt = job.completed_at

  if (
    job.status === 'processing' &&
    job.started_at &&
    Date.now() - Date.parse(job.started_at) > 850_000
  ) {
    const timeoutMessage = 'Zeitlimit der Verarbeitung überschritten (800 s).'
    const nowIso = new Date().toISOString()
    await supabase
      .from('podcast_jobs')
      .update({
        status: 'failed',
        completed_at: nowIso,
        error_message: timeoutMessage,
      })
      .eq('id', job.id)
      .eq('status', 'processing')
      .eq('started_at', job.started_at)
    status = 'failed'
    errorMessage = timeoutMessage
    completedAt = nowIso
  }

  return NextResponse.json({
    id: job.id,
    script: job.script,
    status,
    studioPhase: job.studio_phase,
    progress: job.progress,
    currentLine: job.current_line,
    totalLines: job.total_lines,
    audioUrl: job.audio_url,
    segmentUrls: status === 'completed' ? job.segment_urls : undefined,
    segmentMetadata: status === 'completed' ? job.segment_metadata : undefined,
    durationSeconds: job.duration_seconds,
    errorMessage,
    createdAt: job.created_at,
    startedAt: job.started_at,
    completedAt,
  })
}
