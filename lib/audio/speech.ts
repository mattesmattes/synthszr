/** 10 ms RMS windows. Bounds are relative to the original, untrimmed PCM. */
export function speechBounds(samples: Float32Array, rate: number) {
  const frame = Math.max(1, Math.round(rate / 100))
  let lastStrong = 0, gap = 0, strong = 0
  let first = -1, last = 0, active = 0, peak = 0
  for (let i = 0; i < samples.length; i += frame) {
    const end = Math.min(samples.length, i + frame)
    let energy = 0
    for (let j = i; j < end; j++) {
      const v = samples[j]
      if (!Number.isFinite(v)) throw new Error('Invalid PCM sample')
      energy += v * v
      peak = Math.max(peak, Math.abs(v))
    }
    if (energy / (end - i) > 10 ** (-34 / 10)) {
      if (lastStrong) gap = Math.max(gap, i - lastStrong)
      lastStrong = end
      strong += end - i
    }
    if (energy / (end - i) > 10 ** (-43 / 10)) {
      if (first < 0) first = i
      last = end
      active += end - i
    }
  }
  return {
    first: Math.max(0, first), last, peak,
    strongSec: strong / rate, internalSilenceSec: gap / rate,
    activeSec: active / rate,
    tailSec: (samples.length - last) / rate,
    durationSec: samples.length / rate,
  }
}
export type SpeechBounds = ReturnType<typeof speechBounds>

/** Shorten only genuinely quiet *internal* regions. Leave 150 ms on both
 * sides, including breaths and consonants. Never fill in missing speech. */
export function shortenInternalSilence(pcm: Float32Array, rate: number) {
  const frame = Math.round(rate / 100)
  const ranges: [number, number][] = []
  let last = -1
  for (let i = 0; i + frame <= pcm.length; i += frame) {
    let energy = 0
    for (let j = i; j < i + frame; j++) energy += pcm[j] * pcm[j]
    if (energy / frame <= 1e-5) continue
    if (last >= 0 && i - last > rate * 1.6) ranges.push([last + 15 * frame, i - 15 * frame])
    last = i + frame
  }
  if (!ranges.length) return pcm
  const output = new Float32Array(pcm.length - ranges.reduce((sum, [a, b]) => sum + b - a, 0))
  let start = 0, offset = 0
  for (const [a, b] of ranges) {
    output.set(pcm.subarray(start, a), offset)
    offset += a - start
    start = b
  }
  output.set(pcm.subarray(start), offset)
  return output
}
