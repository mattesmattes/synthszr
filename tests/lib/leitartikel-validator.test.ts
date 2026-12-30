import { describe, expect, it } from 'vitest'
import {
  buildLeitartikelSystemInstruction,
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
  })
})
