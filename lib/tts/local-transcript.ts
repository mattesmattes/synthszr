import { pcm16ToWav } from '@/lib/audio/wav'

const TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions'
const TRANSCRIPTION_TIMEOUT_MS = 25_000
const PRIMARY_MODEL = 'gpt-4o-mini-transcribe'
const FALLBACK_MODEL = 'whisper-1'

function float32ToPcm16Buffer(pcm: Float32Array): Buffer {
  const data = new Int16Array(pcm.length)
  for (let i = 0; i < pcm.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]))
    data[i] = Math.round(clamped * 32767)
  }
  return Buffer.from(data.buffer)
}

async function requestTranscription(
  apiKey: string,
  wav: Buffer,
  model: string,
  lang: string,
  vocabulary?: string,
): Promise<{ ok: boolean; status: number; text: string; errorBody: string }> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'take.wav')
  form.append('model', model)
  form.append('language', lang === 'de' ? 'de' : 'en')
  form.append('response_format', 'json')
  if (vocabulary?.trim()) {
    form.append('prompt', vocabulary.trim().slice(0, 400))
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), TRANSCRIPTION_TIMEOUT_MS)
  try {
    const response = await fetch(TRANSCRIPTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: controller.signal,
    })
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        text: '',
        errorBody: await response.text().catch(() => ''),
      }
    }
    const payload = (await response.json()) as { text?: string }
    return {
      ok: true,
      status: response.status,
      text: (payload.text ?? '').trim(),
      errorBody: '',
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`OpenAI Transcription API timeout after ${TRANSCRIPTION_TIMEOUT_MS}ms`)
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

/** No-op retained for callers that previously released the local ONNX Whisper session. */
export async function releaseRecognizer(): Promise<void> {}

/**
 * Transcribes a single suspect take via OpenAI Audio Transcriptions REST API
 * (`gpt-4o-mini-transcribe` with automatic `whisper-1` fallback on 400/404).
 * Runs in parallel with zero worker RAM / ONNX overhead.
 */
export async function transcribeLocal(
  pcm: Float32Array,
  rate: number,
  lang: string,
  vocabulary?: string,
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY not set')

  const wav = pcm16ToWav(float32ToPcm16Buffer(pcm), rate)
  let result = await requestTranscription(apiKey, wav, PRIMARY_MODEL, lang, vocabulary)

  if (!result.ok && (result.status === 400 || result.status === 404)) {
    result = await requestTranscription(apiKey, wav, FALLBACK_MODEL, lang, vocabulary)
  }

  if (!result.ok) {
    throw new Error(`OpenAI Transcription API error: ${result.status} - ${result.errorBody.slice(0, 300)}`)
  }

  return result.text
}
