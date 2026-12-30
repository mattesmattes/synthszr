import { describe, expect, it } from 'vitest'
import { isLeitartikelMattesPost, isLeitartikelPost } from '@/components/admin/posts/helpers'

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

  it('erkennt AI-Leitartikel strukturell (>= 2 H2 ohne Synthszr Take), auch ohne ID/Slug/Titel', () => {
    const empty = new Set<string>()
    const leitartikelDoc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Erstes Thema' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Einordnung ohne Take-Marker.' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Zweites Thema' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Noch mehr Analyse.' }] },
      ],
    }
    const regularDoc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Erstes Thema' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Synthszr Take: Kurze Einschätzung.' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Zweites Thema' }] },
      ],
    }

    expect(
      isLeitartikelPost(
        { id: 'x', slug: 'umbenannt', title: 'Neuer Titel', source: 'ai', content: leitartikelDoc },
        empty,
      ),
    ).toBe(true)

    expect(
      isLeitartikelPost(
        { id: 'y', slug: 'umbenannt', title: 'Neuer Titel', source: 'ai', content: regularDoc },
        empty,
      ),
    ).toBe(false)

    expect(
      isLeitartikelPost(
        { id: 'z', slug: 'umbenannt', title: 'Neuer Titel', source: 'manual', content: leitartikelDoc },
        empty,
      ),
    ).toBe(false)
  })
})

describe('isLeitartikelMattesPost & Abgrenzung zu Standard-Leitartikel', () => {
  const leitartikelLikeDoc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Erstes Thema' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Sarkastische Einordnung ohne Take-Marker.' }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Zweites Thema' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Trockene Analyse.' }] },
    ],
  }

  it('erkennt Leitartikel-Mattes per ID-Set, Slug und Titel', () => {
    const mattesIds = new Set(['mattes-uuid'])
    expect(isLeitartikelMattesPost({ id: 'mattes-uuid', slug: 'umbenannt', title: 'Ohne Suffix' }, mattesIds)).toBe(true)
    expect(isLeitartikelMattesPost({ id: 'a', slug: 'tag-leitartikel-mattes', title: 'Normal' }, new Set())).toBe(true)
    expect(isLeitartikelMattesPost({ id: 'b', slug: 'tag-leitartikel-mattes-2', title: 'Normal' }, new Set())).toBe(true)
    expect(isLeitartikelMattesPost({ id: 'c', slug: 'normal', title: 'Artikel (Leitartikel-Mattes)' }, new Set())).toBe(true)
    expect(isLeitartikelMattesPost({ id: 'd', slug: 'tag-leitartikel', title: 'Artikel (Leitartikel)' }, new Set())).toBe(false)
  })

  it('markiert strukturell Leitartikel-ähnliche Mattes-Beiträge nicht als Standard-Leitartikel', () => {
    const mattesIds = new Set(['mattes-uuid'])
    expect(
      isLeitartikelPost(
        { id: 'mattes-uuid', slug: 'umbenannt', title: 'Ohne Suffix', source: 'ai', content: leitartikelLikeDoc },
        new Set(),
        mattesIds,
      ),
    ).toBe(false)
    expect(
      isLeitartikelPost(
        { id: 'e', slug: 'tag-leitartikel-mattes', title: 'Artikel (Leitartikel-Mattes)', source: 'ai', content: leitartikelLikeDoc },
        new Set(),
        new Set(),
      ),
    ).toBe(false)
  })
})
