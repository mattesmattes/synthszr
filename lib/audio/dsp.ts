import { SAMPLE_RATE } from './codec'

export interface AnalyzedSegment {
  pcm: Float32Array[]
  speaker: 'HOST' | 'GUEST'
  text: string
  wordCount: number
  isShortReaction: boolean
  isInterrupting: boolean
  isOverlapping: boolean
  isQuestion: boolean
  endsWithTrailOff: boolean
  silenceAtEndMs: number
}

// Stereo panning defaults (0.0 = full left, 1.0 = full right)
export const DEFAULT_STEREO_HOST = 0.35
export const DEFAULT_STEREO_GUEST = 0.65

// Overlap defaults (in milliseconds)
export const DEFAULT_OVERLAP_SHORT_REACTION = 250
export const DEFAULT_OVERLAP_INTERRUPTING = 180
export const DEFAULT_OVERLAP_AFTER_QUESTION = 80
export const DEFAULT_OVERLAP_SPEAKER_CHANGE = 50
export const OVERLAP_SAME_SPEAKER = 0
export const MIN_SEGMENT_FOR_OVERLAP = 300

const SHORT_REACTIONS = new Set([
  // German
  'ja', 'ja!', 'nein', 'mhm', 'hmm', 'aha', 'oh', 'oh!', 'genau', 'genau!',
  'richtig', 'richtig!', 'stimmt', 'stimmt!', 'klar', 'klar!', 'okay', 'ok',
  'echt', 'echt?', 'wirklich', 'wirklich?', 'interessant', 'interessant!',
  'wow', 'krass', 'absolut', 'definitiv', 'natürlich', 'na klar',
  'hm', 'warte', 'warte mal', 'warte, was', 'was', 'echt jetzt', 'ach so', 'ernsthaft', 'moment', 'naja', 'na ja',
  // English
  'yes', 'yes!', 'no', 'yeah', 'right', 'right!', 'exactly', 'exactly!',
  'sure', 'okay', 'interesting', 'interesting!', 'really', 'really?',
  'wow', 'absolutely', 'definitely', 'of course', 'true', 'true!',
  'mm-hmm', 'uh-huh', 'nope', 'yep', 'wait', 'wait, what', 'wait what', 'what', 'no way', 'seriously', 'hold on', 'fair', 'fair enough',
])

export interface OverlapSettings {
  reactionMs: number
  interruptMs: number
  questionMs: number
  speakerChangeMs: number
  overlappingMs: number
}

/**
 * Apply stereo panning to PCM channels based on speaker identity.
 * Uses constant-power panning to maintain perceived loudness.
 */
export function applyStereoPosition(
  pcm: Float32Array[],
  speaker: 'HOST' | 'GUEST',
  stereoPositions?: { HOST: number; GUEST: number },
): Float32Array[] {
  const pan = stereoPositions?.[speaker] ?? (speaker === 'HOST' ? DEFAULT_STEREO_HOST : DEFAULT_STEREO_GUEST)
  const leftGain = Math.cos(pan * Math.PI / 2)
  const rightGain = Math.sin(pan * Math.PI / 2)

  const mono = pcm[0]
  const left = new Float32Array(mono.length)
  const right = new Float32Array(mono.length)

  for (let i = 0; i < mono.length; i++) {
    left[i] = mono[i] * leftGain
    right[i] = mono[i] * rightGain
  }

  return [left, right]
}

/**
 * Detect silence at the end of an audio segment
 * Returns duration of trailing silence in milliseconds
 */
export function detectTrailingSilence(pcm: Float32Array[], thresholdDb: number = -40): number {
  const threshold = Math.pow(10, thresholdDb / 20)
  const channel = pcm[0]

  let silentSamples = 0
  for (let i = channel.length - 1; i >= 0; i--) {
    if (Math.abs(channel[i]) > threshold) {
      break
    }
    silentSamples++
  }

  return (silentSamples / SAMPLE_RATE) * 1000
}

export function detectLeadingSilence(pcm: Float32Array[], thresholdDb: number = -40): number {
  const threshold = Math.pow(10, thresholdDb / 20)
  const channel = pcm[0]

  let silentSamples = 0
  for (let i = 0; i < channel.length; i++) {
    if (Math.abs(channel[i]) > threshold) {
      break
    }
    silentSamples++
  }

  return (silentSamples / SAMPLE_RATE) * 1000
}

export function trimLeadingSilence(pcm: Float32Array[], silenceMs: number, keepMs: number = 10): Float32Array[] {
  const trimMs = Math.max(0, silenceMs - keepMs)
  const samplesToTrim = Math.floor((trimMs / 1000) * SAMPLE_RATE)

  if (samplesToTrim <= 0 || samplesToTrim >= pcm[0].length) {
    return pcm
  }

  return pcm.map(ch => ch.slice(samplesToTrim))
}

/**
 * Analyze a segment's text to determine dialogue patterns
 */
export function analyzeText(text: string): {
  wordCount: number
  isShortReaction: boolean
  isInterrupting: boolean
  isQuestion: boolean
  endsWithTrailOff: boolean
} {
  const cleanText = text
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  const words = cleanText.split(/\s+/).filter(w => w.length > 0)
  const wordCount = words.length
  const isInterrupting = /\[interrupting\]/i.test(text)
  const isShortReaction = wordCount <= 3 &&
    SHORT_REACTIONS.has(cleanText.toLowerCase().replace(/[!?.,]+$/, ''))
  const isQuestion = cleanText.endsWith('?')
  const endsWithTrailOff = /(?:\.\.\.|…|—)$/.test(cleanText)

  return { wordCount, isShortReaction, isInterrupting, isQuestion, endsWithTrailOff }
}

/**
 * Calculate optimal overlap duration between two segments
 */
export function calculateOverlap(
  current: AnalyzedSegment,
  next: AnalyzedSegment,
  overlapOpts?: OverlapSettings,
): number {
  const reactionMs = overlapOpts?.reactionMs ?? DEFAULT_OVERLAP_SHORT_REACTION
  const interruptMs = overlapOpts?.interruptMs ?? DEFAULT_OVERLAP_INTERRUPTING
  const questionMs = overlapOpts?.questionMs ?? DEFAULT_OVERLAP_AFTER_QUESTION
  const speakerChangeMs = overlapOpts?.speakerChangeMs ?? DEFAULT_OVERLAP_SPEAKER_CHANGE
  const overlappingMs = overlapOpts?.overlappingMs ?? 500

  const currentDurationMs = (current.pcm[0].length / SAMPLE_RATE) * 1000
  const nextDurationMs = (next.pcm[0].length / SAMPLE_RATE) * 1000

  if (next.isOverlapping) {
    const overlapMs = Math.min(overlappingMs, currentDurationMs * 0.4, nextDurationMs * 0.95)
    console.log(`[Crossfade] Overlapping: "${next.text.substring(0, 40)}..." → ${overlapMs.toFixed(0)}ms (slider=${overlappingMs}ms)`)
    return overlapMs
  }

  if (currentDurationMs < MIN_SEGMENT_FOR_OVERLAP || nextDurationMs < MIN_SEGMENT_FOR_OVERLAP) {
    return 0
  }

  if (current.speaker === next.speaker) {
    return OVERLAP_SAME_SPEAKER
  }

  if (next.isShortReaction) {
    console.log(`[Crossfade] Short reaction detected: "${next.text.substring(0, 30)}..."`)
    return Math.min(reactionMs, currentDurationMs * 0.3, nextDurationMs * 0.5)
  }

  if (next.isInterrupting) {
    console.log(`[Crossfade] Interrupting tag detected`)
    return Math.min(interruptMs, currentDurationMs * 0.25)
  }

  if (current.isQuestion) {
    return Math.min(questionMs, currentDurationMs * 0.1)
  }

  if (current.endsWithTrailOff) {
    return Math.min(interruptMs, currentDurationMs * 0.2)
  }

  return Math.min(speakerChangeMs, currentDurationMs * 0.05)
}

/**
 * Trim detected silence from end of audio
 */
export function trimSilence(pcm: Float32Array[], silenceMs: number, keepMs: number = 30): Float32Array[] {
  const trimMs = Math.max(0, silenceMs - keepMs)
  const samplesToTrim = Math.floor((trimMs / 1000) * SAMPLE_RATE)

  if (samplesToTrim <= 0 || samplesToTrim >= pcm[0].length) {
    return pcm
  }

  return pcm.map(ch => ch.slice(0, ch.length - samplesToTrim))
}

/**
 * Apply crossfade with exponential curve for more natural sound
 */
export function applyCrossfade(
  endOfFirst: Float32Array[],
  startOfSecond: Float32Array[],
  fadeLength: number,
): Float32Array[] {
  const result: Float32Array[] = [
    new Float32Array(fadeLength),
    new Float32Array(fadeLength),
  ]

  for (let i = 0; i < fadeLength; i++) {
    const t = i / fadeLength
    const fadeOut = Math.pow(1 - t, 1.5)
    const fadeIn = Math.pow(t, 0.8)
    const total = fadeOut + fadeIn
    const normFadeOut = fadeOut / Math.max(total, 1)
    const normFadeIn = fadeIn / Math.max(total, 1)

    for (let ch = 0; ch < 2; ch++) {
      result[ch][i] = (endOfFirst[ch][i] * normFadeOut) + (startOfSecond[ch][i] * normFadeIn)
    }
  }

  return result
}

/**
 * Apply additive overlap — both speakers at full volume simultaneously.
 * Uses soft-limiter (tanh) to prevent clipping when signals stack.
 */
export function applyAdditiveOverlap(
  endOfFirst: Float32Array[],
  startOfSecond: Float32Array[],
  overlapLength: number,
): Float32Array[] {
  const result: Float32Array[] = [
    new Float32Array(overlapLength),
    new Float32Array(overlapLength),
  ]

  for (let i = 0; i < overlapLength; i++) {
    const fadeIn = Math.min(1, i / (overlapLength * 0.15))
    const fadeOut = Math.min(1, (overlapLength - i) / (overlapLength * 0.15))

    for (let ch = 0; ch < 2; ch++) {
      const mixed = (endOfFirst[ch][i] * fadeOut) + (startOfSecond[ch][i] * fadeIn)
      result[ch][i] = Math.abs(mixed) < 0.8 ? mixed : Math.tanh(mixed * 1.2) / Math.tanh(1.2)
    }
  }

  return result
}
