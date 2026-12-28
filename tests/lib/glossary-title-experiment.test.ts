import { describe, expect, it, vi } from 'vitest'
import { glossaryTitles } from '@/lib/glossary/title-experiment'
import pairs from '@/lib/glossary/title-pairs.json'

vi.mock('@/lib/glossary/detail', () => ({
  getGlossaryTerm: vi.fn(async () => ({
    canonicalName: 'Beispiel',
    summary: 'Unveränderte Beschreibung.',
    illustrationUrl: 'https://www.synthszr.com/example.png',
  })),
}))

describe('glossary title test', () => {
  it.each(['de', 'en'] as const)('assigns each %s path exactly once', locale => {
    const group = pairs[locale]
    expect(group).toHaveLength(locale === 'de' ? 71 : 92)
    expect(new Set(group.flat()).size).toBe(2 * group.length)
    for (const [control, legacy] of group) {
      const reference = glossaryTitles(locale, 'not-in-the-test', 'Name')
      expect(glossaryTitles(locale, control, 'Name')).toEqual(reference)
      expect(glossaryTitles(locale, legacy, 'Name')).toEqual({
        title: locale === 'de' ? 'Name — einfach erklärt | Synthszr Lexikon' : 'Name — explained | Synthszr Glossary',
        socialTitle: reference.title,
      })
    }
  })

  it('keeps the existing length boundary and never assigns another language by accident', () => {
    const name = 'a'.repeat(32)
    expect(glossaryTitles('de', 'other', name).title).toBe(`Was ist ${name}? Definition & Praxis | Synthszr`)
    expect(glossaryTitles('de', 'other', name + 'x').title).toBe(`${name}x: Definition & einfach erklärt | Synthszr`)
    expect(glossaryTitles('en', 'other', name + 'x').title).toBe(`${name}x: Definition & Guide | Synthszr`)
    expect(glossaryTitles('fr', pairs.en[0][1], 'AI').title).toBe('What is AI? Definition & Examples | Synthszr')
    expect(glossaryTitles('en', 'decision-model', 'AI').title).toBe('What is AI? Definition & Examples | Synthszr')
  })

  it.each(['de', 'en'] as const)('changes only the HTML title on %s detail pages', async lang => {
    const { generateMetadata } = await import('@/app/[lang]/glossary/[slug]/page')
    const slug = pairs[lang][0][1]
    const meta = await generateMetadata({ params: Promise.resolve({ lang, slug }) })
    const { title, socialTitle } = glossaryTitles(lang, slug, 'Beispiel')
    expect(meta.title).toBe(title)
    expect(meta.openGraph?.title).toBe(socialTitle)
    expect(meta.twitter?.title).toBe(socialTitle)
    expect(meta.description).toBe('Unveränderte Beschreibung.')
    expect(meta.alternates?.canonical).toMatch(new RegExp(`/${lang}/glossary/${slug}$`))
    expect(meta.alternates?.languages).toMatchObject({
      de: expect.stringContaining(`/de/glossary/${slug}`),
      en: expect.stringContaining(`/en/glossary/${slug}`),
    })
    expect(meta.robots).toBeUndefined()
  })
})
