/**
 * Auswahllisten für das Podcast Studio (Aufnahme-Tab und Stimmtest), ohne
 * Server-Abhängigkeiten. OpenAI-Stimmen wie bisher auf der Admin-Seite;
 * ballad, verse, marin und cedar gibt es mit gpt-4o-mini-tts und gpt-realtime-2.1-mini;
 * nova, fable und onyx nur mit den älteren REST-Modellen (/v1/audio/speech).
 */

export const OPENAI_TTS_MODELS = ['gpt-realtime-2.1-mini', 'gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'] as const
export type OpenAITTSModelId = (typeof OPENAI_TTS_MODELS)[number]

export const DEFAULT_OPENAI_TTS_MODEL: OpenAITTSModelId = 'gpt-realtime-2.1-mini'

export const OPENAI_REALTIME_MODELS = ['gpt-realtime-2.1-mini'] as const
export type OpenAIRealtimeModelId = (typeof OPENAI_REALTIME_MODELS)[number]

export function isOpenAIRealtimeModel(model: unknown): model is OpenAIRealtimeModelId {
  return typeof model === 'string' && (OPENAI_REALTIME_MODELS as readonly string[]).includes(model)
}

export const OPENAI_REALTIME_VOICE_IDS = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
  'marin',
  'cedar',
] as const
export type OpenAIRealtimeVoiceId = (typeof OPENAI_REALTIME_VOICE_IDS)[number]

const REALTIME_VOICE_SET = new Set<string>(OPENAI_REALTIME_VOICE_IDS)

export function isOpenAIRealtimeVoice(voice: unknown): voice is OpenAIRealtimeVoiceId {
  return typeof voice === 'string' && REALTIME_VOICE_SET.has(voice)
}

export const OPENAI_PODCAST_VOICES: Array<{ id: string; name: string; description: string }> = [
  { id: 'nova', name: 'Nova', description: 'Warm, engaging female' },
  { id: 'shimmer', name: 'Shimmer', description: 'Expressive female' },
  { id: 'alloy', name: 'Alloy', description: 'Balanced, neutral' },
  { id: 'echo', name: 'Echo', description: 'Warm male' },
  { id: 'fable', name: 'Fable', description: 'British accent' },
  { id: 'onyx', name: 'Onyx', description: 'Deep, authoritative male' },
  { id: 'coral', name: 'Coral', description: 'Warm, expressive' },
  { id: 'ash', name: 'Ash', description: 'Clear, direct' },
  { id: 'sage', name: 'Sage', description: 'Calm, composed' },
  { id: 'ballad', name: 'Ballad', description: 'Melodic, storytelling' },
  { id: 'verse', name: 'Verse', description: 'Versatile, dynamic' },
  { id: 'marin', name: 'Marin', description: 'Warm, recommended' },
  { id: 'cedar', name: 'Cedar', description: 'Natural, recommended' },
]

export function openaiVoicesForModel(model: string): Array<{ id: string; name: string; description: string }> {
  return isOpenAIRealtimeModel(model)
    ? OPENAI_PODCAST_VOICES.filter((v) => REALTIME_VOICE_SET.has(v.id))
    : OPENAI_PODCAST_VOICES
}

export function fallbackRealtimeVoice(voice: string, role: 'host' | 'guest'): string {
  return isOpenAIRealtimeVoice(voice) ? voice : (role === 'host' ? 'marin' : 'cedar')
}

export const OPENAI_MODEL_LABELS: Record<OpenAITTSModelId, string> = {
  'gpt-realtime-2.1-mini': 'gpt-realtime-2.1-mini (Realtime Nachfolger, WebSocket)',
  'gpt-4o-mini-tts': 'gpt-4o-mini-tts (Sprechanweisungen)',
  'tts-1': 'tts-1 (schnell, günstiger)',
  'tts-1-hd': 'tts-1-hd (HD Qualität)',
}

export const GEMINI_MODEL_LABELS: Record<string, string> = {
  'gemini-3.8-flash-tts': 'Gemini 3.8 Flash TTS',
  'gemini-3.8-flash-lite-tts': 'Gemini 3.8 Flash Lite TTS',
}
