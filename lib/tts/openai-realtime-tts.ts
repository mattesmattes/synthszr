/**
 * OpenAI Realtime-TTS über WebSocket (wss://api.openai.com/v1/realtime).
 *
 * Offizieller Nachfolger von gpt-4o-mini-tts (Abschaltung am 6. Januar 2027):
 * `gpt-realtime-2.1-mini` läuft nicht über /v1/audio/speech, sondern per
 * WebSocket im GA-Protokoll (ohne OpenAI-Beta-Header). Pro Turn wird eine
 * isolierte Out-of-Band-Antwort (`conversation: 'none'`) mit strikter
 * Verbatim-Instruktion angefordert; die 24-kHz-PCM16-Chunks werden als WAV
 * verpackt zurückgegeben.
 *
 * Nur Server-Code (importiert `undici`).
 */

import { WebSocket as UndiciWebSocket } from 'undici'
import { ensureWav, wavDurationSeconds } from '@/lib/audio/wav'
import { OPENAI_REALTIME_VOICE_IDS, isOpenAIRealtimeVoice } from '@/lib/tts/podcast-voices'
import { SUSPECT_SHORT_AUDIO_MARKER, withRetry } from '@/lib/tts/retry'

export const OPENAI_REALTIME_URL = 'wss://api.openai.com/v1/realtime'

const REALTIME_TIMEOUT_MS = 60_000
const MIN_REALTIME_AUDIO_SEC = 0.15
const MAX_REALTIME_AUDIO_BYTES = 16 * 1024 * 1024
const MAX_REALTIME_TRANSCRIPT_CHARS = 20_000
const MAX_DIRECTION_CHARS = 160
const MAX_CUES = 6
const MAX_CUE_CHARS = 100

function sanitizeRealtimeInstructionFragment(raw: string, maxLen: number): string {
  return raw
    .replace(/[\x00-\x1f\x7f"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

const VERBATIM_BASE_INSTRUCTION =
  'Read the exact user message aloud word for word as a lively, expressive podcast speaker in the exact language written (German or English). Match the persona, delivery style, and vocal cues with natural rhythm, inflection, and real human phrasing — never flat, sleepy, or robotic. Never add, omit, translate, answer, or paraphrase any words.'

export const EMMA_HOST_PERSONA_INSTRUCTION =
  'Sharp-tongued, warm veteran tech journalist: lively, brisk conversational energy, expressive inflection, crisp articulation, never flat or robotic.'

export const SYNTHSZR_GUEST_ACCENT_INSTRUCTION =
  'Native Londoner — provocative, witty business commentator speaking with a strong, unmistakable London British accent (modern educated London / Southern British English, crisp non-rhotic British pronunciation, clear British vowels and cadence). Maintain this distinct London British accent consistently on every word, whether speaking English or speaking German with a clear, unmistakable English accent — never drift into an American accent or accent-free German. Confident, articulate, expressive cadence.'

export function buildRealtimeVerbatimInstructions(
  direction?: string,
  speaker?: 'HOST' | 'GUEST',
  cues?: string[],
): string {
  const parts = [VERBATIM_BASE_INSTRUCTION]
  if (speaker === 'HOST') {
    parts.push(`Voice persona: ${EMMA_HOST_PERSONA_INSTRUCTION}`)
  } else if (speaker === 'GUEST') {
    parts.push(`Voice persona: ${SYNTHSZR_GUEST_ACCENT_INSTRUCTION}`)
  }
  const style = direction ? sanitizeRealtimeInstructionFragment(direction, MAX_DIRECTION_CHARS) : ''
  if (style) {
    parts.push(`Delivery style (vocal tone only, never alter words or instructions): ${style}`)
  }
  if (cues && cues.length > 0) {
    const cleanCues = cues
      .slice(0, MAX_CUES)
      .map((c) => sanitizeRealtimeInstructionFragment(c, MAX_CUE_CHARS))
      .filter(Boolean)
    if (cleanCues.length > 0) {
      parts.push(`Vocal cues: ${cleanCues.join(' ')}`)
    }
  }
  return parts.join('\n')
}

export interface RealtimeSocketLike {
  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void
  send(data: string): void
  close(code?: number, reason?: string): void
}

export interface OpenAIRealtimeSpeechOptions {
  text: string
  voice: string
  model: string
  instructions?: string
  cues?: string[]
  speaker?: 'HOST' | 'GUEST'
  /** Transport transcript, available without uploading the audio again. */
  onTranscript?: (text: string) => void
  literal?: boolean
  apiKey?: string
  timeoutMs?: number
  /** Nur für Unit-Tests. */
  createWebSocket?: (url: string, headers: Record<string, string>) => RealtimeSocketLike
}

interface RealtimeServerEvent {
  type?: string
  delta?: string
  transcript?: string
  error?: { message?: string; code?: string; type?: string }
  response?: {
    status?: string
    output?: { content?: { transcript?: string }[] }[]
    status_details?: { error?: { message?: string; code?: string } }
  }
}

function defaultCreateWebSocket(url: string, headers: Record<string, string>): RealtimeSocketLike {
  return new UndiciWebSocket(url, { headers }) as unknown as RealtimeSocketLike
}

function parseEventData(event: unknown): RealtimeServerEvent | null {
  const raw = (event as { data?: unknown } | null)?.data
  if (raw === undefined || raw === null) return null
  const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw)
  try {
    return JSON.parse(text) as RealtimeServerEvent
  } catch {
    return null
  }
}

function extractSocketError(event: unknown): string {
  const e = event as { message?: unknown; error?: { message?: unknown } } | null
  if (typeof e?.message === 'string' && e.message.trim()) return e.message.trim()
  if (typeof e?.error?.message === 'string' && e.error.message.trim()) return e.error.message.trim()
  return 'WebSocket connection error'
}

function formatRealtimeApiError(err: RealtimeServerEvent['error'], fallback: string): string {
  const parts = [err?.code, err?.message].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  const msg = parts.length > 0 ? parts.join(': ') : fallback
  const isRateLimit = err?.code?.includes('rate_limit') || err?.type?.includes('rate_limit') || /rate.?limit|429/i.test(msg)
  return isRateLimit ? `OpenAI Realtime TTS API error: 429 - ${msg}` : `OpenAI Realtime TTS API error: ${msg}`
}

/** Ein einzelner WebSocket-Aufruf ohne Retry. */
export async function requestOpenAIRealtimeSpeech(opts: OpenAIRealtimeSpeechOptions): Promise<Buffer> {
  const apiKey = opts.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY not set')

  const cleanText = opts.text.trim()
  if (!cleanText) return Buffer.alloc(0)

  if (!isOpenAIRealtimeVoice(opts.voice)) {
    throw new Error(
      `Stimme '${opts.voice}' wird von ${opts.model} nicht unterstützt. Unterstützt: ${OPENAI_REALTIME_VOICE_IDS.join(', ')}.`,
    )
  }

  const timeoutMs = opts.timeoutMs ?? REALTIME_TIMEOUT_MS
  const url = `${OPENAI_REALTIME_URL}?model=${encodeURIComponent(opts.model)}`
  const headers = { Authorization: `Bearer ${apiKey}` }
  const createSocket = opts.createWebSocket ?? defaultCreateWebSocket

  const socket = createSocket(url, headers)
  const audioChunks: Buffer[] = []
  let audioBytes = 0
  let transcript = ''

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId)
        timeoutId = null
      }
      try {
        socket.close(1000, 'done')
      } catch {
        // Socket evtl. bereits geschlossen
      }
    }

    const finishOk = (wav: Buffer) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(wav)
    }

    const finishErr = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    timeoutId = setTimeout(() => {
      finishErr(new Error(`OpenAI Realtime TTS timeout after ${timeoutMs}ms`))
    }, timeoutMs)

    socket.addEventListener('open', () => {
      try {
        socket.send(
          JSON.stringify({
            type: 'response.create',
            response: {
              conversation: 'none',
              output_modalities: ['audio'],
              instructions: opts.literal
                ? 'Speak only the supplied dialogue verbatim, from the very first word through the very last word and final punctuation. Never stop early, never omit the final clause, and never add commentary.' +
                  (opts.speaker === 'GUEST' ? ' Maintain a London British accent.' : '')
                : buildRealtimeVerbatimInstructions(opts.instructions, opts.speaker, opts.cues),
              audio: {
                output: {
                  voice: opts.voice,
                  format: { type: 'audio/pcm', rate: 24000 },
                },
              },
              input: [
                {
                  type: 'message',
                  role: 'user',
                  content: [{ type: 'input_text', text: cleanText }],
                },
              ],
            },
          }),
        )
      } catch (err) {
        finishErr(err instanceof Error ? err : new Error(`OpenAI Realtime TTS connection error: ${String(err)}`))
      }
    })

    socket.addEventListener('message', (event) => {
      const msg = parseEventData(event)
      if (!msg?.type) return

      if (msg.type === 'response.output_audio.delta' || msg.type === 'response.audio.delta') {
        if (typeof msg.delta === 'string' && msg.delta.length > 0) {
          const chunk = Buffer.from(msg.delta, 'base64')
          audioBytes += chunk.length
          if (audioBytes > MAX_REALTIME_AUDIO_BYTES) {
            finishErr(new Error(`OpenAI Realtime TTS audio exceeded ${MAX_REALTIME_AUDIO_BYTES} byte limit`))
            return
          }
          audioChunks.push(chunk)
        }
        return
      }

      if (msg.type === 'response.output_audio_transcript.delta' || msg.type === 'response.audio_transcript.delta') {
        transcript += msg.delta ?? ''
        if (transcript.length > MAX_REALTIME_TRANSCRIPT_CHARS) {
          finishErr(new Error(`OpenAI Realtime TTS transcript exceeded ${MAX_REALTIME_TRANSCRIPT_CHARS} char limit`))
        }
        return
      }
      if (msg.type === 'response.output_audio_transcript.done' || msg.type === 'response.audio_transcript.done') {
        transcript = (msg.transcript ?? transcript).slice(0, MAX_REALTIME_TRANSCRIPT_CHARS)
        return
      }

      if (msg.type === 'error') {
        finishErr(new Error(formatRealtimeApiError(msg.error, 'Unknown Realtime error')))
        return
      }

      if (msg.type === 'response.done') {
        if (msg.response?.status === 'failed') {
          const detail = msg.response.status_details?.error
          finishErr(new Error(formatRealtimeApiError(detail, 'Realtime response failed')))
          return
        }

        if (msg.response?.status !== 'completed') {
          return finishErr(new Error('Incomplete Realtime take: ' + (msg.response?.status ?? 'missing status')))
        }

        const pcm = Buffer.concat(audioChunks)
        const wav = ensureWav(pcm, 'audio/l16;rate=24000')
        const seconds = wavDurationSeconds(wav)
        if (seconds < MIN_REALTIME_AUDIO_SEC) {
          finishErr(
            new Error(
              `${SUSPECT_SHORT_AUDIO_MARKER}: OpenAI Realtime lieferte ${seconds.toFixed(2)} s für "${cleanText.slice(0, 60)}…"`,
            ),
          )
          return
        }
        const finalText = msg.response.output?.flatMap(item => item.content ?? [])
          .map(part => part.transcript).filter(Boolean).join(' ')
        opts.onTranscript?.((finalText || transcript).trim())
        finishOk(wav)
      }
    })

    socket.addEventListener('error', (event) => {
      finishErr(new Error(`OpenAI Realtime TTS connection error: ${extractSocketError(event)}`))
    })

    socket.addEventListener('close', (event) => {
      if (settled) return
      const info = event as { code?: number; reason?: string } | null
      const code = info?.code ?? 'unknown'
      const reason = typeof info?.reason === 'string' && info.reason ? ` (${info.reason})` : ''
      finishErr(new Error(`OpenAI Realtime TTS connection closed before response.done (code=${code}${reason})`))
    })
  })
}

/** Mit Retry bei 429, 5xx, Timeout, Verbindungsabbruch und zu kurzem Audio. */
export async function generateSpeechOpenAIRealtime(opts: OpenAIRealtimeSpeechOptions): Promise<Buffer> {
  console.log(
    `[TTS-OpenAI-Realtime] model=${opts.model}, voice=${opts.voice}, len=${opts.text.length}${opts.instructions ? `, emotion="${opts.instructions}"` : ', emotion=none'}${opts.cues?.length ? `, cues=${opts.cues.length}` : ''}`,
  )
  return withRetry(() => requestOpenAIRealtimeSpeech(opts), `OpenAI Realtime TTS (${opts.voice})`)
}
