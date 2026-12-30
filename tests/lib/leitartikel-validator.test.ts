import { describe, expect, it } from 'vitest'
import {
  buildAnthropicMessageParams,
  buildLeitartikelSystemInstruction,
  findNominalizedOrSubjectQuotes,
  validateLeitartikelMarkdown,
} from '@/lib/leitartikel/pipeline'

function makeWords(count: number): string {
  return Array.from({ length: count }, (_, i) => `Wort${i}`).join(' ')
}

function buildArticle(introWords: number, bodyWords: number): string {
  const intro = makeWords(introWords)
  const body = makeWords(bodyWords)
  return `${intro}

## Google baut seine Gemini-API im neuen Takt um

${body} → [VentureBeat](https://venturebeat.com/example)`
}

describe('validateLeitartikelMarkdown — reduzierte Ziel-Textmenge (~15 % kürzer)', () => {
  const originalWordCount = 1000
  const requiredUrls = ['https://venturebeat.com/example']

  it('akzeptiert einen Text bei rund 85 % der Original-Wortzahl', () => {
    // ~70 Intro + 9 H2 + ~770 Body + 1 Quelle = ~850 Wörter (~85 %)
    const md = buildArticle(70, 770)
    const result = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount)

    expect(result.wordCount).toBeGreaterThanOrEqual(840)
    expect(result.wordCount).toBeLessThanOrEqual(860)
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('meldet einen Text bei rund 110 % der Original-Wortzahl als zu lang', () => {
    // ~70 Intro + 9 H2 + ~1020 Body + 1 Quelle = ~1100 Wörter (> 1020 maxAllowed)
    const md = buildArticle(70, 1020)
    const result = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount)

    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('Text ist zu lang'))).toBe(true)
  })

  it('meldet einen Text bei rund 60 % der Original-Wortzahl als zu kurz', () => {
    // ~70 Intro + 9 H2 + ~520 Body + 1 Quelle = ~600 Wörter (< 700 minAllowed)
    const md = buildArticle(70, 520)
    const result = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount)

    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('Text ist zu kurz'))).toBe(true)
  })

  it('lehnt zusätzliche fremde oder unsichere URLs außerhalb der Original-Allowlist ab', () => {
    const md = `${buildArticle(70, 770)} [Evil](https://evil.example/phish) [Bad](javascript:alert(1))`
    const result = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount)

    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('Unerlaubte oder nicht im Original enthaltene URL'))).toBe(true)
  })

  it('lehnt Engagement-Köder aus mattes-schreibe ab', () => {
    const md = `${buildArticle(70, 770).replace('Wort10', 'Lass das mal sacken.')}`
    const result = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount)

    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('Engagement-Köder'))).toBe(true)
  })
})

describe('buildLeitartikelSystemInstruction — Variante mattes', () => {
  it('enthält die mattes-schreibe Regeln für Sarkasmus, Zynismus und Stil-Disziplin', () => {
    const mattesPrompt = buildLeitartikelSystemInstruction('mattes')
    const standardPrompt = buildLeitartikelSystemInstruction('standard')

    expect(mattesPrompt).not.toBe(standardPrompt)
    expect(mattesPrompt).toMatch(/sarkastischer/i)
    expect(mattesPrompt).toMatch(/zynischer/i)
    expect(mattesPrompt).toMatch(/analytisch brillant/i)
    expect(mattesPrompt).toMatch(/verkürzungen/i)
    expect(mattesPrompt).toMatch(/klammern/i)
    expect(mattesPrompt).toMatch(/keine gedankenstriche/i)
    expect(mattesPrompt).toMatch(/negations-reframes/i)
    expect(mattesPrompt).toMatch(/keine zitate als substantive oder grammatische subjekte/i)
    expect(mattesPrompt).not.toMatch(/ehrliche seitenhiebe/i)
    expect(mattesPrompt).not.toMatch(/ehrliche unsicherheit/i)
    expect(mattesPrompt).not.toMatch(/\(überraschenderweise ohne pressemitteilung/i)
  })
})

describe('validateLeitartikelMarkdown — De-Slopping für Variante mattes', () => {
  const originalWordCount = 1000
  const requiredUrls = ['https://venturebeat.com/example']

  it.each([
    'ehrlich',
    'ehrlicherweise',
    'offen gesagt',
    'tatsächlich',
    'buchstäblich',
    'ironischerweise',
    'überraschenderweise',
    'Paradigmenwechsel',
    'Fakt ist',
  ])('lehnt LLM-Krücke „%s“ bei mattes ab, lässt standard rückwärtskompatibel', (banned) => {
    const md = buildArticle(70, 770).replace('Wort10', banned)
    const mattesRes = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount, 'mattes')
    expect(mattesRes.ok).toBe(false)
    expect(mattesRes.errors.some((e) => e.includes('Verbotenes Muster'))).toBe(true)

    const standardRes = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount, 'standard')
    expect(standardRes.ok).toBe(true)
  })

  it.each([
    'Das „Wir prüfen das“ reicht nicht.',
    'Ein „Vertraut uns“ kostet Milliarden.',
    'Sein „Safety first“ klingt hohl.',
    'Mit einem „Wir schauen mal“ speist Google Entwickler ab.',
    '„Wir sind anders“ hält keine sechs Monate.',
    '„Mehr Effizienz“ heißt im Konzern weniger Köpfe.',
  ])('erkennt substantiviertes Zitat oder Zitat als Subjekt: %s', (sentence) => {
    expect(findNominalizedOrSubjectQuotes(sentence).length).toBeGreaterThan(0)
    const md = buildArticle(70, 760).replace('Wort9 Wort10', `Wort9. ${sentence}`)
    const res = validateLeitartikelMarkdown(md, 1, requiredUrls, originalWordCount, 'mattes')
    expect(res.ok).toBe(false)
    expect(res.errors.some((e) => e.includes('Zitat als Substantiv oder Satzsubjekt'))).toBe(true)
  })

  it.each([
    '„Wir prüfen den Vorfall“, sagte der Finanzchef.',
    'Das „Buy“-Rating bleibt bestehen.',
    'Die „Financial Times“ berichtet über den Deal.',
    'Er nannte es eine „Scheißshow“.',
    'Das trifft ein „falsches Ziel“ im Markt.',
    'Er baut ein „schlechtes Modell“ nach.',
    'Google meldete eine „unautorisierte Exfiltration“ aus dem Testsystem.',
    'Das „Ich“ im Text.',
  ])('erlaubt legitime Zitate, Bindestrich-Komposita und Mediennamen: %s', (sentence) => {
    expect(findNominalizedOrSubjectQuotes(sentence)).toEqual([])
  })
})

describe('buildAnthropicMessageParams — Sampling-Kompatibilität', () => {
  it('lässt temperature bei claude-opus-4-8 weg und deaktiviert thinking', () => {
    const params = buildAnthropicMessageParams('claude-opus-4-8', 'sys', 'user', 0.65)
    expect('temperature' in params).toBe(false)
    expect(params.thinking).toEqual({ type: 'disabled' })
    expect(params.output_config).toBeUndefined()
    expect(params.model).toBe('claude-opus-4-8')
  })

  it('setzt output_config.effort=low bei claude-opus-5-5 ohne thinking und temperature', () => {
    const params = buildAnthropicMessageParams('claude-opus-5-5', 'sys', 'user', 0.65)
    expect('temperature' in params).toBe(false)
    expect('thinking' in params).toBe(false)
    expect(params.output_config).toEqual({ effort: 'low' })
    expect(params.model).toBe('claude-opus-5-5')
  })

  it('lässt temperature bei claude-opus-5 weg', () => {
    const params = buildAnthropicMessageParams('claude-opus-5', 'sys', 'user', 0.65)
    expect('temperature' in params).toBe(false)
    expect(params.thinking).toEqual({ type: 'disabled' })
    expect(params.model).toBe('claude-opus-5')
  })

  it('setzt temperature und thinking=disabled bei claude-sonnet-4-6 weiterhin', () => {
    const params = buildAnthropicMessageParams('claude-sonnet-4-6', 'sys', 'user', 0.65)
    expect(params.temperature).toBe(0.65)
    expect(params.thinking).toEqual({ type: 'disabled' })
    expect(params.model).toBe('claude-sonnet-4-6')
  })
})
