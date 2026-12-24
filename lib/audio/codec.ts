import { MPEGDecoder } from 'mpg123-decoder'
// @breezystack/lamejs is an ESM-compatible fork that works in serverless
import { Mp3Encoder } from '@breezystack/lamejs'

export const SAMPLE_RATE = 44100
export const CHANNELS = 2
export const BITRATE = 128

/**
 * Decode WAV buffer to PCM samples.
 * Supports 16-bit, 24-bit, and 32-bit float PCM.
 */
export function decodeWAV(wavBuffer: Buffer): { channels: Float32Array[]; sampleRate: number } {
  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)

  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (riff !== 'RIFF') throw new Error('Not a valid WAV file: missing RIFF header')

  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))
  if (wave !== 'WAVE') throw new Error('Not a valid WAV file: missing WAVE identifier')

  let offset = 12
  let audioFormat = 0
  let numChannels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataOffset = 0
  let dataSize = 0

  while (offset < wavBuffer.length - 8) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset), view.getUint8(offset + 1),
      view.getUint8(offset + 2), view.getUint8(offset + 3)
    )
    const chunkSize = view.getUint32(offset + 4, true)

    if (chunkId === 'fmt ') {
      audioFormat = view.getUint16(offset + 8, true)
      numChannels = view.getUint16(offset + 10, true)
      sampleRate = view.getUint32(offset + 12, true)
      bitsPerSample = view.getUint16(offset + 22, true)
    } else if (chunkId === 'data') {
      dataOffset = offset + 8
      dataSize = chunkSize
      break
    }

    offset += 8 + chunkSize
    if (chunkSize % 2 !== 0) offset++
  }

  if (dataOffset === 0) throw new Error('WAV file missing data chunk')
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV format: ${audioFormat} (only PCM=1 and IEEE float=3 supported)`)
  }
  if (!Number.isInteger(numChannels) || numChannels < 1 || numChannels > 8) {
    throw new Error(`Invalid WAV channel count: ${numChannels}`)
  }
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new Error(`Invalid WAV sample rate: ${sampleRate}`)
  }
  if (bitsPerSample !== 16 && bitsPerSample !== 24 && bitsPerSample !== 32) {
    throw new Error(`Unsupported WAV bits per sample: ${bitsPerSample}`)
  }

  const availableBytes = Math.max(0, wavBuffer.length - dataOffset)
  const clampedDataSize = Math.min(dataSize, availableBytes)
  const bytesPerSample = bitsPerSample / 8
  const totalSamples = Math.floor(clampedDataSize / bytesPerSample)
  const samplesPerChannel = Math.floor(totalSamples / numChannels)

  console.log(`[Crossfade] WAV: ${numChannels}ch, ${sampleRate}Hz, ${bitsPerSample}-bit, ${samplesPerChannel} samples/ch`)

  const channels: Float32Array[] = Array.from({ length: numChannels }, () => new Float32Array(samplesPerChannel))

  let pos = dataOffset
  for (let i = 0; i < samplesPerChannel; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      if (audioFormat === 3 && bitsPerSample === 32) {
        channels[ch][i] = view.getFloat32(pos, true)
      } else if (bitsPerSample === 16) {
        channels[ch][i] = view.getInt16(pos, true) / 32768
      } else if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos)
        const b1 = view.getUint8(pos + 1)
        const b2 = view.getUint8(pos + 2)
        const val = (b2 << 16) | (b1 << 8) | b0
        channels[ch][i] = (val > 0x7FFFFF ? val - 0x1000000 : val) / 8388608
      } else {
        throw new Error(`Unsupported bit depth: ${bitsPerSample}`)
      }
      pos += bytesPerSample
    }
  }

  return { channels, sampleRate }
}

/**
 * Detect audio format from buffer magic bytes and decode accordingly.
 * Supports MP3 and WAV.
 */
export async function decodeAudio(buffer: Buffer): Promise<Float32Array[]> {
  const isWAV = buffer.length > 4 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 &&
    buffer[2] === 0x46 && buffer[3] === 0x46

  if (isWAV) {
    console.log(`[Crossfade] Detected WAV format`)
    const { channels, sampleRate } = decodeWAV(buffer)

    let result = channels
    if (sampleRate !== SAMPLE_RATE) {
      console.log(`[Crossfade] Resampling WAV from ${sampleRate} Hz to ${SAMPLE_RATE} Hz`)
      result = result.map(ch => resampleChannel(ch, sampleRate, SAMPLE_RATE))
    }

    if (result.length === 1) {
      result = [result[0], new Float32Array(result[0])]
    }

    return result
  }

  return decodeMP3(buffer)
}

/**
 * Decode WAV or MP3 directly into a single mono Float32Array at SAMPLE_RATE,
 * avoiding a duplicate second channel allocation for mono speech segments.
 */
export async function decodeMonoAudio(buffer: Buffer): Promise<Float32Array> {
  const isWAV = buffer.length > 4 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 &&
    buffer[2] === 0x46 && buffer[3] === 0x46

  if (isWAV) {
    console.log(`[Crossfade] Detected WAV format`)
    const { channels, sampleRate } = decodeWAV(buffer)
    let mono: Float32Array
    if (channels.length === 1) {
      mono = channels[0]
    } else {
      mono = new Float32Array(channels[0].length)
      for (let i = 0; i < mono.length; i++) {
        mono[i] = (channels[0][i] + channels[1][i]) * 0.5
      }
    }
    if (sampleRate !== SAMPLE_RATE) {
      console.log(`[Crossfade] Resampling WAV from ${sampleRate} Hz to ${SAMPLE_RATE} Hz`)
      mono = resampleChannel(mono, sampleRate, SAMPLE_RATE)
    }
    return mono
  }

  const decoded = await decodeMP3(buffer)
  return decoded[0]
}

/**
 * Decode MP3 buffer to PCM samples
 * Returns channels resampled to SAMPLE_RATE if needed
 */
export async function decodeMP3(mp3Buffer: Buffer): Promise<Float32Array[]> {
  const decoder = new MPEGDecoder()
  await decoder.ready

  const result = decoder.decode(new Uint8Array(mp3Buffer))
  const sourceSampleRate = result.sampleRate

  console.log(`[Crossfade] Decoded MP3: ${result.channelData.length} channels, ${sourceSampleRate} Hz, ${result.channelData[0]?.length} samples`)

  let channels: Float32Array[] = []

  for (let i = 0; i < result.channelData.length; i++) {
    channels.push(result.channelData[i])
  }

  decoder.free()

  if (sourceSampleRate !== SAMPLE_RATE) {
    console.log(`[Crossfade] Resampling from ${sourceSampleRate} Hz to ${SAMPLE_RATE} Hz`)
    channels = channels.map(channel => resampleChannel(channel, sourceSampleRate, SAMPLE_RATE))
  }

  if (channels.length === 1) {
    channels.push(new Float32Array(channels[0]))
  }

  return channels
}

/**
 * Simple linear resampling
 */
export function resampleChannel(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  const ratio = fromRate / toRate
  const outputLength = Math.floor(input.length / ratio)
  const output = new Float32Array(outputLength)

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio
    const srcIndexFloor = Math.floor(srcIndex)
    const srcIndexCeil = Math.min(srcIndexFloor + 1, input.length - 1)
    const t = srcIndex - srcIndexFloor

    output[i] = input[srcIndexFloor] * (1 - t) + input[srcIndexCeil] * t
  }

  return output
}

/**
 * Encode PCM samples to MP3
 */
export function encodeMP3(leftChannel: Float32Array, rightChannel: Float32Array): Buffer {
  const inputSamples = leftChannel.length
  const expectedRawBytes = inputSamples * 2 * 2
  console.log(`[Crossfade] MP3 encode input: ${inputSamples} samples (${(expectedRawBytes / 1024 / 1024).toFixed(1)} MB raw)`)

  console.log(`[Crossfade] Mp3Encoder type: ${typeof Mp3Encoder}`)
  if (typeof Mp3Encoder !== 'function') {
    throw new Error(`Mp3Encoder is not a function, got: ${typeof Mp3Encoder}`)
  }

  let mp3encoder: InstanceType<typeof Mp3Encoder>
  try {
    mp3encoder = new Mp3Encoder(CHANNELS, SAMPLE_RATE, BITRATE)
    console.log(`[Crossfade] Mp3Encoder created. encodeBuffer: ${typeof mp3encoder.encodeBuffer}, flush: ${typeof mp3encoder.flush}`)
  } catch (err) {
    console.error(`[Crossfade] Failed to create Mp3Encoder:`, err)
    throw new Error(`Mp3Encoder constructor failed: ${err instanceof Error ? err.message : String(err)}`)
  }

  const left = new Int16Array(leftChannel.length)
  const right = new Int16Array(rightChannel.length)

  for (let i = 0; i < leftChannel.length; i++) {
    left[i] = Math.max(-32768, Math.min(32767, Math.round(leftChannel[i] * 32767)))
    right[i] = Math.max(-32768, Math.min(32767, Math.round(rightChannel[i] * 32767)))
  }

  const mp3Data: Uint8Array[] = []
  const blockSize = 1152
  let blocksProcessed = 0
  let totalEncodedBytes = 0

  for (let i = 0; i < left.length; i += blockSize) {
    const leftChunk = left.subarray(i, i + blockSize)
    const rightChunk = right.subarray(i, i + blockSize)

    try {
      const mp3buf = mp3encoder.encodeBuffer(leftChunk, rightChunk)
      blocksProcessed++
      if (mp3buf && mp3buf.length > 0) {
        mp3Data.push(mp3buf)
        totalEncodedBytes += mp3buf.length
      }
    } catch (err) {
      console.error(`[Crossfade] encodeBuffer failed at block ${blocksProcessed}:`, err)
      throw new Error(`MP3 encoding failed at block ${blocksProcessed}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  console.log(`[Crossfade] Encoded ${blocksProcessed} blocks, ${mp3Data.length} chunks, ${totalEncodedBytes} bytes so far`)

  try {
    const final = mp3encoder.flush()
    if (final && final.length > 0) {
      mp3Data.push(final)
      totalEncodedBytes += final.length
      console.log(`[Crossfade] Flush added ${final.length} bytes`)
    }
  } catch (err) {
    console.error(`[Crossfade] flush() failed:`, err)
    throw new Error(`MP3 flush failed: ${err instanceof Error ? err.message : String(err)}`)
  }

  const totalLength = mp3Data.reduce((acc, buf) => acc + buf.length, 0)
  console.log(`[Crossfade] Final MP3: ${totalLength} bytes (${(totalLength / 1024).toFixed(0)} KB)`)

  const compressionRatio = expectedRawBytes / totalLength
  console.log(`[Crossfade] Compression ratio: ${compressionRatio.toFixed(1)}x (expected ~10x for 128kbps)`)

  if (totalLength === 0) {
    throw new Error('MP3 encoding produced 0 bytes - encoder may have failed silently')
  }

  if (inputSamples >= SAMPLE_RATE && compressionRatio < 1.5) {
    console.error(`[Crossfade] WARNING: Compression ratio too low (${compressionRatio.toFixed(1)}x). Output may not be valid MP3!`)
    throw new Error(`MP3 encoding failed - output is ${totalLength} bytes but should be ~${Math.floor(expectedRawBytes / 10)} bytes. Compression ratio: ${compressionRatio.toFixed(1)}x`)
  }

  if (inputSamples < SAMPLE_RATE) {
    console.warn(`[Crossfade] Short input: ${inputSamples} samples (${(inputSamples / SAMPLE_RATE * 1000).toFixed(0)}ms), skipping compression ratio check`)
  }

  const result = new Uint8Array(totalLength)
  let offset = 0
  for (const buf of mp3Data) {
    result.set(buf, offset)
    offset += buf.length
  }

  const header = result.slice(0, 4)
  const isID3 = header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33
  const isMP3Frame = header[0] === 0xFF && (header[1] & 0xE0) === 0xE0

  console.log(`[Crossfade] MP3 header: ${Array.from(header).map(b => b.toString(16).padStart(2, '0')).join(' ')} (ID3: ${isID3}, MP3Frame: ${isMP3Frame})`)

  if (!isID3 && !isMP3Frame) {
    throw new Error(`Invalid MP3 output - header bytes ${Array.from(header).map(b => b.toString(16)).join(' ')} don't match MP3 format`)
  }

  return Buffer.from(result)
}
