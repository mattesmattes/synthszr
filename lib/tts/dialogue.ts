import type { PodcastGenerationResult, PodcastProgressEvent, PodcastScript, SegmentMetadata } from './script-parser'
import { prepareLineForTTS, isSpeakable } from './line-delivery'
import { renderVerifiedTake } from './verified-take'
import { fallbackRealtimeVoice, isOpenAIRealtimeModel } from './podcast-voices'
import { concatenateWithCrossfade, type AudioSegment, type CrossfadeOptions } from '@/lib/audio/crossfade'
import { masterDurationSeconds } from '@/lib/audio/wav'

/** The synchronous API uses the same take checks and sample clock as queued jobs. */
export async function generatePodcastDialogue(
  script: PodcastScript, onProgress?: (event: PodcastProgressEvent) => void, mix: CrossfadeOptions = {},
): Promise<PodcastGenerationResult> {
  const model = script.openaiModel || 'gpt-4o-mini-tts'
  const lines = script.lines.map((line, index) => ({
    line, index, delivery: prepareLineForTTS({ provider: 'openai', model, text: line.text }),
  })).filter(({ delivery }) => isSpeakable(delivery))
  const total = lines.length
  if (!total) return { success: false, error: 'Script has no valid dialogue lines' }
  const segments: AudioSegment[] = []
  const segmentMetadata: SegmentMetadata[] = []
  try {
    onProgress?.({ type: 'start', total })
    for (let batch = 0; batch < total; batch += 4) {
      await Promise.all(lines.slice(batch, batch + 4).map(async ({ line, index, delivery }, n) => {
        const i = batch + n
        const started = Date.now()
        const host = line.speaker === 'HOST'
        const id = host ? script.hostVoiceId : script.guestVoiceId
        const voice = isOpenAIRealtimeModel(model) ? fallbackRealtimeVoice(id, host ? 'host' : 'guest') : id
        const take = await renderVerifiedTake({
          provider: 'openai', model, voice, text: line.text, speaker: line.speaker,
        }, delivery, index, script.lang ?? 'en')
        segments[i] = { ...line, buffer: take.buffer }
        segmentMetadata[i] = { ...line, index, startTime: 0, durationEstimate: take.durationSec,
          spokenText: take.spokenText, quality: take.quality }
        onProgress?.({ type: 'line', index: i, total, speaker: line.speaker, elapsedMs: Date.now() - started, bytes: take.buffer.length })
      }))
    }
    const audioBuffer = await concatenateWithCrossfade(segments, { ...mix,
      onTiming: (i, startTime, durationEstimate) => Object.assign(segmentMetadata[i], { startTime, durationEstimate }),
    })
    const durationSeconds = Math.round(masterDurationSeconds(audioBuffer))
    onProgress?.({ type: 'done', total })
    return { success: true, audioBuffer, segmentBuffers: segments.map(s => s.buffer), segmentMetadata, durationSeconds,
      debug: { totalLines: total, successfulLines: total, failedLines: 0, errors: [] } }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    onProgress?.({ type: 'error', message: error })
    return { success: false, error }
  }
}
