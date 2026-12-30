import { describe, it, expect, vi } from 'vitest'
import {
  assignManualToStories,
  assignManualToStoriesLexical,
  attachManualToStories,
} from '@/lib/claude/bundle-attach'
import { computeBundleUnits } from '@/lib/claude/ghostwriter-pipeline'
import { toPipelineItem } from '@/lib/claude/queue-article'

/**
 * Handmarkierte Meldungen wandern in die passende Techmeme-Story
 * (Betreiber-Vorgabe 2026-09-30, Fix 2026-12-30).
 *
 * - Bei genau EINER aktiven Techmeme-Story desselben Labels werden alle
 *   Handmarkierungen sofort und ohne Embedding-Aufruf zugeordnet.
 * - Bei zwei oder mehr Stories desselben Labels greifen Embeddings und bei
 *   Ausfall (z. B. HTTP 402/503) ein deterministischer lexikalischer Fallback.
 */
type Zeile = { id: string; title: string; content: string | null; bundle_type: string | null; metadata: Record<string, unknown> | null }

const zeile = (id: string, bundle_type: string | null, story?: string, title = `Titel ${id}`, content = `Inhalt ${id}`): Zeile => ({
  id,
  title,
  content,
  bundle_type,
  metadata: story ? { techmeme_story: story } : null,
})

describe('assignManualToStories', () => {
  // Einheitsvektoren: gleiche Richtung = Ähnlichkeit 1, orthogonal = 0.
  const A = [1, 0, 0]
  const B = [0, 1, 0]
  const C = [0, 0, 1]
  const nahB = [0.1, 0.99, 0] // cos zu B ≈ 0.995

  it('hängt eine handmarkierte Meldung an die ähnlichste Story desselben Labels', () => {
    const items = [zeile('a1', 'topic', 'story-a'), zeile('b1', 'topic', 'story-b'), zeile('hand', 'topic')]
    const out = assignManualToStories(items, [A, B, nahB], 0.8)
    expect(out.find((i) => i.id === 'hand')?.metadata).toEqual({ techmeme_story: 'story-b' })
  })

  it('lässt die Meldung ohne Story, wenn keine Story die Schwelle erreicht', () => {
    const items = [zeile('a1', 'topic', 'story-a'), zeile('hand', 'topic')]
    const out = assignManualToStories(items, [A, C], 0.8)
    expect(out.find((i) => i.id === 'hand')?.metadata).toBeNull()
  })

  it('vergleicht nur mit Stories DESSELBEN Labels', () => {
    const items = [zeile('t1', 'topic', 'story-t'), zeile('cover', 'cover_story')]
    const out = assignManualToStories(items, [A, A], 0.8)
    expect(out.find((i) => i.id === 'cover')?.metadata).toBeNull()
  })

  it('nimmt bei mehreren passenden Stories die ähnlichste', () => {
    const fastA = [0.9, 0.44, 0] // cos zu A ≈ 0.90, zu B ≈ 0.44
    const items = [zeile('a1', 'topic', 'story-a'), zeile('b1', 'topic', 'story-b'), zeile('hand', 'topic')]
    const out = assignManualToStories(items, [A, B, fastA], 0.4)
    expect(out.find((i) => i.id === 'hand')?.metadata?.techmeme_story).toBe('story-a')
  })

  it('misst gegen die ähnlichste Quelle einer Story, nicht gegen die erste', () => {
    const items = [zeile('a1', 'topic', 'story-a'), zeile('a2', 'topic', 'story-a'), zeile('hand', 'topic')]
    const out = assignManualToStories(items, [C, B, nahB], 0.8)
    expect(out.find((i) => i.id === 'hand')?.metadata?.techmeme_story).toBe('story-a')
  })

  it('lässt Meldungen ohne Embedding, Einzelmeldungen und Techmeme-Quellen unverändert', () => {
    const items = [zeile('a1', 'topic', 'story-a'), zeile('hand', 'topic'), zeile('einzel', null)]
    const out = assignManualToStories(items, [A, [], A], 0.8)
    expect(out).toEqual(items)
  })

  it('verändert die Eingabe nicht', () => {
    const items = [zeile('b1', 'topic', 'story-b'), zeile('hand', 'topic')]
    assignManualToStories(items, [B, B], 0.8)
    expect(items[1].metadata).toBeNull()
  })
})

describe('assignManualToStoriesLexical', () => {
  it('ordnet per Schlüsselwort-Überlappung inklusive einfachem Plural-Abgleich zu', () => {
    const items = [
      zeile('g1', 'topic', 'google-gemini-hack', 'Hackers Steal Code from Google Gemini Models', 'Attackers stole code from Gemini models.'),
      zeile('m1', 'topic', 'meta-wang-comments', 'Meta AI chief apologises for leaked comments', 'Alexandr Wang spoke at a private event.'),
      zeile('fut', 'topic', undefined, "A hacker stole two of Google's AI models", 'Report on the stolen Google Gemini AI model.'),
    ]
    const out = assignManualToStoriesLexical(items)
    expect(out.find((i) => i.id === 'fut')?.metadata?.techmeme_story).toBe('google-gemini-hack')
  })

  it('lässt völlig fremde Themen ohne gemeinsame Schlüsselwörter unzugeordnet', () => {
    const items = [
      zeile('g1', 'topic', 'google-gemini-hack', 'Hackers Steal Code from Google Gemini Models', 'Attackers stole code.'),
      zeile('m1', 'topic', 'meta-wang-comments', 'Meta AI chief apologises for leaked comments', 'Alexandr Wang spoke.'),
      zeile('other', 'topic', undefined, 'Quantum battery breakthrough in Tokyo', 'Researchers built a ceramic cell.'),
    ]
    const out = assignManualToStoriesLexical(items)
    expect(out.find((i) => i.id === 'other')?.metadata).toBeNull()
  })
})

describe('attachManualToStories', () => {
  it('ruft keine Embeddings ab, wenn es keine Handmarkierung neben einer Story gibt', async () => {
    const embed = vi.fn()
    const items = [zeile('a1', 'topic', 'story-a'), zeile('b1', 'topic', 'story-b'), zeile('einzel', null)]
    expect(await attachManualToStories(items, { embed })).toEqual(items)
    expect(embed).not.toHaveBeenCalled()
  })

  it('ruft keine Embeddings ab, wenn das Label der Handmarkierung keine Story hat', async () => {
    const embed = vi.fn()
    const items = [zeile('a1', 'topic', 'story-a'), zeile('cover', 'cover_story')]
    expect(await attachManualToStories(items, { embed })).toEqual(items)
    expect(embed).not.toHaveBeenCalled()
  })

  it('ruft keine Embeddings ab fuer long_read/cover_story/deep_dive/recap auch mit techmeme_story', async () => {
    const embed = vi.fn()
    const items = [
      zeile('l1', 'long_read', 'story-a'),
      zeile('l2', 'long_read'),
      zeile('c1', 'cover_story', 'story-b'),
      zeile('c2', 'cover_story'),
      zeile('d1', 'deep_dive', 'story-c'),
      zeile('d2', 'deep_dive'),
      zeile('r1', 'recap', 'story-d'),
      zeile('r2', 'recap'),
    ]
    const out = await attachManualToStories(items, { embed })
    expect(embed).not.toHaveBeenCalled()
    expect(out).toEqual(items)
  })

  it('hängt bei genau einer aktiven Story desselben Labels bedingungslos und ohne Embedding-Aufruf an (Prod-Fall 2026-12-30)', async () => {
    const embed = vi.fn()
    const googleStory = 'google-says-an-attacker-used-a-flaw-involving-an-employee-credential'
    const items = [
      zeile('fut', 'topic', undefined, "A hacker stole two of Google's AI models", 'Futurism summary.'),
      zeile('g1', 'topic', googleStory, 'Unauthorized exfiltration from a testing environment', 'Google blog.'),
      zeile('g2', 'topic', googleStory, 'Hackers Steal Code from Google Gemini Models', 'The Information.'),
      zeile('g3', 'topic', googleStory, 'Runtime: Google models stolen', 'The Stack.'),
    ]
    const out = await attachManualToStories(items, { embed })
    expect(embed).not.toHaveBeenCalled()
    expect(out.find((i) => i.id === 'fut')?.metadata?.techmeme_story).toBe(googleStory)

    const units = computeBundleUnits(out.map((r) => toPipelineItem({
      ...r,
      bundle_type: 'topic',
      source_display_name: 'Quelle',
      source_url: `https://example.com/${r.id}`,
      source_identifier: 'example.com',
    })))
    expect(units).toHaveLength(1)
    expect(units.map((u) => u.indices)).toEqual([[1, 2, 3, 4]])
  })

  it('bettet bei mehreren Stories nur die gelabelten Meldungen ein und hängt die passende an', async () => {
    const embed = vi.fn(async (texts: string[]) => texts.map((t) => (t.includes('hand') || t.includes('b1') ? [0, 1] : [1, 0])))
    const items = [zeile('a1', 'topic', 'story-a'), zeile('b1', 'topic', 'story-b'), zeile('einzel', null), zeile('hand', 'topic')]
    const out = await attachManualToStories(items, { embed })
    expect(embed).toHaveBeenCalledTimes(1)
    expect((embed.mock.calls[0][0] as string[]).length).toBe(3) // a1, b1, hand — nicht die Einzelmeldung
    expect(out.find((i) => i.id === 'hand')?.metadata?.techmeme_story).toBe('story-b')
    expect(out.map((i) => i.id)).toEqual(['a1', 'b1', 'einzel', 'hand']) // Reihenfolge bleibt
  })

  it('nutzt bei mehreren Stories den lexikalischen Fallback, wenn Embeddings fehlschlagen (Gemini 402/503)', async () => {
    const embed = vi.fn(async () => { throw new Error('Gemini 402 prepayment credits depleted') })
    const items = [
      zeile('g1', 'topic', 'google-gemini-hack', 'Hackers Steal Code from Google Gemini Models', 'Attackers breached a testing environment.'),
      zeile('m1', 'topic', 'meta-wang-comments', 'Meta AI chief apologises for leaked comments', 'Alexandr Wang apologized.'),
      zeile('fut', 'topic', undefined, "A hacker stole two of Google's AI models", 'Report on stolen Google Gemini models.'),
    ]
    const out = await attachManualToStories(items, { embed })
    expect(out.find((i) => i.id === 'fut')?.metadata?.techmeme_story).toBe('google-gemini-hack')
    const units = computeBundleUnits(out.map((r) => toPipelineItem({
      ...r,
      bundle_type: 'topic',
      source_display_name: 'Quelle',
      source_url: `https://example.com/${r.id}`,
      source_identifier: 'example.com',
    })))
    expect(units).toHaveLength(2)
  })

  it('lässt eine unpassende Handmarkierung bei mehreren Stories und fehlgeschlagenen Embeddings unverändert', async () => {
    const embed = vi.fn(async () => { throw new Error('Gemini 503') })
    const items = [
      zeile('g1', 'topic', 'google-gemini-hack', 'Hackers Steal Code from Google Gemini Models', 'Attackers breached Google.'),
      zeile('m1', 'topic', 'meta-wang-comments', 'Meta AI chief apologises for leaked comments', 'Alexandr Wang apologized.'),
      zeile('unrelated', 'topic', undefined, 'Solar fusion plant opens in Bavaria', 'Energy researchers celebrated.'),
    ]
    const out = await attachManualToStories(items, { embed })
    expect(out).toEqual(items)
  })

  it('nutzt den lexikalischen Fallback auch dann, wenn Embeddings nur leere Vektoren liefern', async () => {
    const embed = vi.fn(async (texts: string[]) => texts.map(() => []))
    const items = [
      zeile('g1', 'topic', 'google-gemini-hack', 'Hackers Steal Code from Google Gemini Models', 'Attackers breached Google.'),
      zeile('m1', 'topic', 'meta-wang-comments', 'Meta AI chief apologises for leaked comments', 'Alexandr Wang apologized.'),
      zeile('fut', 'topic', undefined, "A hacker stole two of Google's AI models", 'Report on stolen Google Gemini models.'),
    ]
    const out = await attachManualToStories(items, { embed })
    expect(out.find((i) => i.id === 'fut')?.metadata?.techmeme_story).toBe('google-gemini-hack')
  })
})

describe('Abschnitte nach der Zuordnung (Prod-Fälle 2026-09-28, 2026-09-30 und 2026-12-30)', () => {
  const row = (id: string, story?: string, bundle_type: 'topic' | 'recap' = 'topic', title = `Titel ${id}`) => ({
    id, title, content: 'Inhalt', source_display_name: 'Quelle',
    source_url: `https://example.com/${id}`, source_identifier: 'example.com',
    bundle_type, metadata: story ? { techmeme_story: story } : null,
  })

  it('macht aus fünf Techmeme-Stories fünf Abschnitte', () => {
    const stories = ['openai-astra', 'anthropic-ipo', 'instinct', 'sonnet-5-5', 'amd-world-labs']
    const items = stories.flatMap((s) => [row(`${s}-1`, s), row(`${s}-2`, s)])
    expect(computeBundleUnits(items.map(toPipelineItem))).toHaveLength(5)
  })

  it('führt die zugeordnete Handmarkierung im Abschnitt ihrer Story', async () => {
    const items = [row('ap', 'openai-agents'), row('decoder', 'openai-agents'), row('info', 'china-nvidia'), row('evans')]
    const embed = async (texts: string[]) => texts.map((t) => (t.includes('info') ? [0, 1] : [1, 0]))
    const zugeordnet = await attachManualToStories(items, { embed })
    const units = computeBundleUnits(zugeordnet.map(toPipelineItem))
    expect(units.map((u) => u.indices)).toEqual([[1, 2, 4], [3]])
  })

  it('bündelt mehrere Nachlese-Einträge (mit und ohne Techmeme-Story) zu genau einem recap-Abschnitt', () => {
    const items = [
      row('r1', undefined, 'recap', 'OpenAI out-Appled Apple'),
      row('r2', 'story-a', 'recap', 'Second recap item'),
      row('r3', 'story-b', 'recap', 'Third recap item'),
    ]
    const units = computeBundleUnits(items.map(toPipelineItem))
    expect(units).toHaveLength(1)
    expect(units[0].bundleType).toBe('recap')
    expect(units[0].indices).toEqual([1, 2, 3])
  })
})
