/**
 * Smart Audio Crossfade Utility
 *
 * Intelligent algorithm that analyzes dialogue patterns to create
 * natural-sounding podcast conversations with dynamic overlaps.
 */

import type { AudioEnvelope } from './envelope'
import { estimateAudioDurationSec } from './wav'
import { decodeAudio, encodeMP3, SAMPLE_RATE } from './codec'
import {
  analyzeText,
  applyAdditiveOverlap,
  applyCrossfade,
  applyStereoPosition,
  calculateOverlap,
  DEFAULT_OVERLAP_AFTER_QUESTION,
  DEFAULT_OVERLAP_INTERRUPTING,
  DEFAULT_OVERLAP_SHORT_REACTION,
  DEFAULT_OVERLAP_SPEAKER_CHANGE,
  DEFAULT_STEREO_GUEST,
  DEFAULT_STEREO_HOST,
  detectLeadingSilence,
  detectTrailingSilence,
  trimLeadingSilence,
  trimSilence,
  type AnalyzedSegment,
  type OverlapSettings,
} from './dsp'
import {
  applyIntroWithCrossfade,
  applyIntroWithEnvelope,
  applyOutroWithCrossfade,
  applyOutroWithEnvelope,
  buildIntermezzoState,
  computeIntroOffsetSec,
  loadIntro,
  loadOutro,
  mixIntermezzoIntoPcm,
  type IntermezzoState,
} from './jingles'

export { analyzeText }

export interface AudioSegment {
  buffer: Buffer
  speaker: 'HOST' | 'GUEST'
  text: string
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

  /** Progress callback for large-scale concatenation (percent 0-100) */
  onProgress?: (percent: number) => Promise<void>
}

// Large podcast threshold: above this, use fast MP3 concatenation to avoid OOM
const LARGE_PODCAST_THRESHOLD = 40

function computeSegmentsDurationSec(segments: AudioSegment[], untilIdx: number): number {
  let total = 0
  for (let i = 0; i < untilIdx; i++) {
    total += estimateAudioDurationSec(segments[i].buffer)
  }
  return total
}

/**
 * Fast-path concatenation for large podcasts (40+ segments).
 * Only decodes segments needed for intro/outro mixing.
 * Middle segments are concatenated as raw MP3 buffers — no decode, no encode.
 * This keeps peak memory under ~50 MB instead of 600+ MB.
 */
async function concatenateLargeScale(
  segments: AudioSegment[],
  options: CrossfadeOptions
): Promise<Buffer> {
  const {
    includeIntro = false,
    includeOutro = false,
    introFullSec = 3,
    introBedSec = 7,
    introBedVolume = 0.20,
    introFadeoutSec = 3,
    introDialogFadeInSec = 1,
    introFadeoutCurve = 'exponential',
    introDialogCurve = 'exponential',
    outroCrossfadeSec = 10,
    outroRiseSec = 3,
    outroBedVolume = 0.20,
    outroFinalStartSec = 7,
    outroRiseCurve = 'exponential',
    outroFinalCurve = 'exponential',
    stereoHost = DEFAULT_STEREO_HOST,
    stereoGuest = DEFAULT_STEREO_GUEST,
    overlapOverlappingMs = 500,
    introUrl,
    outroUrl,
  } = options

  const stereoPositions = { HOST: stereoHost, GUEST: stereoGuest }
  const overlapSamplesFromSlider = Math.floor((overlapOverlappingMs / 1000) * SAMPLE_RATE)

  console.log(`[Crossfade] Large-scale mode: ${segments.length} segments (threshold: ${LARGE_PODCAST_THRESHOLD}, overlapping: ${overlapOverlappingMs}ms)`)

  const mp3Parts: Buffer[] = []
  let introSegments = 0
  let totalOverlapMs = 0

  // Pre-load intermezzo state if active. Mixing happens lazily as PCMs flow
  // through the encode step below — so each PCM gets the intermezzo overlay
  // applied just-in-time, without buffering large windows of audio.
  const intermezzoState = await buildIntermezzoState(segments, options)
  const intermezzoSegIdx = intermezzoState
    ? segments.findIndex((s) => s.intermezzoBefore === true)
    : -1
  let cumulativeEncodedSec = 0
  // Counts how many full segments have already been encoded into mp3Parts.
  // When this hits intermezzoSegIdx, cumulativeEncodedSec is the exact
  // PCM-time where segments[intermezzoSegIdx] (the [INTERMEZZO] anchor)
  // is about to start — which is where the music should fade in.
  let pcmsEncodedCount = 0

  const encodeWithIntermezzo = (pcm: Float32Array[]): Buffer => {
    // Lock the intermezzo onset to the exact mix position BEFORE this
    // PCM is mixed/encoded, when the next-encoded segment IS the
    // intermezzo trigger. Once locked, mixIntermezzoIntoPcm's overlap
    // check passes and music starts blending into this same PCM.
    if (
      intermezzoState &&
      intermezzoSegIdx >= 0 &&
      pcmsEncodedCount === intermezzoSegIdx &&
      !Number.isFinite(intermezzoState.startTotalSec)
    ) {
      intermezzoState.startTotalSec = cumulativeEncodedSec
      console.log(`[Crossfade] Intermezzo onset locked at ${cumulativeEncodedSec.toFixed(1)}s (after encoding ${pcmsEncodedCount} segments)`)
    }
    if (intermezzoState) {
      mixIntermezzoIntoPcm(pcm, cumulativeEncodedSec, intermezzoState)
    }
    const buf = encodeMP3(pcm[0], pcm[1])
    cumulativeEncodedSec += pcm[0].length / SAMPLE_RATE
    pcmsEncodedCount++
    return buf
  }

  // 1. Handle intro: decode first segment + intro music → mix → encode to MP3
  if (includeIntro) {
    console.log(`[Crossfade] Loading and mixing intro with first segment...`)
    const intro = await loadIntro(introUrl)
    const firstPcm = await decodeAudio(segments[0].buffer)
    const firstStereo = applyStereoPosition(firstPcm, segments[0].speaker, stereoPositions)

    let introResult: Float32Array[]
    if (options.introMusicEnvelope && options.introDialogEnvelope) {
      introResult = applyIntroWithEnvelope(intro, firstStereo,
        options.introMusicEnvelope, options.introDialogEnvelope)
    } else {
      introResult = applyIntroWithCrossfade(intro, firstStereo, {
        fullSec: introFullSec,
        bedSec: introBedSec,
        bedVolume: introBedVolume,
        fadeoutSec: introFadeoutSec,
        dialogFadeInSec: introDialogFadeInSec,
        fadeoutCurve: introFadeoutCurve as 'linear' | 'exponential',
        dialogCurve: introDialogCurve as 'linear' | 'exponential',
      })
    }

    mp3Parts.push(encodeWithIntermezzo(introResult))
    introSegments = 1
    console.log(`[Crossfade] Intro mixed with first segment ✓`)
  }

  // 2. Outro requires enough PCM data for the crossfade duration.
  //    Instead of a fixed segment count, we dynamically keep enough PCMs.
  const outroMinDurationSec = includeOutro ? outroCrossfadeSec + 3 : 0

  // 3. Process ALL segments through a single loop with overlapping.
  //    A sliding window of PCM buffers is kept for outro mixing, sized dynamically
  //    to cover outroCrossfadeSec. This ensures overlapping speech is correctly
  //    applied across the middle→outro boundary and the outro has enough audio.
  const middleStart = introSegments
  const totalSegments = segments.length - middleStart
  const totalSteps = totalSegments + (introSegments > 0 ? 1 : 0) + (includeOutro ? 1 : 0)
  const introSteps = introSegments > 0 ? 1 : 0

  if (totalSegments > 0) {
    console.log(`[Crossfade] Processing segments ${middleStart + 1}–${segments.length} (${totalSegments} segments, outro needs ${outroMinDurationSec.toFixed(0)}s)`)

    // Track previous segment PCM for overlapping mixing
    let prevStereo: Float32Array[] | null = null
    // Sliding window: completed PCMs waiting to be encoded or kept for outro
    const pendingPcms: Float32Array[][] = []
    let pendingDurationSec = 0

    for (let i = middleStart; i < segments.length; i++) {
      let pcm = await decodeAudio(segments[i].buffer)

      // Trim leading silence for overlapping segments
      if (segments[i].overlapping) {
        const leadSilence = detectLeadingSilence(pcm)
        if (leadSilence > 20) {
          pcm = trimLeadingSilence(pcm, leadSilence)
        }
      }

      const stereo = applyStereoPosition(pcm, segments[i].speaker, stereoPositions)

      if (segments[i].overlapping && prevStereo) {
        // Additive overlap: use slider value, capped by segment lengths
        const overlapSamples = Math.min(
          overlapSamplesFromSlider,
          stereo[0].length,
          Math.floor(prevStereo[0].length * 0.4)
        )

        if (overlapSamples > 0) {
          const overlapMs = (overlapSamples / SAMPLE_RATE) * 1000
          totalOverlapMs += overlapMs
          console.log(`[Crossfade] Large-scale overlapping: "${segments[i].text.substring(0, 40)}..." → ${overlapMs.toFixed(0)}ms (slider=${overlapOverlappingMs}ms, total=${totalOverlapMs.toFixed(0)}ms)`)

          // Extract tail of previous and start of current
          const prevTail: Float32Array[] = [
            prevStereo[0].slice(prevStereo[0].length - overlapSamples),
            prevStereo[1].slice(prevStereo[1].length - overlapSamples),
          ]
          const currStart: Float32Array[] = [
            stereo[0].slice(0, overlapSamples),
            stereo[1].slice(0, overlapSamples),
          ]

          // Mix additively
          const mixed = applyAdditiveOverlap(prevTail, currStart, overlapSamples)

          // Rebuild previous: trim tail, append mixed region
          const prevTrimLen = prevStereo[0].length - overlapSamples
          const prevRebuilt: Float32Array[] = [
            new Float32Array(prevTrimLen + overlapSamples),
            new Float32Array(prevTrimLen + overlapSamples),
          ]
          for (let ch = 0; ch < 2; ch++) {
            prevRebuilt[ch].set(prevStereo[ch].subarray(0, prevTrimLen), 0)
            prevRebuilt[ch].set(mixed[ch], prevTrimLen)
          }

          // Previous is complete → add to pending
          pendingPcms.push(prevRebuilt)
          pendingDurationSec += prevRebuilt[0].length / SAMPLE_RATE

          // Current segment continues after the overlap region
          if (stereo[0].length > overlapSamples) {
            prevStereo = [
              stereo[0].slice(overlapSamples),
              stereo[1].slice(overlapSamples),
            ]
          } else {
            prevStereo = null
          }
        } else {
          // Overlap too small, just complete previous normally
          pendingPcms.push(prevStereo)
          pendingDurationSec += prevStereo[0].length / SAMPLE_RATE
          prevStereo = stereo
        }
      } else {
        // Normal segment: complete previous if pending
        if (prevStereo) {
          pendingPcms.push(prevStereo)
          pendingDurationSec += prevStereo[0].length / SAMPLE_RATE
        }
        prevStereo = stereo
      }

      // Encode oldest PCMs to MP3 — keep enough duration for outro crossfade.
      // Check remaining duration AFTER hypothetical flush to avoid dropping below threshold.
      while (pendingPcms.length > 1) {
        const oldestDuration = pendingPcms[0][0].length / SAMPLE_RATE
        if (pendingDurationSec - oldestDuration >= outroMinDurationSec) {
          const toEncode = pendingPcms.shift()!
          pendingDurationSec -= oldestDuration
          mp3Parts.push(encodeWithIntermezzo(toEncode))
        } else {
          break
        }
      }

      const done = i - middleStart + 1
      if (done % 20 === 0 || i === segments.length - 1) {
        console.log(`[Crossfade] Progress: ${done}/${totalSegments} segments processed`)
      }
      if (options.onProgress) {
        const percent = Math.round(((introSteps + done) / totalSteps) * 100)
        await options.onProgress(percent)
      }
    }

    // Flush last pending segment
    if (prevStereo) {
      pendingPcms.push(prevStereo)
      pendingDurationSec += prevStereo[0].length / SAMPLE_RATE
      prevStereo = null
    }

    // Encode remaining PCMs — keep enough for outro crossfade
    if (includeOutro) {
      while (pendingPcms.length > 1) {
        const oldestDuration = pendingPcms[0][0].length / SAMPLE_RATE
        if (pendingDurationSec - oldestDuration >= outroMinDurationSec) {
          const toEncode = pendingPcms.shift()!
          pendingDurationSec -= oldestDuration
          mp3Parts.push(encodeWithIntermezzo(toEncode))
        } else {
          break
        }
      }
    } else {
      // No outro — encode everything
      while (pendingPcms.length > 0) {
        const toEncode = pendingPcms.shift()!
        mp3Parts.push(encodeWithIntermezzo(toEncode))
      }
    }

    // 4. Handle outro: use the last pendingPcms (already overlap-processed) + outro music
    if (includeOutro && pendingPcms.length > 0) {
      console.log(`[Crossfade] Loading and mixing outro with ${pendingPcms.length} segments (${pendingDurationSec.toFixed(1)}s, crossfade: ${outroCrossfadeSec}s)...`)
      const outro = await loadOutro(outroUrl)

      // Concatenate the last PCM buffers into one
      const totalLength = pendingPcms.reduce((sum, pcm) => sum + pcm[0].length, 0)
      const combinedLast: Float32Array[] = [
        new Float32Array(totalLength),
        new Float32Array(totalLength),
      ]
      let writeOffset = 0
      for (const pcm of pendingPcms) {
        combinedLast[0].set(pcm[0], writeOffset)
        combinedLast[1].set(pcm[1], writeOffset)
        writeOffset += pcm[0].length
      }

      // Apply outro crossfade — timing is now correct because the PCMs already
      // include all overlapping processing from the main loop
      let outroResult: Float32Array[]
      if (options.outroMusicEnvelope && options.outroDialogEnvelope) {
        outroResult = applyOutroWithEnvelope(combinedLast, outro,
          options.outroMusicEnvelope, options.outroDialogEnvelope)
      } else {
        outroResult = applyOutroWithCrossfade(combinedLast, outro, {
          crossfadeSec: outroCrossfadeSec,
          riseSec: outroRiseSec,
          bedVolume: outroBedVolume,
          finalStartSec: outroFinalStartSec,
          riseCurve: outroRiseCurve as 'linear' | 'exponential',
          finalCurve: outroFinalCurve as 'linear' | 'exponential',
        })
      }

      mp3Parts.push(encodeWithIntermezzo(outroResult))
      console.log(`[Crossfade] Outro mixed ✓ (total overlap: ${totalOverlapMs.toFixed(0)}ms)`)
    } else {
      // No outro or no pending PCMs — encode any remaining
      for (const pcm of pendingPcms) {
        mp3Parts.push(encodeWithIntermezzo(pcm))
      }
    }
  }

  // 5. Combine all MP3 parts
  const result = Buffer.concat(mp3Parts)
  console.log(`[Crossfade] Large-scale concatenation complete: ${(result.length / 1024).toFixed(0)} KB`)

  return result
}

/**
 * Concatenate audio segments with smart crossfade
 */
export async function concatenateWithCrossfade(
  segments: AudioSegment[],
  options: CrossfadeOptions = {}
): Promise<Buffer> {
  const {
    includeIntro = false,
    includeOutro = false,
    // Intro settings
    introFullSec = 3,
    introBedSec = 7,
    introBedVolume = 0.20,
    introFadeoutSec = 3,
    introDialogFadeInSec = 1,
    introFadeoutCurve = 'exponential',
    introDialogCurve = 'exponential',
    // Outro settings
    outroCrossfadeSec = 10,
    outroRiseSec: _outroRiseSec = 3,
    outroBedVolume = 0.20,
    outroFinalStartSec: _outroFinalStartSec = 7,
    outroRiseCurve = 'exponential',
    outroFinalCurve = 'exponential',
    // Stereo
    stereoHost = DEFAULT_STEREO_HOST,
    stereoGuest = DEFAULT_STEREO_GUEST,
    // Overlaps
    overlapReactionMs = DEFAULT_OVERLAP_SHORT_REACTION,
    overlapInterruptMs = DEFAULT_OVERLAP_INTERRUPTING,
    overlapQuestionMs = DEFAULT_OVERLAP_AFTER_QUESTION,
    overlapSpeakerChangeMs = DEFAULT_OVERLAP_SPEAKER_CHANGE,
    overlapOverlappingMs = 500,
    // Custom audio URLs
    introUrl,
    outroUrl,
  } = options

  const stereoPositions = { HOST: stereoHost, GUEST: stereoGuest }
  const overlapOpts: OverlapSettings = {
    reactionMs: overlapReactionMs,
    interruptMs: overlapInterruptMs,
    questionMs: overlapQuestionMs,
    speakerChangeMs: overlapSpeakerChangeMs,
    overlappingMs: overlapOverlappingMs,
  }

  if (segments.length === 0) {
    return Buffer.alloc(0)
  }

  if (segments.length === 1 && !includeIntro && !includeOutro) {
    return segments[0].buffer
  }

  // Fast path for large podcasts: avoid decoding all segments to PCM
  if (segments.length > LARGE_PODCAST_THRESHOLD) {
    return concatenateLargeScale(segments, options)
  }

  console.log(`[Crossfade] Processing ${segments.length} segments with smart algorithm...`)
  console.log(`[Crossfade] Options: includeIntro=${includeIntro}, includeOutro=${includeOutro}`)
  console.log(`[Crossfade] Intro: ${introFullSec}s full + ${introBedSec}s bed@${Math.round(introBedVolume*100)}% + ${introFadeoutSec}s fade | Outro: ${outroCrossfadeSec}s crossfade`)

  // Decode and analyze all segments
  const analyzed: AnalyzedSegment[] = []

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    const rawPcm = await decodeAudio(seg.buffer)
    // Apply stereo panning: HOST slightly left, GUEST slightly right
    let pcm = applyStereoPosition(rawPcm, seg.speaker, stereoPositions)

    // For (overlapping) segments, trim leading silence so the overlap
    // region contains actual speech, not TTS-generated padding
    const leadingSilenceMs = detectLeadingSilence(pcm)
    if (seg.overlapping && leadingSilenceMs > 20) {
      pcm = trimLeadingSilence(pcm, leadingSilenceMs)
      console.log(`[Crossfade] Trimmed ${leadingSilenceMs.toFixed(0)}ms leading silence from overlapping segment`)
    }

    const textAnalysis = analyzeText(seg.text)
    const silenceAtEndMs = detectTrailingSilence(pcm)

    analyzed.push({
      pcm,
      speaker: seg.speaker,
      text: seg.text,
      ...textAnalysis,
      isOverlapping: !!seg.overlapping,
      silenceAtEndMs,
    })

    const durationMs = (pcm[0].length / SAMPLE_RATE) * 1000
    console.log(`[Crossfade] Segment ${i + 1}: ${seg.speaker}${seg.overlapping ? ' (overlapping)' : ''} | ${textAnalysis.wordCount} words | ${durationMs.toFixed(0)}ms | lead-silence: ${leadingSilenceMs.toFixed(0)}ms | trail-silence: ${silenceAtEndMs.toFixed(0)}ms`)
  }

  // Build final audio with smart overlaps
  let resultChannels: Float32Array[] = [new Float32Array(0), new Float32Array(0)]
  let totalOverlapMs = 0

  for (let i = 0; i < analyzed.length; i++) {
    let segment = analyzed[i]

    // Trim trailing silence (except last segment)
    if (i < analyzed.length - 1) {
      segment = {
        ...segment,
        pcm: trimSilence(segment.pcm, segment.silenceAtEndMs)
      }
    }

    if (i === 0) {
      // First segment: apply intro if enabled, otherwise just add it
      if (includeIntro) {
        console.log(`[Crossfade] Loading intro music...`)
        const intro = await loadIntro(introUrl)
        console.log(`[Crossfade] Intro loaded: ${intro[0].length} samples (${(intro[0].length / SAMPLE_RATE).toFixed(1)}s)`)
        console.log(`[Crossfade] First segment PCM length: ${segment.pcm[0].length} samples (${(segment.pcm[0].length / SAMPLE_RATE).toFixed(1)}s)`)

        if (options.introMusicEnvelope && options.introDialogEnvelope) {
          console.log(`[Crossfade] Using envelope-based intro mixing`)
          resultChannels = applyIntroWithEnvelope(intro, segment.pcm,
            options.introMusicEnvelope, options.introDialogEnvelope)
        } else {
          resultChannels = applyIntroWithCrossfade(intro, segment.pcm, {
            fullSec: introFullSec,
            bedSec: introBedSec,
            bedVolume: introBedVolume,
            fadeoutSec: introFadeoutSec,
            dialogFadeInSec: introDialogFadeInSec,
            fadeoutCurve: introFadeoutCurve as 'linear' | 'exponential',
            dialogCurve: introDialogCurve as 'linear' | 'exponential',
          })
        }
        console.log(`[Crossfade] After intro applied, resultChannels length: ${resultChannels[0].length} samples (${(resultChannels[0].length / SAMPLE_RATE).toFixed(1)}s)`)
      } else {
        resultChannels = [segment.pcm[0], segment.pcm[1]]
      }
    } else {
      const overlapMs = calculateOverlap(analyzed[i - 1], segment, overlapOpts)
      const overlapSamples = Math.floor((overlapMs / 1000) * SAMPLE_RATE)

      if (overlapSamples > 0 && resultChannels[0].length >= overlapSamples && segment.pcm[0].length >= overlapSamples) {
        // Apply crossfade or additive overlap
        totalOverlapMs += overlapMs

        const endOfResult: Float32Array[] = [
          resultChannels[0].slice(-overlapSamples),
          resultChannels[1].slice(-overlapSamples)
        ]

        const startOfNew: Float32Array[] = [
          segment.pcm[0].slice(0, overlapSamples),
          segment.pcm[1].slice(0, overlapSamples)
        ]

        // Use additive overlap for (overlapping) segments — both voices fully audible
        // Use standard crossfade for all other overlap types
        const crossfaded = segment.isOverlapping
          ? applyAdditiveOverlap(endOfResult, startOfNew, overlapSamples)
          : applyCrossfade(endOfResult, startOfNew, overlapSamples)

        // Build new result
        const newLength = resultChannels[0].length - overlapSamples + segment.pcm[0].length
        const newResult: Float32Array[] = [
          new Float32Array(newLength),
          new Float32Array(newLength)
        ]

        for (let ch = 0; ch < 2; ch++) {
          // Copy existing audio (minus overlap)
          newResult[ch].set(resultChannels[ch].slice(0, -overlapSamples), 0)
          // Add crossfaded portion
          newResult[ch].set(crossfaded[ch], resultChannels[ch].length - overlapSamples)
          // Add rest of new segment
          newResult[ch].set(
            segment.pcm[ch].slice(overlapSamples),
            resultChannels[ch].length - overlapSamples + overlapSamples
          )
        }

        resultChannels = newResult
      } else {
        // No overlap - simple concatenation
        const newLength = resultChannels[0].length + segment.pcm[0].length
        const newResult: Float32Array[] = [
          new Float32Array(newLength),
          new Float32Array(newLength)
        ]

        for (let ch = 0; ch < 2; ch++) {
          newResult[ch].set(resultChannels[ch], 0)
          newResult[ch].set(segment.pcm[ch], resultChannels[ch].length)
        }

        resultChannels = newResult
      }
    }
  }

  let finalDurationS = resultChannels[0].length / SAMPLE_RATE
  console.log(`[Crossfade] Dialogue audio: ${finalDurationS.toFixed(1)}s | Total overlap: ${(totalOverlapMs / 1000).toFixed(1)}s saved`)

  // Apply intermezzo bg music (between articles) before the outro is laid on top.
  // The intermezzo region is wholly contained within the dialog audio — outro
  // sits at the tail and is unaffected.
  //
  // Normal mode does the whole mix in one resultChannels buffer, so we
  // can't do the just-in-time lock that concatenateLargeScale uses. Fall
  // back to the raw-buffer-sum estimate corrected by the totalOverlapMs
  // we tracked during the main loop. The correction is exact for the
  // overlapping-flag segments (the dominant contributor); shorter
  // speaker-change crossfades still leak a small drift but at <40
  // segments it stays under a few seconds.
  const intermezzoState = await buildIntermezzoState(segments, options)
  if (intermezzoState) {
    const startIdx = segments.findIndex((s) => s.intermezzoBefore === true)
    const introOffset = computeIntroOffsetSec(options)
    const rawSegmentsBefore = computeSegmentsDurationSec(segments, startIdx)
    intermezzoState.startTotalSec = introOffset + rawSegmentsBefore - totalOverlapMs / 1000
    mixIntermezzoIntoPcm(resultChannels, 0, intermezzoState)
    console.log(`[Crossfade] Intermezzo mixed into dialog at ${intermezzoState.startTotalSec.toFixed(1)}s (raw ${(introOffset + rawSegmentsBefore).toFixed(1)}s − ${(totalOverlapMs / 1000).toFixed(1)}s overlap) for ${intermezzoState.durationSec.toFixed(1)}s`)
  }

  // Apply outro if enabled
  if (includeOutro) {
    console.log(`[Crossfade] Loading outro music...`)
    const outro = await loadOutro(outroUrl)
    console.log(`[Crossfade] Outro loaded: ${outro[0].length} samples (${(outro[0].length / SAMPLE_RATE).toFixed(1)}s)`)
    console.log(`[Crossfade] Applying outro crossfade...`)

    if (options.outroMusicEnvelope && options.outroDialogEnvelope) {
      console.log(`[Crossfade] Using envelope-based outro mixing`)
      resultChannels = applyOutroWithEnvelope(resultChannels, outro,
        options.outroMusicEnvelope, options.outroDialogEnvelope)
    } else {
      resultChannels = applyOutroWithCrossfade(resultChannels, outro, {
        crossfadeSec: outroCrossfadeSec,
        riseSec: _outroRiseSec,
        bedVolume: outroBedVolume,
        finalStartSec: _outroFinalStartSec,
        riseCurve: outroRiseCurve as 'linear' | 'exponential',
        finalCurve: outroFinalCurve as 'linear' | 'exponential',
      })
    }
    finalDurationS = resultChannels[0].length / SAMPLE_RATE
    console.log(`[Crossfade] After outro: ${finalDurationS.toFixed(1)}s`)
  }

  console.log(`[Crossfade] Final audio with intro/outro: ${finalDurationS.toFixed(1)}s`)

  // Encode to MP3 (includes validation)
  console.log(`[Crossfade] Starting MP3 encoding of ${resultChannels[0].length} samples...`)
  const mp3Buffer = encodeMP3(resultChannels[0], resultChannels[1])
  console.log(`[Crossfade] ✓ MP3 encoding successful: ${(mp3Buffer.length / 1024).toFixed(0)} KB`)

  return mp3Buffer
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
