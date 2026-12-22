import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { STUDIO_OWNER } from './studio-phases'
import { translateEpisodeMetadata } from './episode-metadata'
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

// Parallel TTS batch size (to speed up generation while respecting rate limits)
const TTS_BATCH_SIZE = 5
// Gemini-TTS: Ratenlimits der 3.8-Modelle sind nicht dokumentiert, deshalb
// vorsichtiger; 429 wartet in gemini-tts.ts auf Retry-After.
const GEMINI_TTS_BATCH_SIZE = 3

async function episodeMetadata(db: ReturnType<typeof createAdminClient>, postId: string, script: string) {
  try {
    const { data } = await db.from('generated_posts').select('title,excerpt').eq('id', postId).single()
    if (!data?.title) throw new Error('Beitrag ohne Titel')
    return await translateEpisodeMetadata({ title: data.title, excerpt: data.excerpt ?? '', script })
  } catch (error) {
    console.warn('[Podcast Jobs] Show notes unavailable', error)
    return null
  }
}

export async function recordPodcastJob(jobId: string, source: 'studio' | 'manual') {
  const studio = source === 'studio'
  const supabase = createAdminClient()
  const { data: job, error } = await supabase
    .from('podcast_jobs')
    .select('*')
    .eq('id', jobId)
    .eq('status', 'pending')
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!job) return NextResponse.json({ error: 'Job not found or already started' }, { status: 404 })
  if (job.created_by === 'podcast-on-publish') {
    return NextResponse.json({ error: 'Automatischer Produktionsstart deaktiviert' }, { status: 410 })
  }

  if (studio !== (job.created_by === STUDIO_OWNER) || (studio && (job.job_kind !== 'script_audio' || job.studio_phase !== 'audio_pending'))) {
    return NextResponse.json({ error: 'Auftrag ist nicht zur Aufnahme bereit' }, { status: 409 })
  }

  console.log(`[Podcast Jobs] Processing job ${job.id}`)

  // A duplicate request must not record the same Studio job twice.
  const claim = supabase
    .from('podcast_jobs')
    .update({
      status: 'processing',
      ...(studio ? { studio_phase: 'recording', progress: 33 } : {}),
      started_at: new Date().toISOString(),
      attempts: (job.attempts ?? 0) + 1,
    })
    .eq('id', job.id).eq('status', 'pending')
  if (studio) claim.eq('created_by', STUDIO_OWNER).eq('studio_phase', 'audio_pending')
  const { data: claimed, error: claimError } = await claim.select('id').maybeSingle()
  if (claimError) return NextResponse.json({ error: claimError.message }, { status: 500 })
  if (!claimed) return NextResponse.json({ message: 'Job already claimed' })

  try {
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
      const progress = studio ? 33 + Math.round(batchEnd / lines.length * 55) : Math.round(batchEnd / lines.length * 90)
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

    if (studio) await supabase.from('podcast_jobs').update({ studio_phase: 'mixing', progress: 89 }).eq('id', job.id)
    crossfadeOptions.onProgress = async (concatPercent: number) => {
      const overallProgress = studio ? 89 + Math.round(concatPercent * 8 / 100) : 90 + Math.round(concatPercent * 10 / 100)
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
    if (studio) await supabase.from('podcast_jobs').update({ studio_phase: 'saving', progress: 98 }).eq('id', job.id)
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

    // Keep the desk locked while the next episode's memory is updated.
    const needsMemory = studio && !!job.post_id
    const { error: completionError } = await supabase
      .from('podcast_jobs')
      .update({
        status: needsMemory ? 'processing' : 'completed',
        progress: needsMemory ? 99 : 100,
        ...(studio ? { studio_phase: needsMemory ? 'memory' : 'done' } : {}),
        audio_url: combinedBlob.url,
        segment_urls: segmentUrls.filter(Boolean),
        segment_metadata: segmentMetadata,
        duration_seconds: totalDuration,
        completed_at: needsMemory ? null : new Date().toISOString(),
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

      // Legacy audio-only requests finish memory in after(). A combined
      // Studio run exposes this step and waits for it before reporting done.
      const jobId = job.id
      const postId = job.post_id
      const script = segmentMetadata.map(s => s.speaker + ': ' + s.spokenText).join('\n')
      const recordedAt = new Date().toISOString()
      const saveMemory = async () => {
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
          const message = 'Audio fertig, Memory konnte nicht gespeichert werden.'
          if (!studio) await supabase.from('podcast_jobs').update({ error_message: message }).eq('id', jobId)
          return message
        }

        // Burn one memory-awakening announcement slot. The next script-gen
        // for this locale only sees the awakening block while slots remain.
        try {
          await consumeMemoryAwakeningSlot(personalityLocale)
        } catch (slotErr) {
          console.warn('[Podcast Jobs] Awakening slot decrement failed (non-fatal):', slotErr)
        }
        return null
      }
      if (studio) {
        const [warning, metadata] = await Promise.all([
          saveMemory(), episodeMetadata(supabase, postId, job.script),
        ])
        const { error } = await supabase.from('podcast_jobs').update({
          status: 'completed', progress: 100, studio_phase: 'done', completed_at: new Date().toISOString(),
          script_request: { ...job.script_request, metadata },
          error_message: [warning, !metadata && 'Englischer Titel und Shownotes fehlen.'].filter(Boolean).join(' ') || null,
        }).eq('id', job.id).eq('studio_phase', 'memory')
        if (error) console.error('[Podcast Jobs] Could not confirm memory completion', error)
      } else {
        after(async () => { await saveMemory() })
      }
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
        completed_at: new Date().toISOString(),
        error_message: errorMessage,
      })
      .eq('id', job.id)

    return NextResponse.json(
      { error: errorMessage, jobId: job.id },
      { status: 500 }
    )
  }
}
