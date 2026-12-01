/**
 * Legacy batch OpenAI podcast dialogue synthesis (also used by /api/podcast/generate and /api/podcast/[postId]).
 * Queue-driven jobs use lib/tts/render-line.ts via /api/podcast/jobs/process.
 */

import {
  emotionToInstruction,
  extractEmotionTag,
  prepareTTSText,
  stripDirectiveTags,
  stripEmotionTags,
  type OpenAIModel,
  type OpenAIVoice,
  type PodcastGenerationResult,
  type PodcastProgressEvent,
  type PodcastScript,
  type SegmentMetadata,
} from './script-parser'

async function generateDialogueSegmentOpenAI(
  text: string,
  voiceId: OpenAIVoice,
  model: OpenAIModel = 'gpt-4o-mini-tts'
): Promise<Buffer> {
  const isGpt4oMiniTts = model === 'gpt-4o-mini-tts'
  let cleanText: string
  let instructions: string | undefined

  if (isGpt4oMiniTts) {
    const { emotion, cleanText: stripped } = extractEmotionTag(text)
    cleanText = prepareTTSText(stripEmotionTags(stripped))
    instructions = emotionToInstruction(emotion)
  } else {
    cleanText = prepareTTSText(stripEmotionTags(text))
  }

  if (!cleanText.trim()) {
    return Buffer.alloc(0)
  }

  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY environment variable is not set')
  }

  console.log(`[TTS-OpenAI] Request: model=${model}, voice=${voiceId}, textLength=${cleanText.length}${instructions ? ', instructions=yes' : ''}`)

  const body: Record<string, unknown> = {
    model,
    voice: voiceId,
    input: cleanText,
    response_format: 'mp3',
  }
  if (instructions) {
    body.instructions = instructions
  }

  const PER_CALL_TIMEOUT_MS = 30_000
  const MAX_ATTEMPTS = 3

  let lastErr: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), PER_CALL_TIMEOUT_MS)
    try {
      const response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

      if (!response.ok) {
        const errorText = await response.text()
        const retriable = response.status === 429 || response.status >= 500
        const err = new Error(`OpenAI TTS API error: ${response.status} - ${errorText}`)
        if (!retriable || attempt === MAX_ATTEMPTS) throw err
        lastErr = err
      } else {
        const arrayBuffer = await response.arrayBuffer()
        return Buffer.from(arrayBuffer)
      }
    } catch (err) {
      lastErr = err
      const isAbort = err instanceof Error && err.name === 'AbortError'
      if (attempt === MAX_ATTEMPTS) {
        if (isAbort) throw new Error(`OpenAI TTS timeout after ${PER_CALL_TIMEOUT_MS}ms (attempt ${attempt})`)
        throw err
      }
    } finally {
      clearTimeout(timeoutId)
    }
    const backoffMs = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250)
    console.log(`[TTS-OpenAI] Retrying attempt ${attempt + 1}/${MAX_ATTEMPTS} in ${backoffMs}ms`)
    await new Promise((r) => setTimeout(r, backoffMs))
  }
  throw lastErr instanceof Error ? lastErr : new Error('OpenAI TTS failed')
}

function generateSilenceBuffer(): Buffer {
  const silenceFrames: number[] = []
  const frameHeader = [0xFF, 0xFB, 0x90, 0xC0]
  const frameData = new Array(417 - 4).fill(0)

  for (let i = 0; i < 2; i++) {
    silenceFrames.push(...frameHeader, ...frameData)
  }

  return Buffer.from(silenceFrames)
}

function findMpegAudioStart(buffer: Buffer): number {
  let offset = 0

  if (buffer.length >= 10 && buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) {
    const size =
      ((buffer[6] & 0x7F) << 21) |
      ((buffer[7] & 0x7F) << 14) |
      ((buffer[8] & 0x7F) << 7) |
      (buffer[9] & 0x7F)
    offset = 10 + size
  }

  while (offset < buffer.length - 1) {
    if (buffer[offset] === 0xFF && (buffer[offset + 1] & 0xE0) === 0xE0) {
      return offset
    }
    offset++
  }

  return 0
}

function findMpegAudioEnd(buffer: Buffer): number {
  if (buffer.length >= 128) {
    const tagStart = buffer.length - 128
    if (buffer[tagStart] === 0x54 && buffer[tagStart + 1] === 0x41 && buffer[tagStart + 2] === 0x47) {
      return tagStart
    }
  }
  return buffer.length
}

function isXingFrame(buffer: Buffer, offset: number): boolean {
  if (offset + 36 > buffer.length) return false
  const xingOffsets = [17, 21, 32, 36]
  for (const xingOffset of xingOffsets) {
    if (offset + 4 + xingOffset + 4 <= buffer.length) {
      const tag = buffer.toString('ascii', offset + 4 + xingOffset, offset + 4 + xingOffset + 4)
      if (tag === 'Xing' || tag === 'Info') return true
    }
  }
  return false
}

function extractMpegFrames(buffer: Buffer): Buffer {
  const start = findMpegAudioStart(buffer)
  const end = findMpegAudioEnd(buffer)
  if (start >= end || start >= buffer.length) return buffer

  let audioStart = start
  if (isXingFrame(buffer, start)) {
    audioStart = start + 417
    while (audioStart < end - 1) {
      if (buffer[audioStart] === 0xFF && (buffer[audioStart + 1] & 0xE0) === 0xE0) break
      audioStart++
    }
  }

  return buffer.subarray(audioStart, end)
}

function createXingHeader(totalFrames: number, totalBytes: number): Buffer {
  const frameSize = 417
  const header = Buffer.alloc(frameSize)
  header[0] = 0xFF
  header[1] = 0xFB
  header[2] = 0x90
  header[3] = 0xC4
  const xingOffset = 21
  header.write('Info', xingOffset)
  header.writeUInt32BE(0x00000003, xingOffset + 4)
  header.writeUInt32BE(totalFrames, xingOffset + 8)
  header.writeUInt32BE(totalBytes, xingOffset + 12)
  return header
}

function countMpegFrames(buffer: Buffer): number {
  let count = 0
  let offset = 0
  while (offset < buffer.length - 1) {
    if (buffer[offset] === 0xFF && (buffer[offset + 1] & 0xE0) === 0xE0) {
      count++
      offset += 417
    } else {
      offset++
    }
  }
  return count
}

function concatenateMp3Buffers(buffers: Buffer[]): Buffer {
  if (buffers.length === 0) return Buffer.alloc(0)
  if (buffers.length === 1) return buffers[0]

  const extractedFrames: Buffer[] = []
  for (const buffer of buffers) {
    if (!buffer || buffer.length === 0) continue
    extractedFrames.push(extractMpegFrames(buffer))
  }

  const audioData = Buffer.concat(extractedFrames)
  const totalFrames = countMpegFrames(audioData)
  const totalBytes = audioData.length + 417

  const xingFrame = createXingHeader(totalFrames + 1, totalBytes)
  console.log(`[MP3] Created Xing header: ${totalFrames} frames, ${totalBytes} bytes`)

  return Buffer.concat([xingFrame, audioData])
}

export async function generatePodcastDialogue(
  script: PodcastScript,
  onProgress?: (event: PodcastProgressEvent) => void
): Promise<PodcastGenerationResult> {
  try {
    if (!script.lines || script.lines.length === 0) {
      return { success: false, error: 'Script has no dialogue lines' }
    }

    const validLines = script.lines.filter((line) => line.text.trim())
    if (validLines.length === 0) {
      return { success: false, error: 'Script has no valid dialogue lines' }
    }

    const silenceBuffer = generateSilenceBuffer()
    const model = script.openaiModel || 'gpt-4o-mini-tts'

    if (!process.env.OPENAI_API_KEY) {
      return { success: false, error: 'OPENAI_API_KEY environment variable is not set' }
    }

    console.log(`[Podcast] Generating ${validLines.length} lines with OpenAI (model=${model})`)

    const audioSegments: Buffer[] = new Array(validLines.length).fill(Buffer.alloc(0))
    const errors: string[] = []
    const CONCURRENCY = 4
    onProgress?.({ type: 'start', total: validLines.length })

    let cursor = 0
    const workers = Array.from({ length: Math.min(CONCURRENCY, validLines.length) }, async () => {
      while (cursor < validLines.length) {
        const i = cursor++
        const line = validLines[i]
        const voiceId = line.speaker === 'HOST' ? script.hostVoiceId : script.guestVoiceId

        try {
          const startTime = Date.now()
          const ttsText = stripDirectiveTags(line.text)

          if (!ttsText) {
            onProgress?.({ type: 'line', index: i + 1, total: validLines.length, speaker: line.speaker, bytes: 0, elapsedMs: 0, message: 'skipped' })
            continue
          }

          const buffer = await generateDialogueSegmentOpenAI(ttsText, voiceId as OpenAIVoice, model)
          const elapsed = Date.now() - startTime
          audioSegments[i] = buffer
          onProgress?.({ type: 'line', index: i + 1, total: validLines.length, speaker: line.speaker, bytes: buffer.length, elapsedMs: elapsed })
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : String(error)
          console.error(`[Podcast] Line ${i + 1} FAILED:`, errorMsg)
          errors.push(`Line ${i + 1}: ${errorMsg}`)
          onProgress?.({ type: 'error', index: i + 1, total: validLines.length, message: errorMsg })
        }
      }
    })
    await Promise.all(workers)

    const successfulSegments = audioSegments.filter((b) => b && b.length > 0).length
    const failedSegments = validLines.length - successfulSegments

    const finalBuffers: Buffer[] = []
    const segmentMetadata: SegmentMetadata[] = []
    let previousSpeaker: 'HOST' | 'GUEST' | null = null
    let previousEndTime = 0
    let currentTime = 0
    const NORMAL_GAP = 0.05

    for (let i = 0; i < validLines.length; i++) {
      const line = validLines[i]
      const segment = audioSegments[i]

      if (!segment || segment.length === 0) continue

      const segmentDuration = segment.length / ((128 * 1024) / 8)

      if (previousSpeaker && previousSpeaker !== line.speaker) {
        currentTime = previousEndTime + NORMAL_GAP
        finalBuffers.push(silenceBuffer)
      } else if (previousSpeaker === line.speaker) {
        currentTime = previousEndTime
      }

      segmentMetadata.push({
        index: segmentMetadata.length,
        speaker: line.speaker,
        text: line.text,
        startTime: currentTime,
        durationEstimate: segmentDuration,
        overlapping: line.overlapping,
        articleIndex: line.articleIndex,
      })

      finalBuffers.push(segment)
      previousEndTime = currentTime + segmentDuration
      previousSpeaker = line.speaker
    }

    const combinedAudio = concatenateMp3Buffers(finalBuffers)
    const durationSeconds = Math.round(combinedAudio.length / ((128 * 1024) / 8))

    return {
      success: true,
      audioBuffer: combinedAudio,
      segmentBuffers: audioSegments.filter((b) => b && b.length > 0),
      segmentMetadata,
      durationSeconds,
      debug: {
        totalLines: validLines.length,
        successfulLines: successfulSegments,
        failedLines: failedSegments,
        errors: errors.slice(0, 10),
      },
    }
  } catch (error) {
    console.error('[Podcast] Generation failed:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}
