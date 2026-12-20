import { describe, expect, it } from 'vitest'
import { isLeitartikelPost } from '@/components/admin/posts/helpers'

describe('isLeitartikelPost', () => {
  it('erkennt gespeicherte Leitartikel-IDs auch nach Umbenennen von Titel und Slug', () => {
    const ids = new Set(['37db21cb-c8c8-49d8-bfca-119793e7ab40'])
    expect(
      isLeitartikelPost(
        {
          id: '37db21cb-c8c8-49d8-bfca-119793e7ab40',
          slug: 'die-woche-der-realtime-modelle-von-openai-google-meta',
          title: 'Die Woche der Realtime-Modelle von OpenAI, Google & Meta',
        },
        ids,
      ),
    ).toBe(true)
  })

  it('greift per Slug-Fallback für -leitartikel und -leitartikel-N', () => {
    const empty = new Set<string>()
    expect(isLeitartikelPost({ id: 'a', slug: 'tag-leitartikel', title: 'Normal' }, empty)).toBe(true)
    expect(isLeitartikelPost({ id: 'b', slug: 'tag-leitartikel-2', title: 'Normal' }, empty)).toBe(true)
  })

  it('greift per Titel-Fallback für (Leitartikel)', () => {
    const empty = new Set<string>()
    expect(isLeitartikelPost({ id: 'c', slug: 'normal-slug', title: 'Artikel (Leitartikel)' }, empty)).toBe(true)
  })

  it('liefert false für reguläre Artikel außerhalb des ID-Sets', () => {
    const ids = new Set(['other-id'])
    expect(
      isLeitartikelPost(
        {
          id: 'normal-id',
          slug: 'die-woche-der-realtime-modelle-von-openai-google-und-meta',
          title: 'Die Woche der Realtime-Modelle von OpenAI, Google und Meta',
        },
        ids,
      ),
    ).toBe(false)
  })
})
