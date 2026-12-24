import { masterDurationSeconds } from './wav'
import { BITRATE, CHANNELS, decodeMonoAudio, SAMPLE_RATE as rate } from './codec'
import type { AudioSegment, CrossfadeOptions } from './crossfade'
import { analyzeText } from './dsp'
import { type AudioEnvelope, sampleEnvelope, legacyIntroToEnvelopes, legacyOutroToEnvelopes } from './envelope'
import { buildLegacyIntermezzoMusicEnvelope, loadIntro, loadIntermezzo, loadOutro } from './jingles'
import { speechBounds } from './speech'

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const samples = (seconds: number) => Math.round(seconds * rate)
const length = (e: AudioEnvelope) => e.points[e.points.length - 1].sec
const toInt16 = (src: Float32Array, start: number, end: number): Int16Array => {
  const from = Math.max(0, start)
  const to = Math.min(src.length, end)
  const out = new Int16Array(Math.max(0, to - from))
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(-32768, Math.min(32767, Math.round(src[from + i] * 32767)))
  }
  return out
}
const toCompactStereo = (pcm: Float32Array[], maxSamples?: number): Int16Array[] => {
  const limit = Math.min(pcm[0].length, maxSamples ?? pcm[0].length)
  return pcm.slice(0, 2).map(ch => toInt16(ch, 0, limit))
}

export function gapMs(prev: AudioSegment, next: AudioSegment, o: CrossfadeOptions) {
  if (next.pauseBeforeMs) return clamp(next.pauseBeforeMs, 450, 800)
  if (next.intermezzoBefore || next.articleIndex !== prev.articleIndex) return 500
  if (/^\[(?:long(?:er)? pause|beat|short pause|pause)\]/i.test(next.text)) return /long/i.test(next.text.slice(0, 12)) ? 780 : 500
  const a = analyzeText(prev.text), b = analyzeText(next.text)
  if (next.overlapping || b.isInterrupting) {
    if (/(?:\d[%.,!?]*|\b[A-Z][\w-]+[.,!?]*|hundred|thousand|million|billion|prozent|percent)\s*$/u.test(prev.text)) return 180
    const amount = next.overlapping ? o.overlapOverlappingMs ?? 500 : o.overlapInterruptMs ?? 180
    return amount > 0 ? -clamp(amount, 120, 250) : 0
  }
  if (prev.speaker === next.speaker) return 300
  if (b.isShortReaction || b.wordCount <= 2) return clamp(380 - (o.overlapReactionMs ?? 250), 80, 180)
  if (a.isQuestion || a.endsWithTrailOff) return clamp(220 - (o.overlapQuestionMs ?? 80), 80, 180)
  return clamp(300 - (o.overlapSpeakerChangeMs ?? 50), 180, 320)
}

interface Clip {
  start: number
  end: number
  pcm: Int16Array
  left: number
  right: number
}

interface Music {
  pcm: Int16Array[]
  start: number
  end: number
  gain: (sec: number) => number
  dialog?: AudioEnvelope
  speed?: number
}

async function musicBeds(segments: AudioSegment[], o: CrossfadeOptions, starts: number[], end: number) {
  const beds: Music[] = []
  const loader = o.musicLoader ?? (kind => kind === 'intro' ? loadIntro(o.introUrl)
    : kind === 'outro' ? loadOutro(o.outroUrl) : loadIntermezzo(o.intermezzoUrl!))
  if (o.includeIntro) {
    const pcm = await loader('intro')
    const env = o.introMusicEnvelope ?? legacyIntroToEnvelopes({
      intro_full_sec: o.introFullSec, intro_bed_sec: o.introBedSec,
      intro_bed_volume: (o.introBedVolume ?? .2) * 100, intro_fadeout_sec: o.introFadeoutSec,
      intro_fadeout_curve: o.introFadeoutCurve,
    }).music
    const startSpeech = starts[0] / rate
    const bedEnd = Math.min(pcm[0].length, samples(length(env)), end)
    beds.push({ pcm: toCompactStereo(pcm, bedEnd), start: 0, end: bedEnd,
      dialog: o.introDialogEnvelope,
      gain: sec => Math.min(sampleEnvelope(env, sec), .28 + .72 * clamp((startSpeech - sec) / .45, 0, 1)) })
  }
  if (o.includeIntermezzo && (o.intermezzoUrl || o.musicLoader)) {
    const marker = segments.findIndex(s => s.intermezzoBefore)
    const i = marker >= 0 ? marker : segments.findIndex(s => s.articleIndex === (o.intermezzoAfterArticle ?? 3) + 1)
    if (i >= 0) {
      const pcm = await loader('intermezzo')
      const env = o.intermezzoMusicEnvelope ?? buildLegacyIntermezzoMusicEnvelope(o)
      const next = segments.findIndex((s, n) => n > i && s.articleIndex !== segments[i].articleIndex)
      const start = starts[i]
      const stop = marker >= 0 && next > i ? starts[next] : start + samples(length(env))
      const finish = Math.min(stop, end, start + pcm[0].length)
      const speed = samples(length(env)) / (finish - start)
      beds.push({ pcm: toCompactStereo(pcm, finish - start), start, end: finish, dialog: o.intermezzoDialogEnvelope, speed,
        gain: sec => Math.min(.25, sampleEnvelope(env, sec * speed)) })
    }
  }
  if (o.includeOutro) {
    const pcm = await loader('outro')
    const cross = o.outroCrossfadeSec ?? 10
    const rise = Math.min(cross, o.outroRiseSec ?? 3)
    const env = o.outroMusicEnvelope ?? legacyOutroToEnvelopes({
      outro_crossfade_sec: cross, outro_rise_sec: rise, outro_bed_volume: (o.outroBedVolume ?? .2) * 100,
      outro_final_start_sec: Math.min(cross, o.outroFinalStartSec ?? 7),
      outro_rise_curve: o.outroRiseCurve, outro_final_curve: o.outroFinalCurve,
    }).music
    // The envelope determines where the song starts. Play the original
    // recording through its own ending, including any recorded fade.
    const overlap = Math.max(length(env), o.outroDialogEnvelope ? length(o.outroDialogEnvelope) : 0)
    const lead = Math.min(end, samples(overlap), pcm[0].length)
    const start = end - lead
    const bed = Math.min(.24, sampleEnvelope(env, lead / rate))
    beds.push({ pcm: toCompactStereo(pcm), start, end: start + pcm[0].length, dialog: o.outroDialogEnvelope, gain: sec => {
      const after = sec - lead / rate
      if (after <= 0) return Math.min(.24, sampleEnvelope(env, sec))
      return bed + (1 - bed) * clamp((after - .08) / .65, 0, 1)
    } })
  }
  return beds
}

// Smooth knee with headroom for MP3 reconstruction. Music is ~6 dB below voice gain.
function master(value: number) {
  const v = Math.abs(value)
  return Math.round(32767 * (v < .40 ? value : Math.sign(value) * (.40 + .16 * Math.tanh((v - .40) / .16))))
}

/** Schedule the audible regions first. Encode one continuous stream, without
 * inserting MP3 encoder delay or resetting the music position at each turn. */
export async function mixPodcast(segments: AudioSegment[], o: CrossfadeOptions) {
  if (!segments.length) throw new Error('No podcast segments')
  const introPoints = o.introDialogEnvelope?.points
  const firstPositive = introPoints?.findIndex(p => p.vol > .001) ?? -1
  const offset = firstPositive >= 0 ? introPoints![Math.max(0, firstPositive - 1)].sec : o.introFullSec ?? 3
  const starts: number[] = []
  const clips: Clip[] = []
  let end = o.includeIntro ? samples(offset) : 0
  for (const [i, s] of segments.entries()) {
    const pcm = await decodeMonoAudio(s.buffer)
    const { first, last } = speechBounds(pcm, rate)
    if (last <= first) throw new Error('Silent segment ' + (i + 1))
    const duration = last - first
    const gap = i ? samples(gapMs(segments[i - 1], s, o) / 1000) : 0
    const start = end + Math.max(gap, -Math.floor(Math.min(duration, end - (starts[i - 1] ?? 0)) * .4))
    starts.push(start)
    end = start + duration
    o.onTiming?.(i, start / rate, duration / rate)
    const pad = Math.min(first, samples(.075), start)
    const data = toInt16(pcm, first - pad, last + samples(.1))
    const angle = clamp(s.speaker === 'HOST' ? o.stereoHost ?? .35 : o.stereoGuest ?? .65, 0, 1) * Math.PI / 2
    clips.push({ pcm: data, start: start - pad, end: start - pad + data.length, left: Math.cos(angle), right: Math.sin(angle) })
  }

  const beds = await musicBeds(segments, o, starts, end)
  const total = Math.max(clips[clips.length - 1].end, ...beds.map(b => b.end))
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const encoder = new Mp3Encoder(CHANNELS, rate, BITRATE)
  const chunks: Buffer[] = []
  const block = 1152 * 32
  const left = new Float32Array(block), right = new Float32Array(block)
  const l = new Int16Array(block), r = new Int16Array(block)
  let progress = 0
  for (let pos = 0; pos < total; pos += block) {
    left.fill(0)
    right.fill(0)
    const n = Math.min(block, total - pos)
    for (const c of clips) {
      if (c.end <= pos || c.start >= pos + n) continue
      for (let i = Math.max(0, c.start - pos); i < Math.min(n, c.end - pos); i++) {
        const j = pos + i - c.start
        const v = 2 * (c.pcm[j] / 32768) * Math.min(1, j / 90, (c.pcm.length - j) / 90)
        left[i] += v * c.left
        right[i] += v * c.right
      }
    }
    for (const b of beds) {
      if (b.end <= pos || b.start >= pos + n) continue
      for (let i = Math.max(0, b.start - pos); i < Math.min(n, b.end - pos); i++) {
        const j = pos + i - b.start
        const sec = j / rate
        const gain = b.gain(sec) * .96
        const speech = b.dialog ? clamp(sampleEnvelope(b.dialog, sec * (b.speed ?? 1)), .90, 1) : 1
        left[i] = left[i] * speech + (b.pcm[0][j] / 32768) * gain
        right[i] = right[i] * speech + ((b.pcm[1] ?? b.pcm[0])[j] / 32768) * gain
      }
    }
    for (let i = 0; i < n; i++) {
      l[i] = master(left[i])
      r[i] = master(right[i])
    }
    const bytes = encoder.encodeBuffer(l.subarray(0, n), r.subarray(0, n))
    if (bytes.length) chunks.push(Buffer.from(bytes))
    if (o.onProgress && pos / total * 100 >= progress + 5) {
      progress += 5
      await o.onProgress(progress)
    }
  }
  chunks.push(Buffer.from(encoder.flush()))
  const result = Buffer.concat(chunks)
  if (Math.abs(masterDurationSeconds(result) - total / rate) > .1) throw new Error('MP3 timing mismatch')
  await o.onProgress?.(100)
  return result
}
