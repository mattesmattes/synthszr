import type { AudioEnvelope } from './envelope'
import { sampleEnvelope } from './envelope'
import { decodeAudio, SAMPLE_RATE } from './codec'
import type { AudioSegment, CrossfadeOptions } from './crossfade'
import { safeFetch } from '@/lib/security/ssrf'
import { readResponseBuffer } from '@/lib/security/bounded-body'

const MAX_JINGLE_BYTES = 25 * 1024 * 1024
const JINGLE_FETCH_TIMEOUT_MS = 15_000

export const PRODUCTION_URL = 'https://www.synthszr.com'

export const getBaseUrl = () => {
  if (process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production') {
    return PRODUCTION_URL
  }
  return 'http://localhost:3000'
}

/**
 * Fetches an audio jingle via `safeFetch` (blocking private/loopback IPs and
 * unsafe redirects) and bounds response size to 25 MB (#22). Allows the built-in
 * `http://localhost:3000/audio/...` default ONLY in local development when no
 * custom URL was supplied.
 */
async function fetchJingleAudioBuffer(targetUrl: string, allowDevLocalhost: boolean): Promise<Buffer> {
  if (
    allowDevLocalhost &&
    process.env.NODE_ENV !== 'production' &&
    process.env.VERCEL_ENV !== 'production' &&
    targetUrl.startsWith('http://localhost:3000/audio/')
  ) {
    const res = await fetch(targetUrl, { signal: AbortSignal.timeout(JINGLE_FETCH_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`Failed to fetch jingle: ${res.status}`)
    return readResponseBuffer(res, MAX_JINGLE_BYTES)
  }

  const res = await safeFetch(targetUrl, { timeoutMs: JINGLE_FETCH_TIMEOUT_MS })
  if (!res.ok) {
    throw new Error(`Failed to fetch jingle: ${res.status}`)
  }
  return readResponseBuffer(res, MAX_JINGLE_BYTES)
}

export interface IntroOptions {
  fullSec: number
  bedSec: number
  bedVolume: number
  fadeoutSec: number
  dialogFadeInSec: number
  fadeoutCurve: 'linear' | 'exponential'
  dialogCurve: 'linear' | 'exponential'
}

export interface OutroOptions {
  crossfadeSec: number
  riseSec: number
  bedVolume: number
  finalStartSec: number
  riseCurve: 'linear' | 'exponential'
  finalCurve: 'linear' | 'exponential'
}

export interface IntermezzoState {
  pcm: Float32Array[]
  envelope: AudioEnvelope
  startTotalSec: number
  durationSec: number
}

export async function loadIntro(url?: string): Promise<Float32Array[]> {
  const introUrl = url || `${getBaseUrl()}/audio/podcast-intro.mp3`

  try {
    console.log(`[Crossfade] Fetching intro from ${introUrl}`)
    const audioBuf = await fetchJingleAudioBuffer(introUrl, !url)
    console.log(`[Crossfade] Intro fetched: ${audioBuf.byteLength} bytes`)
    const pcm = await decodeAudio(audioBuf)
    const maxVal = Math.max(...pcm[0].slice(0, 10000).map(Math.abs))
    console.log(`[Crossfade] Loaded intro: ${(pcm[0].length / SAMPLE_RATE).toFixed(1)}s, max amplitude: ${maxVal.toFixed(4)}`)
    return pcm
  } catch (err) {
    console.error(`[Crossfade] Failed to load intro from ${introUrl}:`, err)
    throw err
  }
}

export function applyIntroWithCrossfade(
  intro: Float32Array[],
  firstSegment: Float32Array[],
  opts: IntroOptions,
): Float32Array[] {
  const introLength = intro[0].length
  const segmentLength = firstSegment[0].length

  const phase1Sec = opts.fullSec
  const phase2Sec = opts.bedSec
  const phase3Sec = opts.fadeoutSec
  const dialogFadeInSec = opts.dialogFadeInSec
  const bedVol = opts.bedVolume

  const phase1Samples = Math.floor(phase1Sec * SAMPLE_RATE)
  const phase2Samples = Math.floor(phase2Sec * SAMPLE_RATE)
  const phase3Samples = Math.floor(phase3Sec * SAMPLE_RATE)
  const dialogFadeInSamples = Math.floor(dialogFadeInSec * SAMPLE_RATE)
  const introTotalSamples = phase1Samples + phase2Samples + phase3Samples

  const introUsable = Math.min(introLength, introTotalSamples)
  const phase1End = Math.min(phase1Samples, introUsable)
  const totalLength = phase1End + Math.max(phase2Samples + phase3Samples, segmentLength)

  const result: Float32Array[] = [
    new Float32Array(totalLength),
    new Float32Array(totalLength),
  ]

  for (let ch = 0; ch < 2; ch++) {
    result[ch].set(intro[ch].slice(0, phase1End), 0)
  }

  for (let i = 0; i < phase2Samples; i++) {
    const introIdx = phase1End + i
    const introVal = introIdx < introLength ? bedVol : 0

    let dialogGain: number
    if (i < dialogFadeInSamples) {
      dialogGain = opts.dialogCurve === 'linear'
        ? (i / dialogFadeInSamples)
        : Math.pow(i / dialogFadeInSamples, 0.7)
    } else {
      dialogGain = 1.0
    }

    for (let ch = 0; ch < 2; ch++) {
      const iVal = introIdx < introLength ? intro[ch][introIdx] * introVal : 0
      const dVal = i < segmentLength ? firstSegment[ch][i] * dialogGain : 0
      const combined = Math.abs(iVal) + Math.abs(dVal)
      const scale = combined > 1.0 ? 1.0 / combined : 1.0
      result[ch][phase1End + i] = (iVal + dVal) * scale
    }
  }

  for (let i = 0; i < phase3Samples; i++) {
    const ft = i / phase3Samples
    const introIdx = phase1End + phase2Samples + i
    const introGain = opts.fadeoutCurve === 'linear'
      ? bedVol * (1 - ft)
      : bedVol * (1 - Math.pow(ft, 1.5))

    const segIdx = phase2Samples + i

    for (let ch = 0; ch < 2; ch++) {
      const iVal = introIdx < introLength ? intro[ch][introIdx] * introGain : 0
      const dVal = segIdx < segmentLength ? firstSegment[ch][segIdx] : 0
      const combined = Math.abs(iVal) + Math.abs(dVal)
      const scale = combined > 1.0 ? 1.0 / combined : 1.0
      result[ch][phase1End + phase2Samples + i] = (iVal + dVal) * scale
    }
  }

  const dialogConsumed = phase2Samples + phase3Samples
  if (segmentLength > dialogConsumed) {
    for (let ch = 0; ch < 2; ch++) {
      result[ch].set(
        firstSegment[ch].slice(dialogConsumed),
        phase1End + dialogConsumed,
      )
    }
  }

  const maxVal = Math.max(...result[0].slice(0, 50000).map(Math.abs))
  console.log(`[Crossfade] Applied intro: ${phase1Sec}s full + ${phase2Sec}s bed@${Math.round(bedVol * 100)}% + ${phase3Sec}s fadeout. Result: ${(totalLength / SAMPLE_RATE).toFixed(1)}s, max amplitude: ${maxVal.toFixed(4)}`)

  return result
}

export function applyIntroWithEnvelope(
  intro: Float32Array[],
  firstSegment: Float32Array[],
  musicEnv: AudioEnvelope,
  dialogEnv: AudioEnvelope,
): Float32Array[] {
  const introLength = intro[0].length
  const segmentLength = firstSegment[0].length

  const musicEnd = musicEnv.points[musicEnv.points.length - 1].sec
  const dialogEnd = dialogEnv.points[dialogEnv.points.length - 1].sec
  const introTotalSec = Math.max(musicEnd, dialogEnd)
  const introTotalSamples = Math.ceil(introTotalSec * SAMPLE_RATE)

  const totalLength = Math.max(introTotalSamples, introTotalSamples + segmentLength)

  const result: Float32Array[] = [
    new Float32Array(totalLength),
    new Float32Array(totalLength),
  ]

  let dialogStartSample = 0
  for (let i = 0; i < introTotalSamples; i++) {
    const t = i / SAMPLE_RATE
    if (sampleEnvelope(dialogEnv, t) > 0.001) {
      dialogStartSample = i
      break
    }
  }

  for (let i = 0; i < introTotalSamples; i++) {
    const timeSec = i / SAMPLE_RATE
    const musicGain = sampleEnvelope(musicEnv, timeSec)
    const dialogGain = sampleEnvelope(dialogEnv, timeSec)
    const dialogIdx = i - dialogStartSample

    for (let ch = 0; ch < 2; ch++) {
      const mVal = i < introLength ? intro[ch][i] * musicGain : 0
      const dVal = dialogIdx >= 0 && dialogIdx < segmentLength ? firstSegment[ch][dialogIdx] * dialogGain : 0
      const combined = Math.abs(mVal) + Math.abs(dVal)
      const scale = combined > 1.0 ? 1.0 / combined : 1.0
      result[ch][i] = (mVal + dVal) * scale
    }
  }

  const dialogConsumed = introTotalSamples - dialogStartSample
  if (segmentLength > dialogConsumed) {
    for (let ch = 0; ch < 2; ch++) {
      const remaining = firstSegment[ch].slice(dialogConsumed)
      result[ch].set(remaining, introTotalSamples)
    }
  }

  const actualLength = introTotalSamples + Math.max(0, segmentLength - dialogConsumed)
  const trimmed: Float32Array[] = [
    result[0].slice(0, actualLength),
    result[1].slice(0, actualLength),
  ]

  console.log(`[Crossfade] Applied intro with envelope: ${introTotalSec.toFixed(1)}s intro, dialog starts at ${(dialogStartSample / SAMPLE_RATE).toFixed(1)}s. Result: ${(actualLength / SAMPLE_RATE).toFixed(1)}s`)

  return trimmed
}

export function applyOutroWithEnvelope(
  podcast: Float32Array[],
  outro: Float32Array[],
  musicEnv: AudioEnvelope,
  dialogEnv: AudioEnvelope,
): Float32Array[] {
  const podcastLength = podcast[0].length
  const outroLength = outro[0].length

  const musicEnd = musicEnv.points[musicEnv.points.length - 1].sec
  const dialogEnd = dialogEnv.points[dialogEnv.points.length - 1].sec
  const crossfadeSec = Math.max(musicEnd, dialogEnd)
  const crossfadeSamples = Math.ceil(crossfadeSec * SAMPLE_RATE)

  const crossfadeStart = Math.max(0, podcastLength - crossfadeSamples)
  const totalLength = crossfadeStart + crossfadeSamples + Math.max(0, outroLength - crossfadeSamples)

  const result: Float32Array[] = [
    new Float32Array(totalLength),
    new Float32Array(totalLength),
  ]

  for (let ch = 0; ch < 2; ch++) {
    result[ch].set(podcast[ch].slice(0, crossfadeStart), 0)
  }

  for (let i = 0; i < crossfadeSamples; i++) {
    const timeSec = i / SAMPLE_RATE
    const outroGain = sampleEnvelope(musicEnv, timeSec)
    const dialogGain = sampleEnvelope(dialogEnv, timeSec)

    const combined = outroGain + dialogGain
    const scale = combined > 1.0 ? 1.0 / combined : 1.0

    for (let ch = 0; ch < 2; ch++) {
      const podcastVal = crossfadeStart + i < podcastLength ? podcast[ch][crossfadeStart + i] * dialogGain : 0
      const outroVal = i < outroLength ? outro[ch][i] * outroGain : 0
      result[ch][crossfadeStart + i] = (podcastVal + outroVal) * scale
    }
  }

  if (outroLength > crossfadeSamples) {
    for (let ch = 0; ch < 2; ch++) {
      result[ch].set(
        outro[ch].slice(crossfadeSamples),
        crossfadeStart + crossfadeSamples,
      )
    }
  }

  console.log(`[Crossfade] Applied outro with envelope: ${crossfadeSec.toFixed(1)}s crossfade. Result: ${(totalLength / SAMPLE_RATE).toFixed(1)}s`)

  return result
}

export async function loadOutro(url?: string): Promise<Float32Array[]> {
  const outroUrl = url || `${getBaseUrl()}/audio/podcast-outro.mp3`

  try {
    console.log(`[Crossfade] Fetching outro from ${outroUrl}`)
    const audioBuf = await fetchJingleAudioBuffer(outroUrl, !url)
    console.log(`[Crossfade] Outro fetched: ${audioBuf.byteLength} bytes`)
    const pcm = await decodeAudio(audioBuf)
    const maxVal = Math.max(...pcm[0].slice(0, 10000).map(Math.abs))
    console.log(`[Crossfade] Loaded outro: ${(pcm[0].length / SAMPLE_RATE).toFixed(1)}s, max amplitude: ${maxVal.toFixed(4)}`)
    return pcm
  } catch (err) {
    console.error(`[Crossfade] Failed to load outro from ${outroUrl}:`, err)
    throw err
  }
}

export function applyOutroWithCrossfade(
  podcast: Float32Array[],
  outro: Float32Array[],
  opts: OutroOptions,
): Float32Array[] {
  const crossfadeSamples = Math.floor(opts.crossfadeSec * SAMPLE_RATE)
  const podcastLength = podcast[0].length
  const outroLength = outro[0].length

  const outroRiseSamples = Math.floor(opts.riseSec * SAMPLE_RATE)
  const outroFinalStartSamples = Math.floor(opts.finalStartSec * SAMPLE_RATE)
  const outroFinalSamples = crossfadeSamples - outroFinalStartSamples
  const bedVol = opts.bedVolume

  const crossfadeStart = Math.max(0, podcastLength - crossfadeSamples)
  const totalLength = crossfadeStart + crossfadeSamples + Math.max(0, outroLength - crossfadeSamples)

  const result: Float32Array[] = [
    new Float32Array(totalLength),
    new Float32Array(totalLength),
  ]

  for (let ch = 0; ch < 2; ch++) {
    result[ch].set(podcast[ch].slice(0, crossfadeStart), 0)
  }

  for (let i = 0; i < crossfadeSamples; i++) {
    let outroFade: number
    if (i < outroRiseSamples) {
      const rt = i / outroRiseSamples
      outroFade = opts.riseCurve === 'linear'
        ? bedVol * rt
        : bedVol * Math.pow(rt, 1.5)
    } else if (i < outroFinalStartSamples) {
      outroFade = bedVol
    } else {
      const ft = (i - outroFinalStartSamples) / outroFinalSamples
      outroFade = opts.finalCurve === 'linear'
        ? bedVol + (1 - bedVol) * ft
        : bedVol + (1 - bedVol) * Math.pow(ft, 2.0)
    }

    const podcastFade = 1.0
    const combined = podcastFade + outroFade
    const scale = combined > 1.0 ? 1.0 / combined : 1.0

    for (let ch = 0; ch < 2; ch++) {
      const podcastVal = crossfadeStart + i < podcastLength ? podcast[ch][crossfadeStart + i] : 0
      const outroVal = i < outroLength ? outro[ch][i] : 0
      result[ch][crossfadeStart + i] = (podcastVal * podcastFade + outroVal * outroFade) * scale
    }
  }

  if (outroLength > crossfadeSamples) {
    for (let ch = 0; ch < 2; ch++) {
      result[ch].set(
        outro[ch].slice(crossfadeSamples),
        crossfadeStart + crossfadeSamples,
      )
    }
  }

  const maxValStart = Math.max(...result[0].slice(0, 50000).map(Math.abs))
  const maxValEnd = Math.max(...result[0].slice(-50000).map(Math.abs))
  console.log(`[Crossfade] Applied outro with ${opts.crossfadeSec}s transition (rise ${opts.riseSec}s, bed@${Math.round(bedVol * 100)}%, final@${opts.finalStartSec}s). Result: ${(totalLength / SAMPLE_RATE).toFixed(1)}s, start amp: ${maxValStart.toFixed(4)}, end amp: ${maxValEnd.toFixed(4)}`)

  return result
}

export async function loadIntermezzo(url: string): Promise<Float32Array[]> {
  console.log(`[Crossfade] Fetching intermezzo from ${url}`)
  const audioBuf = await fetchJingleAudioBuffer(url, false)
  const pcm = await decodeAudio(audioBuf)
  console.log(`[Crossfade] Loaded intermezzo: ${(pcm[0].length / SAMPLE_RATE).toFixed(1)}s`)
  return pcm
}

export function computeIntroOffsetSec(options: CrossfadeOptions): number {
  if (!options.includeIntro) return 0

  if (options.introMusicEnvelope && options.introDialogEnvelope) {
    const env = options.introDialogEnvelope
    for (const p of env.points) {
      if (p.vol > 0.001) return p.sec
    }
    return env.points[env.points.length - 1].sec
  }

  return options.introFullSec ?? 3
}

export async function buildIntermezzoState(
  segments: AudioSegment[],
  options: CrossfadeOptions,
): Promise<IntermezzoState | null> {
  if (!options.includeIntermezzo || !options.intermezzoUrl) return null

  const startIdx = segments.findIndex((s) => s.intermezzoBefore === true)
  if (startIdx < 0) {
    console.log('[Crossfade] Intermezzo skipped: no [INTERMEZZO] marker in script')
    return null
  }
  console.log(`[Crossfade] Intermezzo placed at script marker (segment idx ${startIdx})`)

  const envelope = options.intermezzoMusicEnvelope ?? buildLegacyIntermezzoMusicEnvelope(options)
  const durationSec = envelope.points[envelope.points.length - 1].sec

  const startTotalSec = Infinity
  console.log(`[Crossfade] Intermezzo onset will be set at mix time, duration ${durationSec.toFixed(1)}s`)

  const pcm = await loadIntermezzo(options.intermezzoUrl)

  return { pcm, envelope, startTotalSec, durationSec }
}

export function buildLegacyIntermezzoMusicEnvelope(options: CrossfadeOptions): AudioEnvelope {
  const fadeIn = options.intermezzoFadeInSec ?? 2
  const bed = options.intermezzoBedSec ?? 6
  const bedV = options.intermezzoBedVolume ?? 0.18
  const fadeOut = options.intermezzoFadeOutSec ?? 2
  const fadeInCurve = options.intermezzoFadeInCurve ?? 'exponential'
  const fadeOutCurve = options.intermezzoFadeOutCurve ?? 'exponential'
  const total = fadeIn + bed + fadeOut

  return {
    points: [
      { sec: 0, vol: 0 },
      { sec: fadeIn, vol: bedV },
      { sec: fadeIn + bed, vol: bedV },
      { sec: total, vol: 0 },
    ],
    segments: [
      fadeInCurve === 'exponential'
        ? { curve: 'bezier', cp1: { sec: fadeIn * 0.3, vol: bedV * 0.2 }, cp2: { sec: fadeIn * 0.7, vol: bedV * 0.8 } }
        : { curve: 'linear' },
      { curve: 'linear' },
      fadeOutCurve === 'exponential'
        ? { curve: 'bezier', cp1: { sec: fadeIn + bed + fadeOut * 0.3, vol: bedV * 0.7 }, cp2: { sec: fadeIn + bed + fadeOut * 0.7, vol: 0.02 } }
        : { curve: 'linear' },
    ],
  }
}

export function mixIntermezzoIntoPcm(
  pcm: Float32Array[],
  pcmStartTimeSec: number,
  state: IntermezzoState,
): void {
  const pcmLen = pcm[0].length
  const pcmEndSec = pcmStartTimeSec + pcmLen / SAMPLE_RATE

  const intermezzoEndSec = state.startTotalSec + state.durationSec
  if (pcmEndSec <= state.startTotalSec || pcmStartTimeSec >= intermezzoEndSec) return

  const pcmOffsetForStart = (state.startTotalSec - pcmStartTimeSec) * SAMPLE_RATE
  const startSample = Math.max(0, Math.ceil(pcmOffsetForStart))
  const endSample = Math.min(pcmLen, Math.ceil((intermezzoEndSec - pcmStartTimeSec) * SAMPLE_RATE))

  const intermezzoLen = state.pcm[0].length

  for (let i = startSample; i < endSample; i++) {
    const globalT = pcmStartTimeSec + i / SAMPLE_RATE
    const envT = globalT - state.startTotalSec
    const gain = sampleEnvelope(state.envelope, envT)
    if (gain < 0.001) continue

    const intermezzoIdx = Math.floor(envT * SAMPLE_RATE)
    if (intermezzoIdx < 0 || intermezzoIdx >= intermezzoLen) continue

    for (let ch = 0; ch < 2; ch++) {
      const mVal = state.pcm[ch][intermezzoIdx] * gain
      const dVal = pcm[ch][i]
      const sum = mVal + dVal
      const combined = Math.abs(mVal) + Math.abs(dVal)
      pcm[ch][i] = combined > 1.0 ? sum / combined : sum
    }
  }
}
