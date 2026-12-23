import { createAdminClient } from '@/lib/supabase/admin'
import { parseScriptText } from '@/lib/tts/script-parser'
import { scriptMilestones, STUDIO_OWNER, type StudioRequest } from './studio-phases'

type Database = ReturnType<typeof createAdminClient>

// An immediate after() and the recovery tick can both see the same queued
// row. Claim it and the exact phase in one update before calling any model.
export async function runStudioScript(id: string) {
  const db = createAdminClient()
  const { data: job, error } = await db.from('podcast_jobs')
    .update({ status: 'processing', started_at: new Date().toISOString(), studio_phase: 'preparing', progress: scriptMilestones.preparing })
    .eq('id', id).eq('created_by', STUDIO_OWNER).eq('job_kind', 'script_audio')
    .eq('status', 'pending').eq('studio_phase', 'queued')
    .select('script_request').maybeSingle()
  if (error) throw new Error(error.message)
  if (!job) return 'already_claimed'

  const request = job.script_request as StudioRequest
  const write = async (patch: Record<string, unknown>) => {
    const { data, error } = await db.from('podcast_jobs').update(patch)
      .eq('id', id).eq('created_by', STUDIO_OWNER).eq('status', 'processing')
      .eq('script', '').select('id').maybeSingle()
    if (error || !data) throw new Error(error?.message || 'Skriptauftrag nicht mehr aktiv')
  }
  try {
    const { generateStudioScript } = await import('./generate-studio-script')
    const response = await generateStudioScript(request, phase =>
      write({ studio_phase: phase, progress: scriptMilestones[phase] }))
    const result = await response.json()
    if (!response.ok || !result.script) throw new Error(result.error || 'Skript konnte nicht erstellt werden')
    const lines = parseScriptText(result.script)
    if (!lines.length) throw new Error('Skript enthält keine Sprechzeilen')
    // The next invocation has a separate 800-second budget for speech and mix.
    await write({
      status: 'pending', studio_phase: 'audio_pending', progress: 32, started_at: null,
      script: result.script, total_lines: lines.length,
      script_request: { ...request, runInfo: { editorial: result.editorial, regie: result.regie, texture: result.texture } },
    })
    return 'script_ready'
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Skript fehlgeschlagen'
    await write({ status: 'failed', completed_at: new Date().toISOString(), error_message: message })
    return 'script_failed'
  }
}

export async function activeStudioJob(db: Database) {
  const { data, error } = await db.from('podcast_jobs')
    .select('id,status,studio_phase,started_at').eq('created_by', STUDIO_OWNER).eq('job_kind', 'script_audio')
    .in('status', ['pending', 'processing']).maybeSingle()
  if (error) throw new Error(error.message)
  return data
}

export async function advanceStudioProduction() {
  const db = createAdminClient()
  const job = await activeStudioJob(db)
  if (!job) return 'idle'
  if (job.status === 'processing') {
    // An invocation can run at most 800s. Never replay paid work on a timeout.
    if (!job.started_at || Date.now() - Date.parse(job.started_at) < 900_000) return 'running'
    const saved = job.studio_phase === 'memory'
    const { error } = await db.from('podcast_jobs').update({
      status: saved ? 'completed' : 'failed', completed_at: new Date().toISOString(),
      ...(saved ? { progress: 100, studio_phase: 'done' } : {}),
      error_message: saved ? 'Audio fertig. Episodengedächtnis konnte nicht bestätigt werden.' : 'Zeitlimit der Produktion überschritten.',
    }).eq('id', job.id).eq('status', 'processing').eq('started_at', job.started_at).eq('studio_phase', job.studio_phase)
    if (error) throw new Error(error.message)
    return 'timeout'
  }
  if (job.studio_phase === 'queued') return runStudioScript(job.id)
  if (job.studio_phase !== 'audio_pending' && job.studio_phase !== 'mix_pending') return 'idle'
  const { recordPodcastJob } = await import('./record-job')
  const response = await recordPodcastJob(job.id, 'studio')
  if (!response.ok) return 'audio_failed'
  const payload = await response.json().catch(() => null)
  return payload?.needsContinuation ? 'continued' : 'recorded'
}
