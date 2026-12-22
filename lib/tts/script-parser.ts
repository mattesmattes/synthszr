/**
 * Pure podcast script parsing, emotion-tag handling, and duration estimation.
 * Safe for both server routes and client components (Podcast Voice Lab).
 */

export interface PodcastLine {
  speaker: 'HOST' | 'GUEST'
  text: string
  overlapping?: boolean
  articleIndex?: number
  pauseBeforeMs?: number
  intermezzoBefore?: boolean
}

export type OpenAIVoice =
  | 'alloy'
  | 'echo'
  | 'fable'
  | 'nova'
  | 'onyx'
  | 'shimmer'
  | 'coral'
  | 'ash'
  | 'sage'
  | 'ballad'
  | 'verse'
  | 'marin'
  | 'cedar'

export type OpenAIModel = 'tts-1' | 'tts-1-hd' | 'gpt-4o-mini-tts' | 'gpt-realtime-2.1-mini'

export interface PodcastScript {
  lines: PodcastLine[]
  hostVoiceId: string
  guestVoiceId: string
  openaiModel?: OpenAIModel
  lang?: string
}

export interface SegmentMetadata {
  index: number
  speaker: 'HOST' | 'GUEST'
  text: string
  startTime: number
  durationEstimate: number
  spokenText?: string
  pauseBeforeMs?: number
  intermezzoBefore?: boolean
  quality?: { status: 'completed'; attempts: number; checks: string[]; transcript: string; source: string; voice: string; rawSeconds: number }
  overlapping?: boolean
  articleIndex?: number
}

export interface PodcastGenerationResult {
  success: boolean
  audioBuffer?: Buffer
  segmentBuffers?: Buffer[]
  segmentMetadata?: SegmentMetadata[]
  durationSeconds?: number
  error?: string
  debug?: {
    totalLines: number
    successfulLines: number
    failedLines: number
    errors: string[]
  }
}

export interface PodcastProgressEvent {
  type: 'start' | 'line' | 'error' | 'done'
  index?: number
  total?: number
  speaker?: 'HOST' | 'GUEST'
  elapsedMs?: number
  bytes?: number
  message?: string
}

const TTS_PRONUNCIATIONS: Record<string, string> = {
  Synthszr: 'Synthesizer',
  synthszr: 'synthesizer',
  SYNTHSZR: 'SYNTHESIZER',
}

export function prepareTTSText(text: string): string {
  let result = text
  for (const [from, to] of Object.entries(TTS_PRONUNCIATIONS)) {
    result = result.replaceAll(from, to)
  }
  return result
}

const DIRECTIVE_TAG_NAMES = new Set(['beat', 'short pause', 'long pause', 'longer pause', 'paper rustle', 'sip'])

export function stripEmotionTags(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\s*/g, (match, content: string) => {
      if (DIRECTIVE_TAG_NAMES.has(content.toLowerCase().trim())) return match
      return ''
    })
    .trim()
}

export function extractEmotionTag(text: string): { emotion: string | null; cleanText: string } {
  const match = text.match(/^\[([^\]]+)\]\s*/)
  if (match) {
    const content = match[1].trim()
    if (DIRECTIVE_TAG_NAMES.has(content.toLowerCase())) {
      return { emotion: null, cleanText: text }
    }
    return { emotion: content, cleanText: text.slice(match[0].length) }
  }
  return { emotion: null, cleanText: text }
}

const LEGACY_EMOTION_INSTRUCTIONS: Record<string, string> = {
  cheerfully: 'Voice Affect: Cheerful and warm. Tone: Upbeat and positive, genuinely happy. Pacing: Slightly faster, energetic.',
  thoughtfully: 'Voice Affect: Contemplative and measured. Tone: Reflective, as if weighing each word. Pacing: Slower, with natural pauses between thoughts.',
  seriously: 'Voice Affect: Grave and authoritative. Tone: Earnest, conveying importance and weight. Pacing: Deliberate and measured, no rushing.',
  excitedly: 'Voice Affect: Enthusiastic, barely contained energy. Tone: Thrilled, infectious excitement. Pacing: Fast, breathless, words tumbling out.',
  skeptically: 'Voice Affect: Doubtful, questioning. Tone: Unconvinced, probing. Pacing: Measured, with slight rises at the end of phrases.',
  laughing: 'Voice Affect: Amused, speaking through laughter. Tone: Warm, genuine amusement. Emotion: Let a real laugh break through between words.',
  sighing: 'Voice Affect: Reflective, slightly weary. Tone: Resigned or exasperated. Pacing: Start with an audible exhale, then slower delivery.',
  whispering: 'Voice Affect: Soft, intimate, conspiratorial. Tone: Secretive, drawing the listener in. Pacing: Slower, breathy, low volume.',
  interrupting: 'Voice Affect: Urgent, assertive. Tone: Cannot wait to speak, jumping in. Pacing: Abrupt start, fast, overlapping energy.',
  curiously: 'Voice Affect: Inquisitive, fascinated. Tone: Genuinely interested, wanting to know more. Pacing: Engaged, slight rises at key words.',
  dramatically: 'Voice Affect: Theatrical, expressive. Tone: Grand, with flair. Pacing: Varied — pauses before reveals, emphasis on key words.',
  calmly: 'Voice Affect: Steady, grounded, reassuring. Tone: Composed, unshakeable. Pacing: Even and unhurried.',
  enthusiastically: 'Voice Affect: Passionate, high energy. Tone: Genuinely thrilled, infectious. Pacing: Fast, animated, pouring energy into every word.',
}

export function emotionToInstruction(emotion: string | null): string {
  if (!emotion) return 'Speak naturally as a conversational podcast host.'
  const legacyInstruction = LEGACY_EMOTION_INSTRUCTIONS[emotion.toLowerCase()]
  if (legacyInstruction) return legacyInstruction
  return emotion
}

export function stripDirectiveTags(text: string): string {
  return text.replace(/\[(?:beat|short pause|long pause|longer pause|paper rustle|sip)\]\s*/gi, '').trim()
}

export function parseScriptText(rawScript: string): PodcastLine[] {
  const lines: PodcastLine[] = []
  const rawLines = rawScript.split(/---MOMENTS---/i)[0].split('\n').filter((line) => line.trim())

  let currentArticle = 1
  let pendingIntermezzo = false
  let pauseBeforeMs = 0
  let intermezzoAlreadyAssigned = false

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim()

    const articleMatch = trimmed.match(/^\[\s*ARTICLE\s+(\d+)\s*\]\s*$/i)
    if (articleMatch) {
      const n = parseInt(articleMatch[1], 10)
      if (Number.isFinite(n) && n >= 1) currentArticle = n
      continue
    }

    if (/^\[\s*INTERMEZZO\s*\]\s*$/i.test(trimmed)) {
      if (!intermezzoAlreadyAssigned) pendingIntermezzo = true
      continue
    }

    if (/^\[(beat|pause|short pause|long pause|longer pause)\]$/i.test(trimmed)) {
      pauseBeforeMs = /long/i.test(trimmed) ? 780 : 500
      continue
    }

    const hostMatch = trimmed.match(/^HOST\s*(?:\(overlapping\))?\s*:\s*(.+)$/i)
    const guestMatch = trimmed.match(/^GUEST\s*(?:\(overlapping\))?\s*:\s*(.+)$/i)
    const isOverlapping = /\(overlapping\)/i.test(trimmed)

    if (hostMatch || guestMatch) {
      const intermezzoFlag = {
        ...(pendingIntermezzo && { intermezzoBefore: true }),
        ...(pauseBeforeMs && { pauseBeforeMs }),
      }
      pauseBeforeMs = 0
      if (pendingIntermezzo) {
        pendingIntermezzo = false
        intermezzoAlreadyAssigned = true
      }
      if (hostMatch) {
        lines.push({
          speaker: 'HOST',
          text: hostMatch[1].trim(),
          articleIndex: currentArticle,
          ...(isOverlapping && { overlapping: true }),
          ...intermezzoFlag,
        })
      } else if (guestMatch) {
        lines.push({
          speaker: 'GUEST',
          text: guestMatch[1].trim(),
          articleIndex: currentArticle,
          ...(isOverlapping && { overlapping: true }),
          ...intermezzoFlag,
        })
      }
    }
  }

  return lines
}

/** Observed voice speeds in the two edited pilots, excluding pauses. */
export function speechWords(line: PodcastLine): number {
  return line.text.replace(/\[[^\]]+\]/g, ' ').trim().split(/\s+/).filter(Boolean).length
}

export function lineSeconds(line: PodcastLine) {
  const words = speechWords(line)
  // Only a delivery cue changes the pace, never “fast” in the dialogue itself.
  const pace = /^\[[^\]]*\b(fast|quick|rapid|schnell|rasch)\b/i.test(line.text) ? 1.08 : 1
  return 60 * words / ((line.speaker === 'HOST' ? 149 : 142) * pace) +
    (line.pauseBeforeMs ?? (line.overlapping ? -150 : words <= 3 ? 130 : 250)) / 1000
}

export function episodeWords(minutes: number) {
  // Leave headroom for arithmetic, names, music and spontaneous pauses.
  return Math.max(1, Math.round(minutes * 132))
}

// Planning only. Both the studio track and the bundled fallback run for ~76 s.
// Playback always follows the decoded asset, even if a longer track is uploaded.
export const DEFAULT_OUTRO_DURATION_SEC = 76
export function estimatePodcastDuration(script: PodcastLine[], musicSeconds = 3 + DEFAULT_OUTRO_DURATION_SEC - 10): number {
  return script.length ? Math.round(musicSeconds + script.reduce((sum, line) => sum + lineSeconds(line), 0)) : 0
}

export function validateScriptEmotions(_script: PodcastLine[]): string[] {
  return []
}
