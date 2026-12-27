import { describe, expect, it, vi } from 'vitest'
import { lineSeconds, parseScriptText } from '@/lib/tts/script-parser'
import { masterDurationSeconds, pcm16ToWav } from '@/lib/audio/wav'
import { decodeMP3 } from '@/lib/audio/codec'
import { speechBounds } from '@/lib/audio/speech'
import { gapMs, mixPodcast } from '@/lib/audio/podcast-mix'
import { checkTake, tokens } from '@/lib/tts/take-quality'
import { renderVerifiedTake } from '@/lib/tts/verified-take'
import { prepareLineForTTS } from '@/lib/tts/line-delivery'
import { auditScript, finalRead, productionReady, timeBudget } from '@/lib/podcast/editorial'
import { loadDuePromises, promisesForTomorrow, readEpisodeMemory } from '@/lib/podcast/episode-continuity'

function tone(pre = .1, post = .3, seconds = .6) {
  const x = new Int16Array(Math.round(24000 * (pre + seconds + post)))
  for (let n = Math.round(pre * 24000); n < (pre + seconds) * 24000; n++) x[n] = 6000 * Math.sin(n * Math.PI / 48)
  return pcm16ToWav(Buffer.from(x.buffer))
}

const signal = speechBounds(Float32Array.from({ length: 24000 * 4 }, (_, i) => .1 * Math.sin(i * .09)), 24000)
const model = 'gpt-realtime-2.1-mini'
const input = { provider: 'openai', text: '[laughs] Say it.', speaker: 'HOST', voice: 'shimmer', model } as const
const delivery = prepareLineForTTS(input)
const take = (buffer = tone()) => ({ buffer, delivery, format: 'wav' as const, contentType: 'audio/wav' as const,
  durationSec: 1, transcript: 'Say it.' })

describe('automatic take checks', () => {
  it('recognizes spoken numbers and initials, while protecting quantities, negations and edges', () => {
    expect(tokens('120,000', 'en')).toEqual(tokens('a hundred and twenty thousand', 'en'))
    expect(tokens('120.000', 'de')).toEqual(tokens('einhundertzwanzigtausend', 'de'))
    expect(tokens('A.I. and G P T', 'en')).toEqual(tokens('AI and GPT', 'en'))
    expect(checkTake('I can do it.', 'I cannot do it.', signal)).toContain('text-mismatch')
    expect(checkTake('The revised price is 12 percent of last year.', 'The revised price is 13 percent of last year.', signal)).toContain('text-mismatch')
    expect(checkTake('GPT-6.3 Astra.', 'GPT-3 Astra.', signal)).toContain('text-mismatch')
    expect(checkTake('Turn it off. Back tomorrow.', 'Turn it off.', signal)).toContain('text-mismatch')
    expect(checkTake('Overpriced.', "I'm the priced.", signal)).toContain('text-mismatch')
    expect(checkTake('Say it.', 'Ha! Say it! Ha! Say it!', signal)).toContain('repetition')
    expect(checkTake('Huh.', 'Let me read this aloud. Huh.', signal)).toContain('commentary')
    expect(checkTake('Okay.', '', speechBounds(new Float32Array(100), 100))).toEqual(['no-speech'])
    expect(checkTake('And on the eighteenth green... she was right.', 'And on the 18th green... she was right.', signal)).toEqual([])
    expect(checkTake('And on the eighteenth green... she was right.', 'And on the nineteenth green... she was right.', signal)).toContain('text-mismatch')
    expect(checkTake('Hm.', 'Hmm.', signal)).toEqual([])
    expect(checkTake('Already two preprints out with École Polytechnique.', 'Already two preprints out with Ecole Polytechnique.', signal)).toEqual([])
    expect(checkTake('Cohere beats Whisper large-v3 and Scribe v3.', 'Cohere beats Whisper large v three and Scribe V 3.', signal)).toEqual([])
    expect(checkTake('Agent orders came to 0.018 percent.', 'Agent orders came to zero point oh one eight percent.', signal)).toEqual([])
    expect(checkTake('And your 2027 optimism gets a mascot.', 'And your twenty twenty-seven optimism gets a mascot.', signal)).toEqual([])
    expect(checkTake("I don't think it cannot work.", "I do not think it can't work.", signal)).toEqual([])
    expect(checkTake(
      "ElevenLabs. Cohere claims 2.55 percent across six European languages, close behind Scribe v3. A lead that thin won't hold a premium once the rival runs royalty-free on your own servers.",
      "Eleven Labs. Co-hear claims 2.55% across six European languages close behind Scribe V3. A lead that thin won't hold a premium once the rival runs royalty-free on your own servers.",
      signal,
    )).toEqual([])
  })

  it('does not trust a complete provider transcript over missing speech', async () => {
    const silent = pcm16ToWav(Buffer.alloc(48000))
    const render = vi.fn().mockResolvedValueOnce(take(silent)).mockResolvedValueOnce(take(tone(.1, 2))).mockResolvedValue(take())
    const asr = vi.fn().mockResolvedValueOnce('Say').mockResolvedValueOnce('Say').mockResolvedValue('Say it.')
    const result = await renderVerifiedTake(input, delivery, 1, 'en', render, asr)
    expect(result.spokenText).toBe('Say it.')
    expect(result.quality.attempts).toBe(3)
    expect(result.quality.checks.join(' ')).toMatch(/no-speech.*long-tail/)
    expect(render.mock.calls[0][1].cues).toEqual([])
    expect(render.mock.calls[1][1].mode).toBe('none')
    expect(render.mock.calls[2][0]).toMatchObject({ voice: 'shimmer', literal: true, singleAttempt: true })
  })

  it('retries a corrupted recording but never spends additional TTS calls on an unavailable recognizer', async () => {
    const corrupt = tone()
    corrupt.writeUInt32LE(0, 24)
    const render = vi.fn().mockResolvedValueOnce(take(corrupt)).mockResolvedValue(take())
    const asr = vi.fn().mockResolvedValue('Say it.')
    const result = await renderVerifiedTake(input, delivery, 0, 'en', render, asr)
    expect(result.quality.checks).toContain('attempt 1: invalid-audio')
    expect(render).toHaveBeenCalledTimes(2)
    expect(asr).toHaveBeenCalledOnce()
    asr.mockRejectedValue(new Error('recognizer unavailable'))
    render.mockClear()
    await expect(renderVerifiedTake(input, delivery, 0, 'en', render, asr)).rejects.toThrow('unavailable')
    expect(render).toHaveBeenCalledOnce()
  })

  it('resolves ASR uncertainty locally, with no extra TTS call', async () => {
    const render = vi.fn().mockResolvedValue(take())
    const asr = vi.fn().mockResolvedValueOnce('Say hit').mockResolvedValue('Say it.')
    const result = await renderVerifiedTake(input, delivery, 0, 'en', render, asr)
    expect(result.quality.checks).toContain('vocabulary-confirmed')
    expect(render).toHaveBeenCalledTimes(1)
    expect(asr).toHaveBeenCalledTimes(2)
  })

  it('shortens a technical gap without dropping either word or re-recording', async () => {
    const word = tone(0, 0, .4).subarray(44)
    const wav = pcm16ToWav(Buffer.concat([word, Buffer.alloc(96000), word]))
    const render = vi.fn().mockResolvedValue(take(wav))
    const asr = vi.fn().mockResolvedValue('Say it.')
    const result = await renderVerifiedTake(input, delivery, 0, 'en', render, asr)
    expect(result.quality.checks).toContain('internal silence shortened')
    expect(result.durationSec).toBeCloseTo(1.1, 2)
    expect(result.buffer.length).toBe(44 + 52800)
    expect(asr.mock.calls[0][0].length).toBe(26400)
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('accepts attempt 3 with warning on plausible ASR name drift when provider transcript matches, but still rejects truncations', async () => {
    const longTarget = "Linas Beliūnas cited Birch and Swinnerton-Dyer in today's report."
    const longDelivery = prepareLineForTTS({ ...input, text: longTarget })
    const longTake = { ...take(tone(.1, .2, 3.6)), delivery: longDelivery, transcript: longTarget }
    const render = vi.fn().mockResolvedValue(longTake)
    const drifted = "Lenis Beloonas sited Birsch end Swinnirtn Dyr in todaes raport."
    const accepted = await renderVerifiedTake(
      { ...input, text: longTarget }, longDelivery, 33, 'en', render, vi.fn().mockResolvedValue(drifted),
    )
    expect(accepted.quality.attempts).toBe(3)
    expect(accepted.quality.checks).toContain('accepted-with-asr-warning')

    const truncTarget = 'Turn it off. Back tomorrow.'
    const truncDelivery = prepareLineForTTS({ ...input, text: truncTarget })
    const truncRender = vi.fn().mockResolvedValue({ ...take(tone(.1, .2, 2.2)), delivery: truncDelivery, transcript: truncTarget })
    await expect(renderVerifiedTake(
      { ...input, text: truncTarget }, truncDelivery, 34, 'en', truncRender, vi.fn().mockResolvedValue('Turn it off.'),
    )).rejects.toThrow(/Take 35/)
  })

  it('never publishes an omitted line and stops at three attempts', async () => {
    const render = vi.fn().mockResolvedValue(take())
    await expect(renderVerifiedTake(input, delivery, 8, 'en', render, vi.fn().mockResolvedValue('Say'))).rejects.toThrow(/Take 9.*Gehört „Say“/)
    expect(render).toHaveBeenCalledTimes(3)
  })

  it('decouples long-tail from text-mismatch so vocabulary confirmation still recovers attempt 1', async () => {
    const render = vi.fn().mockResolvedValue(take(tone(.1, 2.0, 1.5)))
    const asr = vi.fn()
      .mockResolvedValueOnce('Say hit.')
      .mockResolvedValueOnce('Say it.')
    const result = await renderVerifiedTake(input, delivery, 0, 'en', render, asr)
    expect(render).toHaveBeenCalledTimes(1)
    expect(asr).toHaveBeenCalledTimes(2)
    expect(result.quality.attempts).toBe(1)
    expect(result.quality.checks).toContain('vocabulary-confirmed')
    expect(result.quality.checks).toContain('trailing silence trimmed')
  })

  it('splits multi-sentence turns on attempt 3 to recover from repeated ending truncation (Take 110 regression)', async () => {
    const target = "Then my verdict on today's question: trust the face less. It's footage now. And honestly, this week I started trusting a voice I can't verify, and it's yours."
    const truncated = "Then my verdict on today's question: trust the face less. It's footage now. And honestly, this week I started trusting a voice I can't verify."
    const longDelivery = prepareLineForTTS({ ...input, text: target })
    const render = vi.fn(async (req: { text: string; voice?: string }) => ({
      ...take(tone(.1, .2, 3.0)),
      delivery: prepareLineForTTS({ ...input, text: req.text }),
      transcript: req.text,
    }))
    const asr = vi.fn(async (_pcm: Float32Array, _rate: number, _lang: string) => {
      // Attempts 1 & 2 return the truncated transcript; attempt 3 (split into 2 calls) passes cleanly.
      return render.mock.calls.length <= 2 ? truncated : target
    })

    const result = await renderVerifiedTake({ ...input, text: target }, longDelivery, 109, 'en', render, asr)
    // 1 (attempt 1) + 1 (attempt 2) + 2 (sentence split on attempt 3) = 4 render calls
    expect(render).toHaveBeenCalledTimes(4)
    expect(render.mock.calls[2][0].voice).toBe('shimmer')
    expect(render.mock.calls[3][0].voice).toBe('shimmer')
    expect(render.mock.calls[2][0].text.length).toBeLessThan(target.length)
    expect(render.mock.calls[3][0].text).toContain("and it's yours.")
    expect(result.quality.attempts).toBe(3)
    expect(result.quality.checks).toContain('sentence-split')
  })
})

describe('continuous podcast timeline', () => {
  const a = { buffer: tone(.2, .8), speaker: 'HOST' as const, text: 'This is our first thought.' }
  const b = { buffer: tone(.3, .4), speaker: 'GUEST' as const, text: 'Yes.' }
  it('uses distinct gaps, preserves pauses and protects the number before an interruption', () => {
    expect(gapMs(a, b, {})).toBe(130)
    expect(gapMs(a, { ...b, text: 'Another normal line here.' }, {})).toBe(250)
    expect(gapMs({ ...a, text: 'How?' }, { ...b, text: 'We already knew how.' }, {})).toBe(140)
    expect(gapMs(a, { ...b, pauseBeforeMs: 600 }, {})).toBe(600)
    expect(gapMs(a, { ...b, overlapping: true }, { overlapOverlappingMs: 750 })).toBe(-250)
    expect(gapMs({ ...a, text: 'Exactly 120,000.' }, { ...b, overlapping: true }, {})).toBeGreaterThan(0)
  })
  it('counts real frames and keeps the reply under the intro despite padded input', async () => {
    const timings: number[][] = []
    const track = new Float32Array(44100 * 20)
    // A cue in the last quarter second catches early fades as well as hard cuts.
    for (let i = track.length - 11025; i < track.length; i++) track[i] = .2 * Math.sin(i * .1)
    const buf = await mixPodcast([a, b], {
      includeIntro: true, includeOutro: true, outroCrossfadeSec: 1, musicLoader: async () => [track, track],
      onTiming: (i, start, duration) => { timings[i] = [start, duration] },
    })
    expect(timings[0][0]).toBe(3)
    expect(timings[1][0] - timings[0][0] - timings[0][1]).toBeCloseTo(.13, 2)
    const tail = masterDurationSeconds(buf) - timings[1][0] - timings[1][1]
    expect(tail).toBeCloseTo(19, 1)
    const [left] = await decodeMP3(buf)
    expect(Math.max(...left.subarray(-11025))).toBeGreaterThan(.15)
    expect(() => masterDurationSeconds(buf.subarray(0, -9))).toThrow()
  })
})

describe('full editorial and memory passes', () => {
  const script = "HOST: Tomorrow I'm coming for your Copilot-before-Skydive call. See you tomorrow."
  const due = promisesForTomorrow(script, '2026-12-21')
  it('carries the actual promise into Tuesday without the farewell', () => {
    expect(due).toHaveLength(1)
    expect(due[0]).toMatchObject({ date: '2026-12-22', sourceDate: '2026-12-21', speaker: 'HOST' })
    expect(due[0].text).toContain('Copilot')
    expect(promisesForTomorrow('GUEST: Morgen prüfen wir den Preis.', '2026-12-31')[0].date).toBe('2027-01-01')
  })

  it('uses the verified recording even when the memory service is unavailable', async () => {
    const quality = { status: 'completed' }
    const data = [{ post_id: 'p357', script: 'GUEST: Tomorrow we will revisit something else.',
      segment_metadata: [{ quality, speaker: 'HOST', spokenText: script.slice(6) }] }]
    const query = { from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(), not: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data }) }
    const load = () => loadDuePromises(query as never, 'en', '2026-12-22', 'p358')
    expect(await load()).toEqual([{ ...due[0], sourcePostId: 'p357' }])
    expect(query.eq).toHaveBeenCalledWith('status', 'completed')
    quality.status = 'failed'
    expect(await load()).toEqual([])
  })

  it('retries incomplete memory once, including syntactically valid truncated JSON', async () => {
    const text = JSON.stringify({ topics_covered: ['Copilot'], host_positions: [], guest_positions: [],
      running_gags_introduced: [], running_gags_called_back: [], key_moments: [], open_threads: [], tone_summary: 'dry' })
    const request = vi.fn().mockResolvedValueOnce({ stop_reason: 'max_tokens', text }).mockResolvedValue({ stop_reason: 'end_turn', text })
    expect((await readEpisodeMemory(request)).topics_covered).toEqual(['Copilot'])
    expect(request.mock.calls).toEqual([[3000, false], [3000, true]])
    await expect(readEpisodeMemory(async () => ({ stop_reason: 'end_turn', text: '{}' }))).rejects.toThrow('incomplete')
  })

  it('counts spoken words only, prices music and pauses, and detects a false ending', () => {
    const line = { speaker: 'HOST' as const, text: 'The fast one.' }
    expect(lineSeconds(line)).toEqual(lineSeconds({ ...line, text: 'The last one.' }))
    expect(lineSeconds({ ...line, text: '[talking fast] The fast one.' })).toBeLessThan(lineSeconds(line))
    expect(timeBudget(15)).toMatchObject({ words: 1869, ceiling: 1944, tolerance: 45, hardTolerance: 120 })
    expect(timeBudget(15, { outro_enabled: false }).words).toBeGreaterThan(timeBudget(15).words)
    const draft = 'HOST: [dry] One.\n[beat]\nGUEST: Two.\n---MOMENTS---\nHOST: Not spoken.'
    expect(parseScriptText(draft)).toHaveLength(2)
    expect(parseScriptText(draft)[1].pauseBeforeMs).toBe(500)
    expect(auditScript(draft, 15).words).toBe(2)
    expect(auditScript(draft, 15).seconds - auditScript(draft, 15, [], { outro_enabled: false }).seconds).toBe(66)
    expect(auditScript(draft, 15, [], { outro_crossfade_sec: 5 }).seconds - auditScript(draft, 15).seconds).toBe(5)
    const result = auditScript('[INTERMEZZO]\nHOST: Before we go, listen.\n[ARTICLE 5]\nGUEST: Fine.', 15, due)
    expect(result.issues.join()).toMatch(/Zwischenspiel.*Vorzeitiger Abschied.*Copilot/)
  })

  it('restores Studio smalltalk on retry and keeps editing marks out of the recording', async () => {
    const greeting = 'HOST: Hey, Hey welcome to Synthesizer Daily! Today we have robots.'
    const talk = 'HOST: Did you see the robot in the bakery?\nGUEST: It still owes me a croissant.'
    const story = 'HOST: Our lead today is automation. More tomorrow.'
    const draft = [greeting, talk, story].join('\n')
    const marked = [greeting, '[SMALLTALK]', talk, '[/SMALLTALK]', story].join('\n')
    const revise = vi.fn().mockResolvedValueOnce(draft.replace(talk, 'GUEST: Right.')).mockResolvedValue(marked)
    const topic = 'Roboter in der Bäckerei'
    const minutes = auditScript(draft, 15).seconds / 60
    const reviewed = await finalRead(draft, { minutes, lang: 'en', due: [], smalltalkTopic: topic }, revise)
    expect(revise).toHaveBeenCalledTimes(2)
    for (const [prompt] of revise.mock.calls) expect(prompt).toContain('<smalltalk_thema>\n' + topic + '\n</smalltalk_thema>')
    expect(productionReady(reviewed)).toBe(true)
    expect(reviewed.script).not.toContain('SMALLTALK')
    expect(parseScriptText(reviewed.script)).toEqual(parseScriptText(draft))
  })

  it.each([
    'HOST: Hello.\nGUEST: Good morning.\nHOST: Tomorrow.',
    'HOST: Hello.\n[SMALLTALK]\nGUEST: At the bakery.\n[/SMALLTALK]\nHOST: Tomorrow.',
    'HOST: Hello.\n[ARTICLE 2]\n[SMALLTALK]\nHOST: Where?\nGUEST: At the bakery.\n[/SMALLTALK]\nHOST: Tomorrow.',
  ])('blocks missing, one-sided or misplaced Studio smalltalk before TTS (%#)', async (draft) => {
    const revise = vi.fn().mockResolvedValue(draft)
    const reviewed = await finalRead(draft, { minutes: 15, lang: 'de', due: [], smalltalkTopic: 'Bäckerei' }, revise)
    expect(revise).toHaveBeenCalledTimes(2)
    expect(reviewed.issues.join()).toContain('Smalltalk-Dialog')
    expect(productionReady(reviewed)).toBe(false)
  })

  it('keeps a complete version if the second edit loses the closing', async () => {
    const intro = 'HOST: ' + 'listen '.repeat(68) + '\nGUEST: ' + 'reply '.repeat(65)
    const closing = 'HOST: Tell a friend. See you tomorrow.'
    const complete = [intro, closing].join('\n')
    const revise = vi.fn().mockResolvedValueOnce(complete).mockResolvedValue(complete.replace('tomorrow', 'later'))
    const reviewed = await finalRead(complete, { minutes: 128 / 60, lang: 'en', due: [] }, revise)
    expect(revise).toHaveBeenCalledTimes(2)
    expect(productionReady(reviewed)).toBe(true)
    expect(reviewed.script).toBe(complete)
  })

  it('passes explicit word-delta instructions and separates soft vs hard time-budget gates', async () => {
    const buildDialogue = (turns: number) => [
      ...Array.from({ length: turns }, (_, i) => (i % 2 === 0 ? 'HOST: ' : 'GUEST: ') + 'word '.repeat(24).trim() + '.'),
      'HOST: See you tomorrow.',
    ].join('\n')
    const slightlyLong = buildDialogue(90)
    const trimmed = buildDialogue(88)
    const wayTooLong = buildDialogue(102)
    expect(auditScript(slightlyLong, 15).issues).toEqual([expect.stringMatching(/^Zeitbudget leicht verfehlt/)])
    expect(auditScript(wayTooLong, 15).issues).toEqual([expect.stringMatching(/^Zeitbudget deutlich verfehlt/)])
    expect(productionReady({ edited: true, issues: auditScript(wayTooLong, 15).issues })).toBe(false)

    const revise = vi.fn().mockResolvedValueOnce(slightlyLong).mockResolvedValueOnce(trimmed)
    const reviewed = await finalRead(slightlyLong, { minutes: 15, lang: 'en', due: [] }, revise)
    expect(revise).toHaveBeenCalledTimes(2)
    expect(revise.mock.calls[0][0]).toContain('TIME CORRECTION REQUIRED: Draft is ')
    expect(revise.mock.calls[0][0]).toContain('OVER the 900 s target')
    expect(productionReady(reviewed)).toBe(true)
  })

  it('runs the edit after bridge insertion and refuses changed markers or fabricated numbers', async () => {
    const original = 'HOST: First.\n[INTERMEZZO]\nGUEST: Ready?\n[ARTICLE 5]\nHOST: Tomorrow.'
    const revise = vi.fn().mockResolvedValue('HOST: Price 210.\nGUEST: Tomorrow.')
    const reviewed = await finalRead(original, { minutes: 15, lang: 'en', due }, revise)
    expect(revise.mock.calls[0][0]).toContain(original)
    expect(revise.mock.calls[0][0]).toContain('Copilot')
    expect(revise).toHaveBeenCalledTimes(2)
    expect(productionReady(reviewed)).toBe(false)
    expect(reviewed.script).toBe(original)
  })

  it('normalizes leading [ARTICLE 1] and markdown-wrapped markers in finalRead', async () => {
    const body = [
      'HOST: ' + 'alpha '.repeat(20).trim() + '.',
      '[ARTICLE 2]',
      'GUEST: ' + 'beta '.repeat(20).trim() + '.',
      '[INTERMEZZO]',
      'HOST: ' + 'think one two three four five six seven eight nine '.repeat(2).trim() + '.',
      'GUEST: ' + 'reply one two three four five six seven eight nine '.repeat(2).trim() + '.',
      'HOST: ' + 'third one two three four five six seven eight nine '.repeat(2).trim() + '.',
      'GUEST: ' + 'fourth one two three four five six seven eight nine '.repeat(2).trim() + '.',
      '[ARTICLE 5]',
      'HOST: Closing now. See you tomorrow.',
    ].join('\n')
    const revised = body
      .replace(/^HOST:/, '[ARTICLE 1]\nHOST:')
      .replace('[ARTICLE 2]', '**[ ARTICLE  2 ]**')
      .replace('[INTERMEZZO]', '`[INTERMEZZO]`')
      .replace('[ARTICLE 5]', '**[ARTICLE 5]**')
    const minutes = auditScript(body, 15).seconds / 60
    const reviewed = await finalRead(body, { minutes, lang: 'en', due: [] }, vi.fn().mockResolvedValue(revised))
    expect(reviewed.edited).toBe(true)
    expect(productionReady(reviewed)).toBe(true)
    expect(reviewed.script).not.toContain('**[')
    expect(reviewed.script).not.toContain('`[INTERMEZZO]`')
  })

  it('allows repairing missing [INTERMEZZO] without marker deadlock and passes reject feedback on retry', async () => {
    const original = [
      'HOST: ' + 'intro '.repeat(15).trim() + '.',
      '[ARTICLE 2]',
      'GUEST: ' + 'story '.repeat(15).trim() + '.',
      '[ARTICLE 5]',
      'HOST: See you tomorrow.',
    ].join('\n')
    const repaired = [
      'HOST: ' + 'intro '.repeat(15).trim() + '.',
      '[ARTICLE 2]',
      'GUEST: ' + 'story '.repeat(15).trim() + '.',
      '[INTERMEZZO]',
      'HOST: ' + 'bridge one two three four five six seven eight '.repeat(2).trim() + '.',
      'GUEST: ' + 'reply one two three four five six seven eight '.repeat(2).trim() + '.',
      'HOST: ' + 'turn three four five six seven eight nine '.repeat(2).trim() + '.',
      'GUEST: ' + 'turn four five six seven eight nine '.repeat(2).trim() + '.',
      '[ARTICLE 5]',
      'HOST: See you tomorrow.',
    ].join('\n')
    const revise = vi.fn()
      .mockResolvedValueOnce('HOST: Only one line with no markers.')
      .mockResolvedValueOnce(repaired)
    const minutes = auditScript(repaired, 15).seconds / 60
    const reviewed = await finalRead(original, { minutes, lang: 'en', due: [] }, revise)
    expect(revise).toHaveBeenCalledTimes(2)
    expect(revise.mock.calls[1][0]).toContain('PREVIOUS REVISION WAS REJECTED FOR:')
    expect(revise.mock.calls[1][0]).toContain('REQUIRED ARTICLE MARKERS')
    expect(reviewed.edited).toBe(true)
    expect(productionReady(reviewed)).toBe(true)
  })

  it('uses two-stage gates for solos (40s soft, 60s hard) and bridge (25–35s soft vs hard), with solo anchors and real throw errors', async () => {
    const solo45 = 'HOST: ' + 'word '.repeat(110).trim() + '.\nGUEST: See you tomorrow.'
    const solo65 = 'HOST: ' + 'word '.repeat(170).trim() + '.\nGUEST: See you tomorrow.'
    expect(auditScript(solo45, 2).issues).toEqual(expect.arrayContaining([expect.stringMatching(/^Solo über 40 Sekunden\b/)]))
    expect(productionReady({ edited: true, issues: ['Solo über 40 Sekunden bis Zeile 1 (44 s)'] })).toBe(true)
    expect(auditScript(solo65, 2).issues).toEqual(expect.arrayContaining([expect.stringMatching(/^Langes Solo über 60 Sekunden\b/)]))
    expect(productionReady({ edited: true, issues: ['Langes Solo über 60 Sekunden bis Zeile 1 (68 s)'] })).toBe(false)

    // Soft bridge drift (3 turns, ~20s) vs hard bridge failure (1 turn)
    const softBridge = [
      'HOST: Open.',
      '[INTERMEZZO]',
      'HOST: ' + 'reflect '.repeat(16).trim() + '.',
      'GUEST: ' + 'answer '.repeat(16).trim() + '.',
      'HOST: ' + 'move '.repeat(16).trim() + '.',
      '[ARTICLE 5]',
      'GUEST: See you tomorrow.',
    ].join('\n')
    expect(auditScript(softBridge, 2).issues).toEqual(expect.arrayContaining([expect.stringMatching(/^Zwischenspiel leicht anpassen\b/)]))
    expect(productionReady({ edited: true, issues: ['Zwischenspiel leicht anpassen (3 Wechsel, 19 s; Ziel 4–6 Wechsel, 25–35 s)'] })).toBe(true)

    const reviseFail = vi.fn().mockRejectedValue(new Error('rate_limit_boom'))
    const failed = await finalRead(solo45, { minutes: 2, lang: 'en', due: [] }, reviseFail)
    expect(reviseFail.mock.calls[0][0]).toContain('LONG SOLOS TO SPLIT')
    expect(reviseFail.mock.calls[0][0]).toContain('"word word word word word word word word"')
    expect(failed.issues.join(' ')).toContain('Gesamtlektüre abgebrochen (rate_limit_boom)')
    expect(failed.issues.join(' ')).not.toContain('Artikelreihenfolge')
  })
})
