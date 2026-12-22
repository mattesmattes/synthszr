import type { createAdminClient } from '@/lib/supabase/admin'
import type { TTSSettings } from '@/lib/tts/openai-tts'
import { parseScriptText } from '@/lib/tts/script-parser'

type Database = ReturnType<typeof createAdminClient>
export const AUTO_PRODUCTION = 'podcast-on-publish'

// The job primary key is the post UUID for automatic runs only. An overlapping
// publish request cannot start a second paid run. Studio jobs retain random IDs.
export async function reserveProduction(db: Database, postId: string, settings: TTSSettings) {
  if (!settings.tts_enabled) return 'disabled'
  if (!await needsRecording(db, postId)) return 'skipped'
  const existing = await db.from('podcast_jobs').select('id').eq('post_id', postId)
    .in('status', ['pending', 'processing', 'completed']).limit(1)
  if (existing.error) throw new Error(existing.error.message)
  if (existing.data?.length) return 'skipped'
  const gemini = settings.podcast_tts_provider === 'gemini'
  const { error } = await db.from('podcast_jobs').insert({
    id: postId, post_id: postId, source_locale: 'en', created_by: AUTO_PRODUCTION,
    title: 'podcast-' + postId, script: '', total_lines: 0, status: 'processing',
    started_at: new Date().toISOString(), provider: settings.podcast_tts_provider,
    model: gemini ? settings.gemini_tts_model : settings.tts_model,
    host_voice_id: gemini ? settings.gemini_host_voice_en : settings.podcast_host_voice_en,
    guest_voice_id: gemini ? settings.gemini_guest_voice_en : settings.podcast_guest_voice_en,
  })
  if (error?.code === '23505') return 'skipped'
  if (error) throw new Error(error.message)
  return 'reserved'
}

export async function needsRecording(db: Database, postId: string) {
  const post = await db.from('generated_posts').select('status').eq('id', postId).maybeSingle()
  if (post.error) throw new Error(post.error.message)
  if (post.data?.status !== 'published') return false
  const audio = await db.from('post_podcasts').select('post_id').eq('post_id', postId)
    .eq('status', 'completed').not('audio_url', 'is', null).limit(1)
  if (audio.error) throw new Error(audio.error.message)
  return !audio.data?.length
}

/** Finish the editorial phase under the script route's own time budget.
 * The audio worker can claim the job only after the final read has passed. */
export async function prepareProduction(db: Database, postId: string, generate: () => Promise<Response>) {
  try {
    const response = await generate()
    const result = await response.json()
    if (!response.ok || !result.script) throw new Error(result.error || 'Podcast-Skript fehlt')
    const lines = parseScriptText(result.script)
    if (!lines.length) throw new Error('Podcast-Skript ohne Dialog')
    const { error, data } = await db.from('podcast_jobs')
      .update({ script: result.script, total_lines: lines.length, status: 'pending', started_at: null })
      .eq('id', postId).eq('status', 'processing').eq('created_by', AUTO_PRODUCTION).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'Podcast-Auftrag nicht gespeichert')
  } catch (err) {
    const error_message = err instanceof Error ? err.message : 'Podcast-Skript fehlgeschlagen'
    const failed = await db.from('podcast_jobs').update({ status: 'failed', error_message })
      .eq('id', postId).eq('status', 'processing').eq('created_by', AUTO_PRODUCTION).eq('total_lines', 0)
    console.error('[Podcast] Automatic script failed', postId, error_message, failed.error)
  }
}
