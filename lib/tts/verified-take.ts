import { isWavBuffer, pcm16ToWav } from '@/lib/audio/wav'
import { decodeAudio, decodeWAV, resampleChannel, SAMPLE_RATE } from '@/lib/audio/codec'
import { shortenInternalSilence, speechBounds } from '@/lib/audio/speech'
import { type LineDelivery, spokenText } from './line-delivery'
import { transcribeLocal } from './local-transcript'
import { isOpenAIRealtimeModel } from './podcast-voices'
import { renderLine, type RenderedLine, type RenderLineInput } from './render-line'
import { checkTake, corroboratedName, isPlausibleAsrDrift, tokens, type TakeIssue } from './take-quality'
import { isRetryableTTSError, MIN_AUDIO_BYTES } from './retry'

const DETERMINISTIC_VOICES = new Set(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'])

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Splits a multi-sentence turn near the midpoint so both halves contain >= 3 words. */
export function splitIntoTwoSentenceChunks(text: string): [string, string] | null {
  const sentences = text.trim().split(/(?<=[.!?]["”'»]?)\s+/).map(s => s.trim()).filter(Boolean)
  if (sentences.length < 2) return null

  const totalLen = text.length
  let bestSplit = -1
  let bestDist = Infinity
  for (let i = 1; i < sentences.length; i++) {
    const left = sentences.slice(0, i).join(' ')
    const right = sentences.slice(i).join(' ')
    if (wordCount(left) < 3 || wordCount(right) < 3) continue
    const dist = Math.abs(left.length - totalLen / 2)
    if (dist < bestDist) {
      bestDist = dist
      bestSplit = i
    }
  }
  if (bestSplit === -1) return null
  return [sentences.slice(0, bestSplit).join(' '), sentences.slice(bestSplit).join(' ')]
}

/** Maps voices for deterministic `tts-1-hd` fallback (preserving British accent for GUEST/ballad). */
export function fallbackDeterministicVoice(voice: string, speaker?: 'HOST' | 'GUEST'): string {
  if (DETERMINISTIC_VOICES.has(voice)) return voice
  if (speaker === 'GUEST' || voice === 'ballad') return 'fable'
  return 'nova'
}

async function decodeTake(buffer: Buffer): Promise<{ samples: Float32Array; sampleRate: number }> {
  const decoded = isWavBuffer(buffer)
    ? decodeWAV(buffer)
    : { channels: await decodeAudio(buffer), sampleRate: SAMPLE_RATE }
  return { samples: decoded.channels[0], sampleRate: decoded.sampleRate }
}

/** Joins two rendered sentence buffers cleanly with a short natural pause. */
export async function concatWavWithPause(bufA: Buffer, bufB: Buffer, pauseMs = 160): Promise<{ buffer: Buffer; sampleRate: number; durationSec: number }> {
  const decA = await decodeTake(bufA)
  const decB = await decodeTake(bufB)
  const targetRate = decA.sampleRate
  const samplesA = decA.samples
  const samplesB = decB.sampleRate === targetRate
    ? decB.samples
    : resampleChannel(decB.samples, decB.sampleRate, targetRate)

  const boundsA = speechBounds(samplesA, targetRate)
  const boundsB = speechBounds(samplesB, targetRate)
  const pad = Math.round(targetRate * 0.05)
  const endA = Math.min(samplesA.length, boundsA.last + pad)
  const startB = Math.max(0, boundsB.first - pad)
  const sliceA = samplesA.subarray(0, endA)
  const sliceB = samplesB.subarray(startB)
  const pauseLen = Math.round((targetRate * pauseMs) / 1000)

  const merged = new Float32Array(sliceA.length + pauseLen + sliceB.length)
  merged.set(sliceA, 0)
  merged.set(sliceB, sliceA.length + pauseLen)

  const data = Int16Array.from(merged, v => Math.max(-32768, Math.min(32767, Math.round(v * 32768))))
  return {
    buffer: pcm16ToWav(Buffer.from(data.buffer), targetRate),
    sampleRate: targetRate,
    durationSec: merged.length / targetRate,
  }
}

function overlapScore(expected: string, heard: string, lang: string): number {
  const a = tokens(expected, lang)
  if (!a.length) return 0
  const bCounts = new Map<string, number>()
  for (const w of tokens(heard, lang)) bCounts.set(w, (bCounts.get(w) ?? 0) + 1)
  let matched = 0
  for (const w of a) {
    const remaining = bCounts.get(w) ?? 0
    if (remaining > 0) {
      matched++
      bCounts.set(w, remaining - 1)
    }
  }
  return matched / a.length
}

function isHardTruncation(expected: string, heard: string, lang: string): boolean {
  const a = tokens(expected, lang)
  const b = tokens(heard, lang)
  if (!a.length || !b.length) return true
  if (a.length < 4) return b.length < a.length
  const tail2 = a.slice(-2)
  const heardEnd = b.slice(-Math.min(b.length, 4))
  return tail2.every(w => !heardEnd.includes(w))
}

function finishVerified(
  take: RenderedLine,
  pcm: Float32Array,
  original: Float32Array,
  sampleRate: number,
  originalDurationSec: number,
  durationSec: number,
  target: string,
  attempt: number,
  checks: string[],
  transcript: string,
  source: 'realtime-transport' | 'openai-transcription',
  voice: string,
) {
  let finalTake = take
  if (pcm !== original) {
    const data = Int16Array.from(pcm, v => Math.max(-32768, Math.min(32767, Math.round(v * 32768))))
    finalTake = {
      ...take,
      format: 'wav' as const,
      contentType: 'audio/wav' as const,
      buffer: pcm16ToWav(Buffer.from(data.buffer), sampleRate),
      durationSec,
    }
    checks.push('internal silence shortened')
  }
  return {
    ...finalTake,
    spokenText: target,
    quality: {
      status: 'completed' as const,
      attempts: attempt,
      checks,
      transcript,
      source,
      voice,
      rawSeconds: originalDurationSec,
    },
  }
}

/** A single retry budget with fast-path transport verification, targeted OpenAI ASR
 * only on suspect takes, sentence-split / deterministic tts-1-hd escalation on attempt 3,
 * and a best-effort guard so a single flaky line never destroys 100+ recorded takes. */
export async function renderVerifiedTake(
  input: RenderLineInput, delivery: LineDelivery, index: number, lang: string,
  render = renderLine, transcribe = transcribeLocal,
) {
  const target = spokenText(delivery.text)
  const label = 'Take ' + (index + 1) + ' (' + input.speaker + ', ' + input.voice + ')'
  if (!target) throw new Error(label + ' ohne Sprechtext')
  const checks: string[] = []
  let lastHeard = ''
  const useTransportFastPath = transcribe === transcribeLocal

  let bestCandidate: {
    score: number
    take: RenderedLine
    pcm: Float32Array
    original: Float32Array
    sampleRate: number
    originalDurationSec: number
    durationSec: number
    transcript: string
    attempt: number
    voice: string
  } | null = null

  for (let attempt = 1; attempt <= 3; attempt++) {
    let take: RenderedLine
    let attemptVoice = input.voice
    let usedEscalation: 'none' | 'sentence-split' | 'tts-1-hd-fallback' = 'none'

    try {
      if (attempt === 1) {
        const direction: LineDelivery = { ...delivery, cues: delivery.cues?.filter(cue => !cue.startsWith('Start with ')) }
        take = await render({ ...input, singleAttempt: true, literal: false }, direction)
      } else if (attempt === 2) {
        take = await render({ ...input, singleAttempt: true, literal: true }, { text: target, direction: null, mode: 'none' })
      } else if (input.provider === 'openai' && isOpenAIRealtimeModel(input.model)) {
        const split = splitIntoTwoSentenceChunks(target)
        if (split) {
          usedEscalation = 'sentence-split'
          const [partA, partB] = split
          const takeA = await render({ ...input, text: partA, singleAttempt: true, literal: true }, { text: partA, direction: null, mode: 'none' })
          const takeB = await render({ ...input, text: partB, singleAttempt: true, literal: true }, { text: partB, direction: null, mode: 'none' })
          const merged = await concatWavWithPause(takeA.buffer, takeB.buffer, 160)
          const combinedTranscript = [takeA.transcript, takeB.transcript].filter(Boolean).join(' ').trim()
          take = {
            buffer: merged.buffer,
            format: 'wav',
            contentType: 'audio/wav',
            durationSec: merged.durationSec,
            delivery: { text: target, direction: null, mode: 'none' },
            ...(combinedTranscript ? { transcript: combinedTranscript } : {}),
          }
          checks.push('sentence-split')
        } else if (render === renderLine) {
          usedEscalation = 'tts-1-hd-fallback'
          attemptVoice = fallbackDeterministicVoice(input.voice, input.speaker)
          take = await render(
            { ...input, model: 'tts-1-hd', voice: attemptVoice, singleAttempt: true, literal: true },
            { text: target, direction: null, mode: 'stripped' },
          )
          checks.push('tts-1-hd-fallback')
        } else {
          take = await render({ ...input, singleAttempt: true, literal: true }, { text: target, direction: null, mode: 'none' })
        }
      } else {
        take = await render({ ...input, singleAttempt: true, literal: true }, { text: target, direction: null, mode: 'none' })
      }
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
      const decoded = await decodeTake(take.buffer)
      original = decoded.samples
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

    const transportIssues: TakeIssue[] | null = take.transcript
      ? checkTake(target, take.transcript, bounds, lang)
      : null

    // Fast-path: clean signal + matching Realtime transport transcript needs no extra ASR call.
    if (useTransportFastPath && transportIssues !== null && transportIssues.length === 0) {
      return finishVerified(
        take, pcm, original, sampleRate, originalBounds.durationSec, bounds.durationSec,
        target, attempt, checks, take.transcript!, 'realtime-transport', attemptVoice,
      )
    }

    let transcript = bounds.activeSec >= 0.06 ? await transcribe(pcm, sampleRate, lang) : ''
    if (transcript) lastHeard = transcript
    let issues = checkTake(target, transcript, bounds, lang)

    // Decouple trailing silence from text mismatch so long-tail never blocks recovery rules.
    const nonTailIssues = issues.filter(i => i !== 'long-tail')
    if (nonTailIssues.length === 1 && nonTailIssues[0] === 'text-mismatch') {
      const alternate = await transcribe(pcm, sampleRate, lang, target)
      if (alternate) lastHeard = alternate
      const altIssues = checkTake(target, alternate, bounds, lang)
      const altNonTail = altIssues.filter(i => i !== 'long-tail')
      if (!altNonTail.length || corroboratedName(target, alternate, take.transcript, lang)) {
        transcript = alternate
        issues = issues.filter(i => i !== 'text-mismatch')
        checks.push('vocabulary-confirmed')
      }
    }

    if (transportIssues?.some(issue => issue === 'commentary' || issue === 'repetition')) {
      issues.push('commentary')
    }

    // Silence after a complete line can be trimmed by the mixer. A missing ending cannot.
    if (issues.length > 0 && issues.every(i => i === 'long-tail') && !transportIssues?.includes('text-mismatch')) {
      checks.push('trailing silence trimmed')
      issues = []
    }

    const remainingNonTail = issues.filter(i => i !== 'long-tail')
    if (
      attempt === 3 &&
      remainingNonTail.length === 1 &&
      remainingNonTail[0] === 'text-mismatch' &&
      Boolean(take.transcript) &&
      (transportIssues?.filter(i => i !== 'long-tail').length ?? 1) === 0 &&
      isPlausibleAsrDrift(target, transcript, lang)
    ) {
      checks.push('accepted-with-asr-warning')
      issues = []
      console.warn('[Podcast Take] Accepted attempt 3 despite ASR drift:', label, {
        target: target.slice(0, 120),
        heard: transcript.slice(0, 120),
      })
    }

    if (!issues.length) {
      return finishVerified(
        take, pcm, original, sampleRate, originalBounds.durationSec, bounds.durationSec,
        target, attempt, checks, transcript, 'openai-transcription', attemptVoice,
      )
    }

    // Track best usable candidate for the never-destroy-episode guard.
    const eligibleForBestEffort =
      bounds.activeSec >= 0.06 &&
      bounds.peak >= 0.01 &&
      !issues.includes('commentary') &&
      !issues.includes('repetition') &&
      !issues.includes('missing-transcript')

    if (eligibleForBestEffort) {
      const score = overlapScore(target, transcript, lang)
      const hardTrunc = isHardTruncation(target, transcript, lang)
      const qualifies =
        (score >= 0.80 && !hardTrunc && wordCount(target) >= 4) ||
        (attempt === 3 && usedEscalation !== 'none' && score >= 0.85)
      if (qualifies && (!bestCandidate || score > bestCandidate.score)) {
        bestCandidate = {
          score,
          take,
          pcm,
          original,
          sampleRate,
          originalDurationSec: originalBounds.durationSec,
          durationSec: bounds.durationSec,
          transcript,
          attempt,
          voice: attemptVoice,
        }
      }
    }

    checks.push('attempt ' + attempt + ': ' + [...new Set(issues)].join(', '))
  }

  if (bestCandidate) {
    checks.push('accepted-best-effort')
    console.warn('[Podcast Take] Accepted best-effort candidate after 3 attempts:', label, {
      score: bestCandidate.score.toFixed(2),
      attempt: bestCandidate.attempt,
      target: target.slice(0, 120),
      heard: bestCandidate.transcript.slice(0, 120),
    })
    return finishVerified(
      bestCandidate.take,
      bestCandidate.pcm,
      bestCandidate.original,
      bestCandidate.sampleRate,
      bestCandidate.originalDurationSec,
      bestCandidate.durationSec,
      target,
      bestCandidate.attempt,
      checks,
      bestCandidate.transcript,
      'openai-transcription',
      bestCandidate.voice,
    )
  }

  throw new Error(label + ' nach drei Versuchen abgebrochen (' + checks.join(' / ') + '). Solltext „' + target.slice(0, 150) + '“' + (lastHeard ? ' · Gehört „' + lastHeard.slice(0, 150) + '“' : ''))
}
