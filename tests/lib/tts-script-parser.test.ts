import { describe, it, expect } from 'vitest'
import {
  parseScriptText,
  estimatePodcastDuration,
  prepareTTSText,
  stripEmotionTags,
  extractEmotionTag,
  stripDirectiveTags,
  emotionToInstruction,
} from '@/lib/tts/script-parser'

describe('tts/script-parser', () => {
  it('parses [ARTICLE N], [INTERMEZZO], (overlapping) and ignores empty lines', () => {
    const raw = `
      [ARTICLE 1]
      HOST: Welcome to Synthszr [curiously] today.
      GUEST (overlapping): Thanks for having me!

      [INTERMEZZO]
      [ARTICLE 2]
      HOST: Next story now.
      [INTERMEZZO]
      GUEST: Only the first intermezzo is assigned.
    `

    const lines = parseScriptText(raw)
    expect(lines).toEqual([
      { speaker: 'HOST', text: 'Welcome to Synthszr [curiously] today.', articleIndex: 1 },
      { speaker: 'GUEST', text: 'Thanks for having me!', articleIndex: 1, overlapping: true },
      { speaker: 'HOST', text: 'Next story now.', articleIndex: 2, intermezzoBefore: true },
      { speaker: 'GUEST', text: 'Only the first intermezzo is assigned.', articleIndex: 2 },
    ])
  })

  it('normalizes Synthszr pronunciation and strips emotion vs directive tags', () => {
    expect(prepareTTSText('Synthszr / synthszr / SYNTHSZR')).toBe('Synthesizer / synthesizer / SYNTHESIZER')
    expect(stripEmotionTags('[cheerfully] Hello [beat] world')).toBe('Hello [beat] world')
    expect(stripDirectiveTags('Hello [beat] [short pause] world')).toBe('Hello world')
    expect(extractEmotionTag('[thoughtfully] Deep dive')).toEqual({ emotion: 'thoughtfully', cleanText: 'Deep dive' })
    expect(extractEmotionTag('[beat] Keep directive')).toEqual({ emotion: null, cleanText: '[beat] Keep directive' })
    expect(emotionToInstruction('cheerfully')).toContain('Cheerful')
    expect(emotionToInstruction(null)).toContain('conversational')
  })

  it('includes music and pauses while excluding tags', () => {
    const words = Array.from({ length: 150 }, (_, i) => `word${i}`).join(' ')
    const seconds = estimatePodcastDuration([
      { speaker: 'HOST', text: `[excitedly] ${words}` },
    ])
    expect(seconds).toBe(130) // 61 s speech, 3 s intro, 76 s outro with 10 s overlap
  })
})
