import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import {
  OPENAI_REALTIME_URL,
  buildRealtimeVerbatimInstructions,
  requestOpenAIRealtimeSpeech,
  type RealtimeSocketLike,
} from '@/lib/tts/openai-realtime-tts'
import {
  OPENAI_REALTIME_VOICE_IDS,
  fallbackRealtimeVoice,
  isOpenAIRealtimeModel,
  isOpenAIRealtimeVoice,
  openaiVoicesForModel,
} from '@/lib/tts/podcast-voices'
import { prepareLineForTTS } from '@/lib/tts/line-delivery'
import { isWavBuffer, wavDurationSeconds } from '@/lib/audio/wav'
import { SUSPECT_SHORT_AUDIO_MARKER } from '@/lib/tts/retry'

class MockRealtimeSocket implements RealtimeSocketLike {
  private emitter = new EventEmitter()
  public sent: string[] = []
  public closed = false

  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void {
    this.emitter.on(type, listener)
  }

  send(data: string): void {
    this.sent.push(data)
    this.emitter.emit('sent', data)
  }

  close(): void {
    this.closed = true
  }

  emitOpen(): void {
    this.emitter.emit('open', {})
  }

  emitMessage(payload: unknown): void {
    this.emitter.emit('message', { data: JSON.stringify(payload) })
  }

  onSent(cb: (data: string) => void): void {
    this.emitter.on('sent', cb)
  }
}

describe('buildRealtimeVerbatimInstructions', () => {
  it('enthält strikte Verbatim-Regel, optionalen Delivery-Style und britischen Akzent nur für GUEST', () => {
    const plain = buildRealtimeVerbatimInstructions()
    expect(plain).toMatch(/verbatim/i)
    expect(plain).toMatch(/never translate/i)
    expect(plain).not.toContain('Delivery style:')
    expect(plain).not.toContain('British accent')

    const hostStyled = buildRealtimeVerbatimInstructions('warm, brisk pace', 'HOST')
    expect(hostStyled).toContain('Delivery style: warm, brisk pace')
    expect(hostStyled).not.toContain('British accent')

    const guestPlain = buildRealtimeVerbatimInstructions(undefined, 'GUEST')
    expect(guestPlain).toContain('British accent')
    expect(guestPlain).not.toContain('Delivery style:')

    const guestStyled = buildRealtimeVerbatimInstructions('dry, incisive', 'GUEST')
    expect(guestStyled).toContain('British accent')
    expect(guestStyled).toContain('Delivery style: dry, incisive')
  })
})

describe('openaiVoicesForModel & fallbackRealtimeVoice', () => {
  it('liefert exakt die 10 Realtime-Stimmen für gpt-realtime-2.1-mini und alle 13 für Legacy', () => {
    expect(isOpenAIRealtimeModel('gpt-realtime-2.1-mini')).toBe(true)
    expect(isOpenAIRealtimeModel('gpt-4o-mini-tts')).toBe(false)

    const rtVoices = openaiVoicesForModel('gpt-realtime-2.1-mini')
    expect(rtVoices).toHaveLength(10)
    expect(rtVoices.map((v) => v.id).sort()).toEqual([...OPENAI_REALTIME_VOICE_IDS].sort())

    expect(openaiVoicesForModel('gpt-4o-mini-tts')).toHaveLength(13)

    expect(isOpenAIRealtimeVoice('marin')).toBe(true)
    expect(isOpenAIRealtimeVoice('cedar')).toBe(true)
    expect(isOpenAIRealtimeVoice('fable')).toBe(false)
    expect(isOpenAIRealtimeVoice('nova')).toBe(false)
    expect(isOpenAIRealtimeVoice('nuri')).toBe(false)
    expect(isOpenAIRealtimeVoice('juni')).toBe(false)
    expect(isOpenAIRealtimeVoice('flitz')).toBe(false)

    expect(fallbackRealtimeVoice('fable', 'guest')).toBe('cedar')
    expect(fallbackRealtimeVoice('nova', 'host')).toBe('marin')
    expect(fallbackRealtimeVoice('shimmer', 'host')).toBe('shimmer')
  })
})

describe('prepareLineForTTS: gpt-realtime-2.1-mini', () => {
  it('übergibt Sprechanweisungen als instructions und schaltet sie auf Wunsch ab', () => {
    const withDir = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[dry, quick] Synthszr sagt nein.',
    })
    expect(withDir.text).toBe('Synthesizer sagt nein.')
    expect(withDir.mode).toBe('instructions')
    expect(withDir.instructions).toBe('dry, quick')

    const plain = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[dry, quick] Hallo.',
      withDirection: false,
    })
    expect(plain.mode).toBe('none')
    expect(plain.instructions).toBe('Speak naturally as a conversational podcast host.')
  })
})

describe('requestOpenAIRealtimeSpeech', () => {
  it('sendet GA response.create über WebSocket und verpackt 24-kHz-PCM16 als WAV', async () => {
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}
    const sock = new MockRealtimeSocket()
    const pcmChunk = Buffer.alloc(24000, 1) // 0,5 s bei 24 kHz mono 16-bit (48.000 B/s)

    sock.onSent(() => {
      sock.emitMessage({ type: 'response.output_audio.delta', delta: pcmChunk.toString('base64') })
      sock.emitMessage({ type: 'response.audio.delta', delta: pcmChunk.toString('base64') })
      sock.emitMessage({ type: 'response.done', response: { status: 'completed' } })
    })

    const promise = requestOpenAIRealtimeSpeech({
      text: 'Hallo Welt.',
      voice: 'marin',
      model: 'gpt-realtime-2.1-mini',
      instructions: 'warm and calm',
      speaker: 'GUEST',
      apiKey: 'sk-test-123',
      createWebSocket: (url, headers) => {
        capturedUrl = url
        capturedHeaders = headers
        queueMicrotask(() => sock.emitOpen())
        return sock
      },
    })

    const wav = await promise
    expect(capturedUrl).toBe(`${OPENAI_REALTIME_URL}?model=gpt-realtime-2.1-mini`)
    expect(capturedHeaders).toEqual({ Authorization: 'Bearer sk-test-123' })
    expect(sock.closed).toBe(true)

    const payload = JSON.parse(sock.sent[0])
    expect(payload.type).toBe('response.create')
    expect(payload.response.conversation).toBe('none')
    expect(payload.response.output_modalities).toEqual(['audio'])
    expect(payload.response.audio.output).toEqual({
      voice: 'marin',
      format: { type: 'audio/pcm', rate: 24000 },
    })
    expect(payload.response.instructions).toContain('British accent')
    expect(payload.response.instructions).toContain('Delivery style: warm and calm')
    expect(payload.response.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hallo Welt.' }] },
    ])

    expect(isWavBuffer(wav)).toBe(true)
    expect(wavDurationSeconds(wav)).toBeCloseTo(1.0, 4)
  })

  it('lehnt nicht unterstützte Stimmen (fable, nuri) vor dem Verbindungsaufbau ab', async () => {
    let created = false
    await expect(
      requestOpenAIRealtimeSpeech({
        text: 'Hallo.',
        voice: 'nuri',
        model: 'gpt-realtime-2.1-mini',
        apiKey: 'sk-test',
        createWebSocket: () => {
          created = true
          return new MockRealtimeSocket()
        },
      }),
    ).rejects.toThrow(/nuri/)
    expect(created).toBe(false)

    await expect(
      requestOpenAIRealtimeSpeech({
        text: 'Hallo.',
        voice: 'fable',
        model: 'gpt-realtime-2.1-mini',
        apiKey: 'sk-test',
        createWebSocket: () => {
          created = true
          return new MockRealtimeSocket()
        },
      }),
    ).rejects.toThrow(/fable/)
    expect(created).toBe(false)
  })

  it('meldet OpenAI error-Events und zu kurzes Audio sauber zurück', async () => {
    const errSock = new MockRealtimeSocket()
    errSock.onSent(() => {
      errSock.emitMessage({ type: 'error', error: { code: 'invalid_value', message: 'bad voice' } })
    })

    await expect(
      requestOpenAIRealtimeSpeech({
        text: 'Hallo.',
        voice: 'cedar',
        model: 'gpt-realtime-2.1-mini',
        apiKey: 'sk-test',
        createWebSocket: () => {
          queueMicrotask(() => errSock.emitOpen())
          return errSock
        },
      }),
    ).rejects.toThrow(/invalid_value.*bad voice/)

    const shortSock = new MockRealtimeSocket()
    shortSock.onSent(() => {
      shortSock.emitMessage({ type: 'response.output_audio.delta', delta: Buffer.alloc(100).toString('base64') })
      shortSock.emitMessage({ type: 'response.done', response: { status: 'completed' } })
    })

    await expect(
      requestOpenAIRealtimeSpeech({
        text: 'Hallo.',
        voice: 'cedar',
        model: 'gpt-realtime-2.1-mini',
        apiKey: 'sk-test',
        createWebSocket: () => {
          queueMicrotask(() => shortSock.emitOpen())
          return shortSock
        },
      }),
    ).rejects.toThrow(SUSPECT_SHORT_AUDIO_MARKER)
  })
})
