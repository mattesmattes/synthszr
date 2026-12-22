/**
 * Smart Audio Crossfade Utility
 *
 * Intelligent algorithm that analyzes dialogue patterns to create
 * natural-sounding podcast conversations with dynamic overlaps.
 */

import type { AudioEnvelope } from './envelope'
import { analyzeText } from './dsp'
import { mixPodcast } from './podcast-mix'

export { analyzeText }

export interface AudioSegment {
  buffer: Buffer
  speaker: 'HOST' | 'GUEST'
  text: string
  pauseBeforeMs?: number
  overlapping?: boolean // True for (overlapping) lines — additive mix instead of crossfade
  articleIndex?: number // 1-based news article — used for intermezzo placement (fallback)
  intermezzoBefore?: boolean // Marks the segment where the [INTERMEZZO] marker fires (overrides articleIndex placement)
}

export interface CrossfadeOptions {
  /** Add intro music at the beginning */
  includeIntro?: boolean
  /** Crossfade duration for intro in seconds (default: 4, kept for backward compat) */
  introCrossfadeSec?: number
  /** Add outro music at the end */
  includeOutro?: boolean
  /** Crossfade duration for outro in seconds (default: 10) */
  outroCrossfadeSec?: number

  // Fine-grained intro settings
  /** Phase 1: Intro at full volume, no dialog (seconds, default 3) */
  introFullSec?: number
  /** Phase 2: Intro as bed music duration (seconds, default 7) */
  introBedSec?: number
  /** Bed volume during intro (0–1, default 0.20) */
  introBedVolume?: number
  /** Phase 3: Intro fade from bed to silence (seconds, default 3) */
  introFadeoutSec?: number
  /** Dialog fade-in at start of phase 2 (seconds, default 1) */
  introDialogFadeInSec?: number

  // Fine-grained outro settings
  /** Outro ease-in to bed volume (seconds, default 3) */
  outroRiseSec?: number
  /** Bed volume during outro hold (0–1, default 0.20) */
  outroBedVolume?: number
  /** When crossfade from bed to 100% starts (seconds from crossfade start, default 7) */
  outroFinalStartSec?: number

  // Curve type controls
  /** Intro fadeout curve shape (default: exponential) */
  introFadeoutCurve?: 'linear' | 'exponential'
  /** Dialog fade-in curve shape (default: exponential) */
  introDialogCurve?: 'linear' | 'exponential'
  /** Outro rise curve shape (default: exponential) */
  outroRiseCurve?: 'linear' | 'exponential'
  /** Outro final curve shape (default: exponential) */
  outroFinalCurve?: 'linear' | 'exponential'

  /** Custom intro audio URL (Vercel Blob). Falls back to static file. */
  introUrl?: string
  /** Custom outro audio URL (Vercel Blob). Falls back to static file. */
  outroUrl?: string

  // Envelope-based mixing (takes precedence over parametric when present)
  introMusicEnvelope?: AudioEnvelope
  introDialogEnvelope?: AudioEnvelope
  outroMusicEnvelope?: AudioEnvelope
  outroDialogEnvelope?: AudioEnvelope

  // Intermezzo: background music mixed parallel to dialog at an article boundary
  /** Enable intermezzo bg music between two news articles */
  includeIntermezzo?: boolean
  /** Article number (1-based) at whose start the intermezzo fades in */
  intermezzoAfterArticle?: number
  /** Audio URL for intermezzo music */
  intermezzoUrl?: string
  /** Music gain envelope (relative time from intermezzo start) */
  intermezzoMusicEnvelope?: AudioEnvelope
  /** Dialog gain envelope during the intermezzo region (defaults to constant 1.0) */
  intermezzoDialogEnvelope?: AudioEnvelope
  /** Legacy parametric fallback (sec, 0-1) when no envelope is provided */
  intermezzoFadeInSec?: number
  intermezzoBedSec?: number
  intermezzoBedVolume?: number
  intermezzoFadeOutSec?: number
  intermezzoFadeInCurve?: 'linear' | 'exponential'
  intermezzoFadeOutCurve?: 'linear' | 'exponential'

  // Stereo positioning (0 = full left, 1 = full right)
  /** HOST stereo position (default 0.35 = 65% left) */
  stereoHost?: number
  /** GUEST stereo position (default 0.65 = 65% right) */
  stereoGuest?: number

  // Dialog overlap settings (milliseconds)
  /** Short reactions like "Ja!", "Genau!" (default 250) */
  overlapReactionMs?: number
  /** [interrupting] tag (default 180) */
  overlapInterruptMs?: number
  /** Quick answer after question (default 80) */
  overlapQuestionMs?: number
  /** Normal speaker change (default 50) */
  overlapSpeakerChangeMs?: number
  /** Explicit (overlapping) annotation — true simultaneous speech (default 500) */
  overlapOverlappingMs?: number

  /** Sample timeline of the rendered speech, including music offsets. */
  onTiming?: (index: number, startSec: number, durationSec: number) => void
  musicLoader?: (kind: 'intro' | 'outro' | 'intermezzo') => Promise<Float32Array[]>
  /** Progress callback for large-scale concatenation (percent 0-100) */
  onProgress?: (percent: number) => Promise<void>
}

/** One sample clock and one MP3 encoder for all episode lengths. */
export async function concatenateWithCrossfade(segments: AudioSegment[], options: CrossfadeOptions = {}): Promise<Buffer> {
  return mixPodcast(segments, options)
}

/**
 * Convert MixingSettings (from DB, percentages) to CrossfadeOptions (0-1 values)
 */
export function mixingSettingsToCrossfadeOptions(
  mixing: {
    intro_enabled?: boolean
    intro_full_sec?: number
    intro_bed_sec?: number
    intro_bed_volume?: number
    intro_fadeout_sec?: number
    intro_dialog_fadein_sec?: number
    outro_enabled?: boolean
    outro_crossfade_sec?: number
    outro_rise_sec?: number
    outro_bed_volume?: number
    outro_final_start_sec?: number
    outro_rise_curve?: string
    outro_final_curve?: string
    intro_fadeout_curve?: string
    intro_dialog_curve?: string
    stereo_host?: number
    stereo_guest?: number
    overlap_reaction_ms?: number
    overlap_interrupt_ms?: number
    overlap_question_ms?: number
    overlap_speaker_ms?: number
    overlap_overlapping_ms?: number
    intro_url?: string
    outro_url?: string
    intro_music_envelope?: AudioEnvelope
    intro_dialog_envelope?: AudioEnvelope
    outro_music_envelope?: AudioEnvelope
    outro_dialog_envelope?: AudioEnvelope
    intermezzo_enabled?: boolean
    intermezzo_after_article?: number
    intermezzo_fadein_sec?: number
    intermezzo_bed_sec?: number
    intermezzo_bed_volume?: number
    intermezzo_fadeout_sec?: number
    intermezzo_fadein_curve?: string
    intermezzo_fadeout_curve?: string
    intermezzo_url?: string
    intermezzo_music_envelope?: AudioEnvelope
    intermezzo_dialog_envelope?: AudioEnvelope
  } | null | undefined
): CrossfadeOptions {
  if (!mixing) {
    return {
      includeIntro: true,
      includeOutro: true,
    }
  }

  return {
    includeIntro: mixing.intro_enabled ?? true,
    introFullSec: mixing.intro_full_sec ?? 3,
    introBedSec: mixing.intro_bed_sec ?? 7,
    introBedVolume: (mixing.intro_bed_volume ?? 20) / 100,
    introFadeoutSec: mixing.intro_fadeout_sec ?? 3,
    introDialogFadeInSec: mixing.intro_dialog_fadein_sec ?? 1,
    includeOutro: mixing.outro_enabled ?? true,
    outroCrossfadeSec: mixing.outro_crossfade_sec ?? 10,
    outroRiseSec: mixing.outro_rise_sec ?? 3,
    outroBedVolume: (mixing.outro_bed_volume ?? 20) / 100,
    outroFinalStartSec: mixing.outro_final_start_sec ?? 7,
    introFadeoutCurve: (mixing.intro_fadeout_curve as 'linear' | 'exponential') || 'exponential',
    introDialogCurve: (mixing.intro_dialog_curve as 'linear' | 'exponential') || 'exponential',
    outroRiseCurve: (mixing.outro_rise_curve as 'linear' | 'exponential') || 'exponential',
    outroFinalCurve: (mixing.outro_final_curve as 'linear' | 'exponential') || 'exponential',
    stereoHost: (mixing.stereo_host ?? 35) / 100,
    stereoGuest: (mixing.stereo_guest ?? 65) / 100,
    overlapReactionMs: mixing.overlap_reaction_ms ?? 250,
    overlapInterruptMs: mixing.overlap_interrupt_ms ?? 180,
    overlapQuestionMs: mixing.overlap_question_ms ?? 80,
    overlapSpeakerChangeMs: mixing.overlap_speaker_ms ?? 50,
    overlapOverlappingMs: mixing.overlap_overlapping_ms ?? 500,
    introUrl: mixing.intro_url,
    outroUrl: mixing.outro_url,
    introMusicEnvelope: mixing.intro_music_envelope,
    introDialogEnvelope: mixing.intro_dialog_envelope,
    outroMusicEnvelope: mixing.outro_music_envelope,
    outroDialogEnvelope: mixing.outro_dialog_envelope,
    includeIntermezzo: mixing.intermezzo_enabled ?? false,
    intermezzoAfterArticle: mixing.intermezzo_after_article ?? 3,
    intermezzoFadeInSec: mixing.intermezzo_fadein_sec ?? 2,
    intermezzoBedSec: mixing.intermezzo_bed_sec ?? 6,
    intermezzoBedVolume: (mixing.intermezzo_bed_volume ?? 18) / 100,
    intermezzoFadeOutSec: mixing.intermezzo_fadeout_sec ?? 2,
    intermezzoFadeInCurve: (mixing.intermezzo_fadein_curve as 'linear' | 'exponential') || 'exponential',
    intermezzoFadeOutCurve: (mixing.intermezzo_fadeout_curve as 'linear' | 'exponential') || 'exponential',
    intermezzoUrl: mixing.intermezzo_url,
    intermezzoMusicEnvelope: mixing.intermezzo_music_envelope,
    intermezzoDialogEnvelope: mixing.intermezzo_dialog_envelope,
  }
}
