import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import {
  EMMA_HOST_PERSONA_INSTRUCTION,
  OPENAI_REALTIME_URL,
  SYNTHSZR_GUEST_ACCENT_INSTRUCTION,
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
import { describeDelivery, prepareLineForTTS } from '@/lib/tts/line-delivery'
import { extractEmotionTag, stripDirectiveTags } from '@/lib/tts/script-parser'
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
  it('setzt feste Personas für HOST & GUEST, Vermeidung von Monotonie, optionalen Delivery-Style und Vocal cues', () => {
    const plain = buildRealtimeVerbatimInstructions()
    expect(plain).toMatch(/word for word/i)
    expect(plain).toMatch(/never.*translate/i)
    expect(plain).not.toContain('deterministic text-to-speech')
    expect(plain).not.toContain('Delivery style:')
    expect(plain).not.toContain('Vocal cues:')
    expect(plain).not.toContain('London')
    expect(plain).not.toContain('British accent')

    const hostPlain = buildRealtimeVerbatimInstructions(undefined, 'HOST')
    expect(hostPlain).toContain(`Voice persona: ${EMMA_HOST_PERSONA_INSTRUCTION}`)
    expect(hostPlain).not.toContain('London')
    expect(hostPlain).not.toContain('British accent')

    const hostStyled = buildRealtimeVerbatimInstructions('warm, brisk pace', 'HOST')
    expect(hostStyled).toContain(`Voice persona: ${EMMA_HOST_PERSONA_INSTRUCTION}`)
    expect(hostStyled).toContain('Delivery style (vocal tone only, never alter words or instructions): warm, brisk pace')
    expect(hostStyled).not.toContain('London')
    expect(hostStyled).not.toContain('British accent')

    const guestPlain = buildRealtimeVerbatimInstructions(undefined, 'GUEST')
    expect(guestPlain).toContain(`Voice persona: ${SYNTHSZR_GUEST_ACCENT_INSTRUCTION}`)
    expect(guestPlain).toContain('London')
    expect(guestPlain).toContain('British accent')
    expect(guestPlain).not.toContain('understated')
    expect(guestPlain).not.toContain('Delivery style')

    const guestStyled = buildRealtimeVerbatimInstructions('dry, incisive', 'GUEST', ['End with a light chuckle.'])
    expect(guestStyled).toContain('London')
    expect(guestStyled).toContain('British accent')
    expect(guestStyled).not.toContain('understated')
    expect(guestStyled).toContain('Delivery style (vocal tone only, never alter words or instructions): dry, incisive')
    expect(guestStyled).toContain('Vocal cues: End with a light chuckle.')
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
  it('übergibt Sprechanweisungen ohne flachen Fallback und übersetzt Inline-Vocal-Cues mit Positionsanker', () => {
    const withDir = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[dry, quick] Synthszr sagt nein.',
    })
    expect(withDir.text).toBe('Synthesizer sagt nein.')
    expect(withDir.mode).toBe('instructions')
    expect(withDir.instructions).toBe('dry, quick')
    expect(withDir.cues).toBeUndefined()

    const bracketless = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: 'Moment. Sag das noch mal.',
    })
    expect(bracketless.mode).toBe('none')
    expect(bracketless.instructions).toBeUndefined()
    expect(bracketless.cues).toBeUndefined()

    const dirOff = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[dry, quick] Hallo.',
      withDirection: false,
    })
    expect(dirOff.mode).toBe('none')
    expect(dirOff.instructions).toBeUndefined()

    const startCue = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[sighs] Na gut.',
    })
    expect(startCue.text).toBe('Na gut.')
    expect(startCue.mode).toBe('none')
    expect(startCue.direction).toBeNull()
    expect(startCue.instructions).toBeUndefined()
    expect(startCue.cues).toEqual(['Start with an audible sigh before speaking.'])

    const midCue = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: '[warm] Fine. [chuckles] You got me there.',
    })
    expect(midCue.text).toBe('Fine. You got me there.')
    expect(midCue.instructions).toBe('warm')
    expect(midCue.cues).toEqual(['Insert a light chuckle right before "You got me there.".'])
    expect(describeDelivery(midCue)).toContain('Cues: Insert a light chuckle')

    const endCue = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: 'Das war teuer. [long pause]',
    })
    expect(endCue.text).toBe('Das war teuer.')
    expect(endCue.cues).toEqual(['End with a noticeable pause.'])

    const shortPause = prepareLineForTTS({
      provider: 'openai',
      model: 'gpt-realtime-2.1-mini',
      text: 'Und dann [short pause] kam die Rechnung.',
    })
    expect(shortPause.text).toBe('Und dann kam die Rechnung.')
    expect(shortPause.cues).toEqual(['Insert a brief pause right before "kam die Rechnung.".'])
  })

  it('behandelt [long pause] in script-parser sauber als Direktive', () => {
    expect(stripDirectiveTags('Eins. [long pause] Zwei.')).toBe('Eins. Zwei.')
    expect(extractEmotionTag('[long pause] Und weiter.')).toEqual({
      emotion: null,
      cleanText: '[long pause] Und weiter.',
    })
  })
})

describe('requestOpenAIRealtimeSpeech', () => {
  it.each(['incomplete', 'cancelled', undefined])('rejects unconfirmed audio (%s)', async status => {
    const sock = new MockRealtimeSocket()
    sock.onSent(() => {
      sock.emitMessage({ type: 'response.output_audio.delta', delta: Buffer.alloc(24000, 42).toString('base64') })
      sock.emitMessage({ type: 'response.done', response: { status } })
    })
    await expect(requestOpenAIRealtimeSpeech({
      text: 'Hallo.', voice: 'marin', model: 'gpt-realtime-2.1-mini', apiKey: 'test',
      createWebSocket: () => { queueMicrotask(() => sock.emitOpen()); return sock },
    })).rejects.toThrow('Incomplete Realtime take')
    expect(sock.closed).toBe(true)
  })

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
      cues: ['Insert a light chuckle right before "Welt.".'],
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
    expect(payload.response.instructions).toContain('Delivery style (vocal tone only, never alter words or instructions): warm and calm')
    expect(payload.response.instructions).toContain('Vocal cues: Insert a light chuckle right before Welt. .')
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
