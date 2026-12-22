import type { GeminiTTSModel, PodcastTTSProvider } from '@/lib/tts/gemini-voices'
import type { AudioEnvelope } from '@/lib/audio/envelope'

export type TTSVoice =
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

export type TTSModel = 'tts-1' | 'tts-1-hd' | 'gpt-4o-mini-tts' | 'gpt-realtime-2.1-mini'

export interface TTSSettings {
  tts_news_voice_de: TTSVoice
  tts_news_voice_en: TTSVoice
  tts_synthszr_voice_de: TTSVoice
  tts_synthszr_voice_en: TTSVoice
  tts_model: TTSModel
  tts_enabled: boolean
  podcast_host_voice_id: string
  podcast_guest_voice_id: string
  podcast_host_voice_de: string
  podcast_guest_voice_de: string
  podcast_host_voice_en: string
  podcast_guest_voice_en: string
  podcast_duration_minutes: number
  podcast_dialogue_rules_en: string | null
  podcast_dialogue_rules_default_en: string
  mixing_settings: MixingSettings | null
  podcast_tts_provider?: PodcastTTSProvider
  gemini_tts_model?: GeminiTTSModel
  gemini_host_voice_de?: string
  gemini_guest_voice_de?: string
  gemini_host_voice_en?: string
  gemini_guest_voice_en?: string
}

export type CurveType = 'linear' | 'exponential'

export interface MixingSettings {
  intro_enabled: boolean
  intro_full_sec: number
  intro_bed_sec: number
  intro_bed_volume: number
  intro_fadeout_sec: number
  intro_dialog_fadein_sec: number
  intro_fadeout_curve: CurveType
  intro_dialog_curve: CurveType
  outro_enabled: boolean
  outro_crossfade_sec: number
  outro_rise_sec: number
  outro_bed_volume: number
  outro_final_start_sec: number
  outro_rise_curve: CurveType
  outro_final_curve: CurveType
  intermezzo_enabled: boolean
  intermezzo_after_article: number // 2-6, "ab Artikel N als Bg-Musik"
  intermezzo_fadein_sec: number
  intermezzo_bed_sec: number
  intermezzo_bed_volume: number
  intermezzo_fadeout_sec: number
  intermezzo_fadein_curve: CurveType
  intermezzo_fadeout_curve: CurveType
  stereo_host: number
  stereo_guest: number
  overlap_reaction_ms: number
  overlap_interrupt_ms: number
  overlap_question_ms: number
  overlap_speaker_ms: number
  overlap_overlapping_ms: number
  // Envelope-based mixing (takes precedence when present)
  intro_music_envelope?: AudioEnvelope
  intro_dialog_envelope?: AudioEnvelope
  outro_music_envelope?: AudioEnvelope
  outro_dialog_envelope?: AudioEnvelope
  intermezzo_music_envelope?: AudioEnvelope
  intermezzo_dialog_envelope?: AudioEnvelope
}

export const DEFAULT_MIXING: MixingSettings = {
  intro_enabled: true,
  intro_full_sec: 3,
  intro_bed_sec: 7,
  intro_bed_volume: 20,
  intro_fadeout_sec: 3,
  intro_dialog_fadein_sec: 1,
  intro_fadeout_curve: 'exponential',
  intro_dialog_curve: 'exponential',
  outro_enabled: true,
  outro_crossfade_sec: 10,
  outro_rise_sec: 3,
  outro_bed_volume: 20,
  outro_final_start_sec: 7,
  outro_rise_curve: 'exponential',
  outro_final_curve: 'exponential',
  intermezzo_enabled: false,
  intermezzo_after_article: 3,
  intermezzo_fadein_sec: 2,
  intermezzo_bed_sec: 6,
  intermezzo_bed_volume: 18,
  intermezzo_fadeout_sec: 2,
  intermezzo_fadein_curve: 'exponential',
  intermezzo_fadeout_curve: 'exponential',
  stereo_host: 35,
  stereo_guest: 65,
  overlap_reaction_ms: 250,
  overlap_interrupt_ms: 180,
  overlap_question_ms: 80,
  overlap_speaker_ms: 50,
  overlap_overlapping_ms: 500,
}

export interface PersonalityState {
  id: string
  locale: string
  episode_count: number
  relationship_phase: string
  host_warmth: number
  host_humor: number
  host_formality: number
  host_curiosity: number
  host_self_awareness: number
  guest_confidence: number
  guest_playfulness: number
  guest_directness: number
  guest_empathy: number
  guest_self_awareness: number
  mutual_comfort: number
  flirtation_tendency: number
  self_irony: number
  inside_joke_count: number
  host_name: string | null
  relationship_paused: boolean
  current_mood: string
  memorable_moments: Array<{ episode: number; text: string; type?: string }>
  last_episode_at: string | null
  created_at: string
  updated_at: string
}

export type PodcastLocale = 'de' | 'en' | 'cs' | 'nds'

export const PODCAST_LOCALES: { code: PodcastLocale; name: string; ttsLang: 'de' | 'en' }[] = [
  { code: 'de', name: 'Deutsch', ttsLang: 'de' },
  { code: 'en', name: 'English', ttsLang: 'en' },
  { code: 'cs', name: 'Čeština', ttsLang: 'en' },
  { code: 'nds', name: 'Plattdüütsch', ttsLang: 'en' },
]

export const EXAMPLE_PODCAST_SCRIPT = `HOST: [cheerful and warm, genuinely happy, slightly faster pacing] Good morning and welcome to Synthszr Daily! I'm your host, and today we have some exciting market news to discuss.
GUEST: [contemplative, measured pacing, weighing each word] Thanks for having me. And yes... the markets are definitely giving us a lot to talk about today.
HOST: [inquisitive, fascinated, wanting to know more] Let's dive right in. What caught your attention this morning?
GUEST: [enthusiastic, fast and breathless, barely contained excitement] Well, the Fed minutes came out and... [grave and authoritative, deliberate pacing] I have to say, the hawkish tone surprised me a bit.
HOST: [curious, engaged, slight rise in tone] Interesting. How do you think that will impact tech stocks?
GUEST: [doubtful, probing tone, unconvinced] Look... the market has been pricing in rate cuts for months now. If those get pushed back, we could see some volatility.
HOST: [warm, appreciative, winding down] Great insights as always! That's all the time we have for today.
GUEST: [amused, speaking through laughter, warm] Until next time!`

export const DEFAULT_PERSONALITY: Partial<PersonalityState> = {
  host_warmth: 0.5, host_humor: 0.4, host_formality: 0.6, host_curiosity: 0.7, host_self_awareness: 0.2,
  guest_confidence: 0.6, guest_playfulness: 0.3, guest_directness: 0.7, guest_empathy: 0.4, guest_self_awareness: 0.2,
  mutual_comfort: 0.2, flirtation_tendency: 0.0,
}

export function calcPosition(state: Partial<PersonalityState>, role: 'host' | 'guest'): { x: number; y: number } {
  if (role === 'host') {
    const x = ((state.host_warmth ?? 0.5) + (state.host_curiosity ?? 0.7) + (1 - (state.host_formality ?? 0.6))) / 3
    const y = ((state.host_humor ?? 0.4) + (state.host_self_awareness ?? 0.2) + (1 - (state.host_formality ?? 0.6))) / 3
    return { x, y }
  }
  const x = ((state.guest_empathy ?? 0.4) + (state.guest_playfulness ?? 0.3) + (1 - (state.guest_directness ?? 0.7))) / 3
  const y = ((state.guest_confidence ?? 0.6) + (state.guest_playfulness ?? 0.3) + (state.guest_self_awareness ?? 0.2)) / 3
  return { x, y }
}

export const PHASE_LABELS: Record<string, string> = {
  strangers: 'Fremde',
  acquaintances: 'Bekannte',
  colleagues: 'Kollegen',
  friends: 'Freunde',
  close_friends: 'Enge Freunde',
}

/**
 * Antwort von /api/podcast/translate-metadata lesen. Ein Fehlerstatus (502)
 * wird zur Exception — PROD-BEFUND 2026-10-10: `res.json()` ohne Statusprüfung
 * plus `data.title || post.title` setzte bei jedem Modellfehler still den
 * deutschen Titel und Auszug in die Felder „(EN)".
 */
export async function readTranslatedMetadata(res: Response): Promise<{ title: string; subtitle: string; description: string }> {
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.title) {
    throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`)
  }
  return { title: data.title, subtitle: data.subtitle || '', description: data.description || '' }
}

export function translationErrorText(err: unknown): string {
  const detail = err instanceof Error ? err.message : String(err)
  return `Englische Übersetzung fehlgeschlagen — Titel und Show Notes sind noch deutsch. (${detail})`
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export const MOMENT_TYPE_STYLES: Record<string, { label: string; color: string }> = {
  joke: { label: 'Witz', color: 'bg-yellow-500/20 text-yellow-700' },
  slip_up: { label: 'Versprecher', color: 'bg-orange-500/20 text-orange-700' },
  ai_reflection: { label: 'KI', color: 'bg-blue-500/20 text-blue-700' },
  personal: { label: 'Persönlich', color: 'bg-pink-500/20 text-pink-700' },
  callback: { label: 'Callback', color: 'bg-green-500/20 text-green-700' },
  insight: { label: 'Einsicht', color: 'bg-emerald-500/20 text-emerald-700' },
  milestone: { label: 'Meilenstein', color: 'bg-purple-500/20 text-purple-700' },
}

export const DEFAULT_MOMENT_STYLE = { label: 'Moment', color: 'bg-gray-500/20 text-gray-700' }

/** Was die Route über Tagesregie und Texturdurchgang meldet (2026-11-14). */
export interface ScriptRunInfo {
  editorial?: { words: number; seconds: number; issues: string[]; scenes: { name: string; seconds: number; words: number }[] }
  regie?: { picks: Record<string, string[]>; directed: boolean }
  texture?: { applied: boolean; problems: string[] }
}

export async function readScriptResponse(res: Response): Promise<{ script: string } & ScriptRunInfo> {
  const text = await res.text()
  let data: { error?: string; script?: string } & ScriptRunInfo = {}
  try { data = JSON.parse(text) } catch { /* kein JSON — unten als Auszug gemeldet */ }
  if (!res.ok || typeof data.script !== 'string') {
    const auszug = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)
    throw new Error(data.error ?? `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}: ${auszug || 'leere Antwort'}`)
  }
  return { script: data.script, editorial: data.editorial, regie: data.regie, texture: data.texture }
}

/** Eine Zeile für die Admin-Anzeige: welche Regie heute galt und ob die Textur übernommen wurde. */
export function describeRun(info: ScriptRunInfo | null): string | null {
  if (!info?.regie) return null
  const p = info.regie.picks
  const parts = [
    p.dramaturgy?.[0], p.temperature?.[0],
    p.devices?.length ? `Mittel: ${p.devices.join(', ')}` : null,
    p.imagery?.length ? `Bilder: ${p.imagery.join(', ')}` : null,
    p.segment?.[0], p.coarseness?.[0], p.ending?.[0] ? `Schluss: ${p.ending[0]}` : null,
  ].filter(Boolean)
  const textur = info.texture ? (info.texture.applied ? 'Textur übernommen' : `Textur verworfen (${info.texture.problems.slice(0, 2).join('; ')})`) : null
  return `Regie: ${parts.join(' · ')}${info.regie.directed ? '' : ' (ohne Regisseur)'}${textur ? ` — ${textur}` : ''}`
}

export function describeScriptError(error: unknown): string {
  if (!(error instanceof Error)) return 'Unbekannter Fehler'
  if (error.name === 'TypeError') return `Netzwerkfehler vor dem Server: ${error.message}`
  return error.message
}

export interface PodigeeEpisode {
  id: string
  post_id: string
  audio_url: string
  title: string | null
  script: string | null
  created_at: string
}
