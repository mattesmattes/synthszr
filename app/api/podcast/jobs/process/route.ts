/**
 * POST /api/podcast/jobs/process
 * Process a pending podcast generation job
 *
 * This endpoint processes jobs segment by segment, updating progress as it goes.
 * It can be called with a specific jobId or will pick the oldest pending job.
 *
 * Uses maxDuration to allow longer processing time.
 */

import { NextRequest, NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSession } from '@/lib/auth/session'
import { verifyCronAuth } from '@/lib/security/cron-auth'
import { AUTO_PRODUCTION, needsRecording } from '@/lib/podcast/automatic-production'
import { put } from '@vercel/blob'
import { parseScriptText, type SegmentMetadata } from '@/lib/tts/script-parser'
import { concatenateWithCrossfade, mixingSettingsToCrossfadeOptions, type AudioSegment } from '@/lib/audio/crossfade'
import { estimateAudioDurationSec, masterDurationSeconds } from '@/lib/audio/wav'
import { getTTSSettings } from '@/lib/tts/openai-tts'
import { isSpeakable, prepareLineForTTS, type TTSProviderId } from '@/lib/tts/line-delivery'
import { defaultModelFor } from '@/lib/tts/render-line'
import { renderVerifiedTake } from '@/lib/tts/verified-take'
import { fallbackRealtimeVoice, isOpenAIRealtimeModel } from '@/lib/tts/podcast-voices'
import { MIN_AUDIO_BYTES } from '@/lib/tts/retry'
import { getPersonalityState, advanceState } from '@/lib/podcast/personality'
import { extractEpisodeMemory, consumeMemoryAwakeningSlot } from '@/lib/podcast/memory'

// Maximum duration for this function (Vercel Pro max is 800 seconds)
export const maxDuration = 800

// Parallel TTS batch size (to speed up generation while respecting rate limits)
const TTS_BATCH_SIZE = 5
// Gemini-TTS: Ratenlimits der 3.8-Modelle sind nicht dokumentiert, deshalb
// vorsichtiger; 429 wartet in gemini-tts.ts auf Retry-After.
const GEMINI_TTS_BATCH_SIZE = 3

export async function POST(request: NextRequest) {
  // Nur Admin (einziger Aufrufer: Podcast-Studio /admin/audio). Verhindert, dass
  // Fremde den teuren 800s-Worker triggern oder Jobstatus manipulieren.
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  return processJob(body.jobId, false)
}

// Only the scheduler may start an unattended job. Never pick up a Studio
// preview or an old manual job in the background.
export async function GET(request: NextRequest) {
  if (!verifyCronAuth(request).authorized) return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })
  return processJob(undefined, true)
}

async function processJob(requestedJobId: string | undefined, automatic: boolean) {
  const supabase = createAdminClient()

  // Get job to process
  let job
  if (requestedJobId) {
    const { data, error } = await supabase
      .from('podcast_jobs')
      .select('*')
      .eq('id', requestedJobId)
      .eq('status', 'pending')
      .single()

    if (error || !data) {
      return NextResponse.json({ error: 'Job not found or already completed' }, { status: 404 })
    }
    job = data
  } else {
    // Get oldest pending job
    const query = supabase.from('podcast_jobs').select('*').eq('status', 'pending')
    if (automatic) query.eq('created_by', AUTO_PRODUCTION)
    const { data, error } = await query.order('created_at', { ascending: true }).limit(1).maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) {
      return NextResponse.json({ message: 'No pending jobs' })
    }
    job = data
  }

  console.log(`[Podcast Jobs] Processing job ${job.id}`)

  // Competing ticks may see the same pending job. Only one can claim it.
  const { data: claimed, error: claimError } = await supabase
    .from('podcast_jobs')
    .update({
      status: 'processing',
      started_at: new Date().toISOString(),
      attempts: (job.attempts ?? 0) + 1,
    })
    .eq('id', job.id).eq('status', 'pending').select('id').maybeSingle()
  if (claimError) return NextResponse.json({ error: claimError.message }, { status: 500 })
  if (!claimed) return NextResponse.json({ message: 'Job already claimed' })

  try {
    const unattended = job.created_by === AUTO_PRODUCTION
    if (unattended && (!job.post_id || !await needsRecording(supabase, job.post_id))) {
      throw new Error('Beitrag nicht mehr veröffentlicht oder schon vertont')
    }
    // Parse script
    const lines = parseScriptText(job.script)

    if (lines.length === 0) {
      throw new Error('Script has no valid dialogue lines')
    }

    const segments: AudioSegment[] = []
    const segmentMetadata: SegmentMetadata[] = []

    const timestamp = Date.now()
    const safeTitle = (job.title || 'podcast')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 50)

    // Anbieter je Job: 'gemini' aus dem Podcast Studio, alles andere wie bisher
    // OpenAI (die Spalte hat den Default 'elevenlabs' aus der Anfangszeit).
    const provider: TTSProviderId = job.provider === 'gemini' ? 'gemini' : 'openai'
    const ttsModel: string = job.model || defaultModelFor(provider)
    const batchSize = provider === 'gemini' || isOpenAIRealtimeModel(ttsModel) ? GEMINI_TTS_BATCH_SIZE : TTS_BATCH_SIZE

    console.log(`[Podcast Jobs] Generating ${lines.length} segments with ${provider === 'gemini' ? 'Gemini' : 'OpenAI'} ${ttsModel} (parallel batches of ${batchSize})`)

    // Generate TTS + upload each segment immediately (don't accumulate in memory)
    const segmentUrls: string[] = new Array(lines.length).fill('')
    const segmentBuffers: Array<AudioSegment & Pick<SegmentMetadata, 'spokenText' | 'quality'>> = []
    let completedLines = 0

    for (let batchStart = 0; batchStart < lines.length; batchStart += batchSize) {
      const batchEnd = Math.min(batchStart + batchSize, lines.length)
      const batch = lines.slice(batchStart, batchEnd)

      const batchStartTime = Date.now()

      // Process batch in parallel: TTS + upload per segment
      const batchPromises = batch.map(async (line, batchIndex) => {
        const globalIndex = batchStart + batchIndex
        const voiceId = line.speaker === 'HOST' ? job.host_voice_id : job.guest_voice_id

        // Text und Anweisung je Anbieter (lib/tts/line-delivery.ts): OpenAI
        // entfernt Pausen-Tags und Klammern, Gemini macht aus der Anweisung am
        // Zeilenanfang `style` und aus Pausen/Lauten Inline-Tags.
        const delivery = prepareLineForTTS({ provider, model: ttsModel, text: line.text })

        // Defensive guard against hallucinated tags: lines that are nothing
        // but bracketed tags ("HOST: [longer pause]", "[waiting]") would come
        // back as 0 bytes and trip the silent-take guard. Drop them here.
        if (!isSpeakable(delivery)) {
          console.log(
            `[Podcast Jobs] Skipping line ${globalIndex + 1} — only bracketed tags after strip: "${line.text.slice(0, 80)}"`
          )
          return null
        }

        const effectiveVoiceId =
          provider === 'openai' && isOpenAIRealtimeModel(ttsModel)
            ? fallbackRealtimeVoice(voiceId, line.speaker === 'HOST' ? 'host' : 'guest')
            : voiceId

        const rendered = await renderVerifiedTake(
          { provider, model: ttsModel, voice: effectiveVoiceId, text: line.text, speaker: line.speaker as 'HOST' | 'GUEST' },
          delivery, globalIndex, job.source_locale || 'en',
        )
        const buffer = rendered.buffer

        // Upload segment immediately after generation (Gemini: WAV, OpenAI: MP3)
        const fileName = `podcasts/${safeTitle}-${timestamp}-seg${globalIndex.toString().padStart(3, '0')}.${rendered.format}`
        const blob = await put(fileName, buffer, {
          access: 'public',
          contentType: rendered.contentType,
        })

        completedLines++
        void supabase
          .from('podcast_jobs')
          .update({
            progress: Math.round((completedLines / lines.length) * 90),
            current_line: completedLines,
          })
          .eq('id', job.id)

        return {
          buffer,
          index: globalIndex,
          speaker: line.speaker as 'HOST' | 'GUEST',
          text: line.text,
          url: blob.url,
          spokenText: rendered.spokenText,
          quality: rendered.quality,
        }
      })

      const batchResults = await Promise.all(batchPromises)

      // Store results in order (skip null entries from empty directive-only lines)
      for (const result of batchResults) {
        if (!result) continue
        segmentUrls[result.index] = result.url
        segmentBuffers[result.index] = {
          buffer: result.buffer,
          speaker: result.speaker,
          text: result.text,
          quality: result.quality,
          spokenText: result.spokenText,
        }
      }

      const batchElapsed = Date.now() - batchStartTime
      console.log(`[Podcast Jobs] Batch ${Math.floor(batchStart / batchSize) + 1}: lines ${batchStart + 1}-${batchEnd}/${lines.length} in ${batchElapsed}ms`)

      // Update progress + persist segment URLs so far (crash recovery)
      // TTS phase uses 0-90%, concatenation phase uses 90-100%
      const progress = Math.round((batchEnd / lines.length) * 90)
      await supabase
        .from('podcast_jobs')
        .update({
          progress,
          current_line: batchEnd,
          segment_urls: segmentUrls.filter(Boolean),
        })
        .eq('id', job.id)

      // Small delay between batches to avoid rate limiting
      if (batchEnd < lines.length) {
        await new Promise(resolve => setTimeout(resolve, 200))
      }
    }

    // Post-batch verification: catch any silent take that slipped past the
    // per-call retry guard. Fails the job before mixing rather than baking
    // a 20-second silence into the final podcast.
    const undersizedSegments: Array<{ index: number; bytes: number; preview: string }> = []
    for (let i = 0; i < segmentBuffers.length; i++) {
      const seg = segmentBuffers[i]
      if (!seg) continue
      if (seg.buffer.length < MIN_AUDIO_BYTES) {
        undersizedSegments.push({
          index: i,
          bytes: seg.buffer.length,
          preview: seg.text.slice(0, 80),
        })
      }
    }
    if (undersizedSegments.length > 0) {
      const detail = undersizedSegments
        .map((s) => `#${s.index + 1} (${s.bytes}B): "${s.preview}…"`)
        .join('\n  ')
      throw new Error(
        `Silent-take guard tripped: ${undersizedSegments.length} segment(s) below ${MIN_AUDIO_BYTES} bytes — aborting before mix.\n  ${detail}`
      )
    }

    // Build segments + metadata arrays for concatenation
    let cumulativeTime = 0
    for (let i = 0; i < segmentBuffers.length; i++) {
      const seg = segmentBuffers[i]
      if (!seg) continue

      segments.push({
        buffer: seg.buffer,
        speaker: seg.speaker,
        text: seg.text,
        overlapping: lines[i]?.overlapping,
        articleIndex: lines[i]?.articleIndex,
        intermezzoBefore: lines[i]?.intermezzoBefore,
        pauseBeforeMs: lines[i]?.pauseBeforeMs,
      })

      const segmentDuration = estimateAudioDurationSec(seg.buffer)
      segmentMetadata.push({
        index: i,
        speaker: seg.speaker,
        text: seg.text,
        spokenText: seg.spokenText,
        quality: seg.quality,
        overlapping: lines[i]?.overlapping,
        pauseBeforeMs: lines[i]?.pauseBeforeMs,
        intermezzoBefore: lines[i]?.intermezzoBefore,
        startTime: cumulativeTime,
        durationEstimate: segmentDuration,
        articleIndex: lines[i]?.articleIndex,
      })
      cumulativeTime += segmentDuration
    }

    // Read mixing settings from DB and apply to crossfade
    const ttsSettings = await getTTSSettings()
    const crossfadeOptions = mixingSettingsToCrossfadeOptions(ttsSettings.mixing_settings)

    // Load active intro/outro URLs from podcast_audio_files
    const { data: activeIntro } = await supabase
      .from('podcast_audio_files')
      .select('url')
      .eq('type', 'intro')
      .eq('is_active', true)
      .single()

    const { data: activeOutro } = await supabase
      .from('podcast_audio_files')
      .select('url')
      .eq('type', 'outro')
      .eq('is_active', true)
      .single()

    const { data: activeIntermezzo } = await supabase
      .from('podcast_audio_files')
      .select('url')
      .eq('type', 'intermezzo')
      .eq('is_active', true)
      .single()

    if (activeIntro?.url) {
      crossfadeOptions.introUrl = activeIntro.url
    }
    if (activeOutro?.url) {
      crossfadeOptions.outroUrl = activeOutro.url
    }
    if (activeIntermezzo?.url) {
      crossfadeOptions.intermezzoUrl = activeIntermezzo.url
    } else if (crossfadeOptions.includeIntermezzo) {
      console.log('[Podcast Jobs] Intermezzo enabled but no active intermezzo audio file found — disabling')
      crossfadeOptions.includeIntermezzo = false
    }

    // Report concatenation progress (90-100% range)
    crossfadeOptions.onProgress = async (concatPercent: number) => {
      const overallProgress = 90 + Math.round(concatPercent * 10 / 100)
      await supabase
        .from('podcast_jobs')
        .update({ progress: Math.min(overallProgress, 99) })
        .eq('id', job.id)
    }

    crossfadeOptions.onTiming = (index, startTime, durationEstimate) => {
      Object.assign(segmentMetadata[index], { startTime, durationEstimate })
    }
    const combinedBuffer = await concatenateWithCrossfade(segments, crossfadeOptions)
    const totalDuration = Math.round(masterDurationSeconds(combinedBuffer))
    if (unattended && (!job.post_id || !await needsRecording(supabase, job.post_id))) {
      throw new Error('Beitrag während der Aufnahme zurückgezogen oder bereits vertont')
    }
    const combinedFileName = `podcasts/${safeTitle}-${timestamp}.mp3`
    const combinedBlob = await put(combinedFileName, combinedBuffer, {
      access: 'public',
      contentType: 'audio/mpeg',
    })

    // A single upsert links all locales or none. Never report successful
    // publication (or advance memory) after a failed write.
    if (job.post_id) {
      const rows = ['de', 'en', 'cs', 'nds'].map(locale => ({
        post_id: job.post_id, locale, status: 'completed', audio_url: combinedBlob.url,
        duration_seconds: totalDuration, script_content: job.script,
      }))
      const { error } = await supabase.from('post_podcasts').upsert(rows, { onConflict: 'post_id,locale' })
      if (error) throw new Error('Podcast-Verknüpfung fehlgeschlagen: ' + error.message)
    }

    // Mark as completed
    const { error: completionError } = await supabase
      .from('podcast_jobs')
      .update({
        status: 'completed',
        progress: 100,
        audio_url: combinedBlob.url,
        segment_urls: segmentUrls.filter(Boolean),
        segment_metadata: segmentMetadata,
        duration_seconds: totalDuration,
        completed_at: new Date().toISOString(),
      })
      .eq('id', job.id)

    if (completionError) throw new Error('Audio job completion failed: ' + completionError.message)

    console.log(`[Podcast Jobs] Job ${job.id} completed: ${segments.length} segments, ${totalDuration}s`)

    // Persönlichkeit, Episoden-Gedächtnis und Erweckungs-Slot nur für echte
    // Folgen (mit Post). Ein Testlauf ohne Post (Stimmenvergleich, Beispiel-
    // skript) würde sonst als Folge zählen und sich ins Gedächtnis schreiben
    // (Befund 2026-11-16: 20 Gedächtniszeilen ohne Post aus alten Tests).
    if (!job.post_id) {
      console.log(`[Podcast Jobs] Job ${job.id} ohne Post (Testlauf): Persönlichkeit und Gedächtnis bleiben unverändert`)
    } else {
      // Evolve personality state AFTER successful audio generation
      // This ensures test scripts (script-only, no audio) don't advance the personality.
      const LOCALE_TO_TTS_LANG: Record<string, string> = { de: 'de', en: 'en', cs: 'en', nds: 'en' }
      const personalityLocale = LOCALE_TO_TTS_LANG[job.source_locale] || 'en'
      let nextEpisodeNumber = 1
      try {
        const personalityState = await getPersonalityState(personalityLocale)
        nextEpisodeNumber = personalityState.episode_count + 1
        await advanceState(personalityState, job.script)
        console.log(`[Podcast Jobs] Personality advanced for locale "${personalityLocale}" (episode #${nextEpisodeNumber})`)
      } catch (personalityError) {
        // Non-fatal: don't fail the job if personality evolution fails
        console.error(`[Podcast Jobs] Personality evolution failed (non-fatal):`, personalityError)
      }

      // Persistent episode memory — distil the just-shipped script into a
      // structured row (topics, positions, relationship shift, open threads,
      // gags, key moments) for future script generations. Run inside Next.js
      // after() so Vercel keeps the worker alive until extraction + embedding
      // + upsert finish instead of killing a fire-and-forget promise on return.
      const jobId = job.id
      const postId = job.post_id
      const script = segmentMetadata.map(s => s.speaker + ': ' + s.spokenText).join('\n')
      const recordedAt = new Date().toISOString()
      after(async () => {
        try {
          const saved = await extractEpisodeMemory({
            jobId,
            postId,
            episodeNumber: nextEpisodeNumber,
            locale: personalityLocale,
            script,
            recordedAt,
          })
          if (!saved) throw new Error('Memory was not persisted for ' + jobId)
        } catch (memErr) {
          console.warn('[Podcast Jobs] Memory extraction failed (non-fatal):', memErr)
          await supabase.from('podcast_jobs').update({ error_message: 'Audio fertig, Memory konnte nicht gespeichert werden.' }).eq('id', jobId)
          return
        }

        // Burn one memory-awakening announcement slot. The next script-gen
        // for this locale only sees the awakening block while slots remain.
        try {
          await consumeMemoryAwakeningSlot(personalityLocale)
        } catch (slotErr) {
          console.warn('[Podcast Jobs] Awakening slot decrement failed (non-fatal):', slotErr)
        }
      })
    }

    return NextResponse.json({
      success: true,
      jobId: job.id,
      audioUrl: combinedBlob.url,
      durationSeconds: totalDuration,
      linkedToPost: job.post_id || null,
    })
  } catch (error) {
    console.error(`[Podcast Jobs] Job ${job.id} failed:`, error)

    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    // Mark as failed
    await supabase
      .from('podcast_jobs')
      .update({
        status: 'failed',
        error_message: errorMessage,
      })
      .eq('id', job.id)

    return NextResponse.json(
      { error: errorMessage, jobId: job.id },
      { status: 500 }
    )
  }
}
