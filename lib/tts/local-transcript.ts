import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resampleChannel } from '@/lib/audio/codec'

async function loadRecognizer() {
  // Only model files are fetched on a cold start. No audio, text or prompt
  // is sent to a transcription service. Offline workers use a prewarmed cache.
  const { pipeline } = await import('@huggingface/transformers')
  return pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {
    cache_dir: process.env.PODCAST_ASR_CACHE || join(tmpdir(), 'synthszr-asr'),
    local_files_only: process.env.PODCAST_ASR_OFFLINE === '1',
    dtype: 'q8',
    device: 'cpu',
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
  })
}

let model: ReturnType<typeof loadRecognizer> | undefined
let queue = Promise.resolve()

/** Releases the cached ONNX Whisper session so mixing has full worker RAM. */
export async function releaseRecognizer(): Promise<void> {
  const current = model
  model = undefined
  if (!current) return
  try {
    const asr = await current
    await (asr as { dispose?: () => Promise<void> }).dispose?.()
  } catch {
    // Ignore disposal errors; dropping the reference still allows GC.
  }
}

/** Serialize CPU inference within a worker. TTS network requests still run in parallel. */
export function transcribeLocal(pcm: Float32Array, rate: number, lang: string, vocabulary?: string): Promise<string> {
  const task = queue.then(async () => {
    model ??= loadRecognizer().catch(error => { model = undefined; throw error })
    const asr = await model
    const data = resampleChannel(pcm, rate, 16000)
    const padded = new Float32Array(data.length + 9600)
    padded.set(data, 3200)
    // A second reading may favor the vocabulary of the show. No ordering,
    // forced tokens or script prompt. The first reading is always blind.
    const words = vocabulary?.match(/[\p{L}\p{N}'’]+/gu) ?? []
    const ids = new Set(words.flatMap(word => asr.tokenizer.encode(' ' + word, { add_special_tokens: false })))
    const bias = (_input: bigint[][], logits: { data: Float32Array }) => {
      for (const id of ids) logits.data[id] += 2.5
      return logits
    }
    const result = await asr(padded, {
      ...(ids.size ? { logits_processor: [bias] } : {}),
      language: lang === 'de' ? 'german' : 'english', task: 'transcribe',
      chunk_length_s: 28, stride_length_s: 4, max_new_tokens: 200, no_repeat_ngram_size: 8,
    })
    return (Array.isArray(result) ? result[0] : result)?.text?.trim() ?? ''
  })
  queue = task.then(() => {}, () => {})
  return task
}
