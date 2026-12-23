import { isWavBuffer, pcm16ToWav } from '@/lib/audio/wav'
import { decodeAudio, decodeWAV, SAMPLE_RATE } from '@/lib/audio/codec'
import { shortenInternalSilence, speechBounds } from '@/lib/audio/speech'
import { type LineDelivery, spokenText } from './line-delivery'
import { transcribeLocal } from './local-transcript'
import { renderLine, type RenderLineInput } from './render-line'
import { checkTake, corroboratedName, isPlausibleAsrDrift } from './take-quality'
import { isRetryableTTSError, MIN_AUDIO_BYTES } from './retry'

/** A single retry budget for both incomplete responses and failed audio checks.
 * Nothing is uploaded, mixed or remembered until the independent check passes. */
export async function renderVerifiedTake(
  input: RenderLineInput, delivery: LineDelivery, index: number, lang: string,
  render = renderLine, transcribe = transcribeLocal,
) {
  const target = spokenText(delivery.text)
  const label = 'Take ' + (index + 1) + ' (' + input.speaker + ', ' + input.voice + ')'
  if (!target) throw new Error(label + ' ohne Sprechtext')
  const checks: string[] = []
  let lastHeard = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    const direction: LineDelivery = attempt === 1
      ? { ...delivery, cues: delivery.cues?.filter(cue => !cue.startsWith('Start with ')) }
      : { text: target, direction: null, mode: 'none' }
    let take
    try {
      take = await render({ ...input, singleAttempt: true, literal: attempt === 3 }, direction)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!isRetryableTTSError(message) && !/incomplete realtime|before response.done/i.test(message)) throw error
      checks.push('attempt ' + attempt + ': incomplete')
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
      continue
    }
    if (take.buffer.length < MIN_AUDIO_BYTES) {
      checks.push('attempt ' + attempt + ': empty')
      continue
    }
    let original: Float32Array, sampleRate: number, originalBounds
    try {
      const decoded = isWavBuffer(take.buffer)
        ? decodeWAV(take.buffer) : { channels: await decodeAudio(take.buffer), sampleRate: SAMPLE_RATE }
      original = decoded.channels[0]
      sampleRate = decoded.sampleRate
      originalBounds = speechBounds(original, sampleRate)
    } catch {
      // Only retry invalid source audio. An unavailable ASR service must
      // stop the job instead of spending the remaining speech budget.
      checks.push('attempt ' + attempt + ': invalid-audio')
      continue
    }
    const pcm = originalBounds.internalSilenceSec > 1.6 ? shortenInternalSilence(original, sampleRate) : original
    const bounds = pcm === original ? originalBounds : speechBounds(pcm, sampleRate)
    let transcript = bounds.activeSec >= .06 ? await transcribe(pcm, sampleRate, lang) : ''
    if (transcript) lastHeard = transcript
    let issues = checkTake(target, transcript, bounds, lang)
    const transportIssues = take.transcript ? checkTake(target, take.transcript, bounds, lang) : []
    if (issues.length === 1 && issues[0] === 'text-mismatch') {
      const alternate = await transcribe(pcm, sampleRate, lang, target)
      if (alternate) lastHeard = alternate
      if (!checkTake(target, alternate, bounds, lang).length ||
          corroboratedName(target, alternate, take.transcript, lang)) {
        transcript = alternate
        issues = []
        checks.push('vocabulary-confirmed')
      }
    }
    if (transportIssues.some(issue => issue === 'commentary' || issue === 'repetition')) issues.push('commentary')
    // Silence after a complete line can be trimmed. A missing ending cannot.
    if (issues.length === 1 && issues[0] === 'long-tail' && !transportIssues.includes('text-mismatch')) {
      checks.push('trailing silence trimmed')
      issues = []
    }
    if (
      attempt === 3 &&
      issues.length === 1 &&
      issues[0] === 'text-mismatch' &&
      Boolean(take.transcript) &&
      transportIssues.length === 0 &&
      isPlausibleAsrDrift(target, transcript, lang)
    ) {
      checks.push('accepted-with-asr-warning')
      issues = []
      console.warn('[Podcast Take] Accepted attempt 3 despite local ASR drift:', label, {
        target: target.slice(0, 120),
        heard: transcript.slice(0, 120),
      })
    }
    if (!issues.length) {
      if (pcm !== original) {
        const data = Int16Array.from(pcm, v => Math.max(-32768, Math.min(32767, Math.round(v * 32768))))
        take = { ...take, format: 'wav' as const, contentType: 'audio/wav' as const,
          buffer: pcm16ToWav(Buffer.from(data.buffer), sampleRate), durationSec: bounds.durationSec }
        checks.push('internal silence shortened')
      }
      return { ...take, spokenText: target, quality: {
        status: 'completed' as const, attempts: attempt, checks, transcript,
        source: 'local-whisper-base', voice: input.voice, rawSeconds: originalBounds.durationSec,
      } }
    }
    checks.push('attempt ' + attempt + ': ' + [...new Set(issues)].join(', '))
  }
  throw new Error(label + ' nach drei Versuchen abgebrochen (' + checks.join(' / ') + '). Solltext „' + target.slice(0, 150) + '“' + (lastHeard ? ' · Gehört „' + lastHeard.slice(0, 150) + '“' : ''))
}
