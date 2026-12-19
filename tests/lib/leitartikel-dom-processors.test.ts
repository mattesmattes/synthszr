import { afterEach, describe, expect, it, vi } from 'vitest'
import { JSDOM } from 'jsdom'

vi.mock('@/lib/email/email-badges', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/email/email-badges')>()
  return {
    ...actual,
    getChartProducts: vi.fn().mockResolvedValue([
      { name: 'Gemini', slug: 'gemini', rank: 2, trend: 'up' },
      { name: 'ChatGPT', slug: 'chatgpt', rank: 1, trend: 'down' },
      { name: 'Meta AI', slug: 'meta-ai', rank: 5, trend: 'flat' },
    ]),
  }
})

import { insertTakeBarometers } from '@/lib/tiptap/dom-processors/take-barometer'
import { appendProductVoteBlock, type ProductLinkData } from '@/lib/tiptap/dom-processors/product-links'
import { sectionsOf } from '@/lib/agents/feed'
import { generateChartPillsHtml } from '@/lib/email/email-badges'
import { generateEmailContentWithVotes } from '@/lib/email/tiptap-to-html'

type Globals = {
  document: unknown
  NodeFilter: unknown
  HTMLElement: unknown
  Element: unknown
  window: unknown
}
const g = globalThis as unknown as Globals
const orig: Globals = {
  document: g.document,
  NodeFilter: g.NodeFilter,
  HTMLElement: g.HTMLElement,
  Element: g.Element,
  window: g.window,
}

function setupContainer(html: string, pathname = '/de/posts/test-leitartikel'): HTMLElement {
  const dom = new JSDOM(`<div id="c">${html}</div>`, {
    url: `https://www.synthszr.com${pathname}`,
  })
  g.document = dom.window.document
  g.NodeFilter = dom.window.NodeFilter
  g.HTMLElement = dom.window.HTMLElement
  g.Element = dom.window.Element
  g.window = dom.window
  return dom.window.document.getElementById('c') as unknown as HTMLElement
}

const PRODUCTS: ProductLinkData = new Map([
  ['gemini', { displayName: 'Gemini', slug: 'gemini', score: 92, rank: 2, spark: [1, 2, 3], trend: 'up' }],
  ['chatgpt', { displayName: 'ChatGPT', slug: 'chatgpt', score: 95, rank: 1, spark: [3, 2, 1], trend: 'down' }],
  ['meta ai', { displayName: 'Meta AI', slug: 'meta-ai', score: 80, rank: 5, spark: [2, 2, 2], trend: 'flat' }],
])

const LEITARTIKEL_HTML = `
  <p>Einleitungsabsatz ohne H2 und mit Gemini-Erwähnung.</p>
  <h2 data-queue-item-id="q1">Googles Gemini baut die API um</h2>
  <p>Erster Absatz mit Meta AI Details.</p>
  <p>Zweiter und letzter Absatz der ersten Sektion.</p>
  <h2 data-queue-item-id="q2">OpenAI öffnet Echtzeit-Sprache</h2>
  <p>ChatGPT bekommt neue Audio-Funktionen.</p>
`

afterEach(() => {
  Object.assign(g, orig)
})

describe('Leitartikel — insertTakeBarometers', () => {
  it('lässt den Intro-Absatz frei und setzt Barometer + Kommentar-Slot ans Ende jeder H2-Sektion', () => {
    const c = setupContainer(LEITARTIKEL_HTML)
    const r = insertTakeBarometers(c)

    const paras = Array.from(c.querySelectorAll('p'))
    // Intro bleibt frei
    expect(paras[0].querySelector('[data-take-barometer]')).toBeNull()
    // Erster Absatz der ersten Sektion bleibt frei
    expect(paras[1].querySelector('[data-take-barometer]')).toBeNull()
    // Letzter Absatz Sektion 1 bekommt q1
    expect(paras[2].querySelector('[data-take-barometer]')?.getAttribute('data-take-barometer')).toBe('q1')
    // Einziger Absatz Sektion 2 bekommt q2
    expect(paras[3].querySelector('[data-take-barometer]')?.getAttribute('data-take-barometer')).toBe('q2')

    expect(r.barometers.map((b) => b.anchor)).toEqual(['q1', 'q2'])
    expect(r.sectionComments.map((s) => s.anchor)).toEqual(['q1', 'q2'])
    expect(c.querySelectorAll('.section-comments-slot')).toHaveLength(2)
  })

  it('bleibt bei Mehrfachaufruf idempotent', () => {
    const c = setupContainer(LEITARTIKEL_HTML)
    insertTakeBarometers(c)
    const r2 = insertTakeBarometers(c)

    expect(c.querySelectorAll('[data-take-barometer]')).toHaveLength(2)
    expect(c.querySelectorAll('.section-comments-slot')).toHaveLength(2)
    expect(r2.barometers.map((b) => b.anchor)).toEqual(['q1', 'q2'])
  })
})

describe('Leitartikel — appendProductVoteBlock (Prototyp-Chart-Pills)', () => {
  it('hängt Prototyp-Chart-Pills ohne "Synthszr Charts:"-Präfix an den letzten Absatz jeder H2-Sektion', () => {
    const c = setupContainer(LEITARTIKEL_HTML)
    insertTakeBarometers(c)
    appendProductVoteBlock(c, PRODUCTS)

    const paras = Array.from(c.querySelectorAll('p'))
    expect(paras[0].querySelector('.synthszr-chart-pills-inline')).toBeNull()
    expect(paras[1].querySelector('.synthszr-chart-pills-inline')).toBeNull()

    // Sektion 1 erkennt Gemini (aus H2) und Meta AI (aus erstem <p>)
    const sec1Pills = Array.from(paras[2].querySelectorAll('.synthszr-chart-pill'))
    expect(sec1Pills).toHaveLength(2)
    expect(paras[2].textContent).not.toContain('Synthszr Charts:')

    const geminiPill = sec1Pills.find((el) => el.getAttribute('href') === '/de/rankings/gemini')!
    expect(geminiPill).toBeTruthy()
    expect(geminiPill.getAttribute('data-trend')).toBe('up')
    expect(geminiPill.textContent).toContain('Gemini')
    expect(geminiPill.textContent).toContain('↑')

    const metaPill = sec1Pills.find((el) => el.getAttribute('href') === '/de/rankings/meta-ai')!
    expect(metaPill).toBeTruthy()
    expect(metaPill.getAttribute('data-trend')).toBe('flat')
    expect(metaPill.textContent).toContain('Meta AI')
    expect(metaPill.textContent).toContain('→')

    // Sektion 2 erkennt ChatGPT (trend down)
    const sec2Pills = Array.from(paras[3].querySelectorAll('.synthszr-chart-pill'))
    expect(sec2Pills).toHaveLength(1)
    expect(sec2Pills[0].getAttribute('href')).toBe('/de/rankings/chatgpt')
    expect(sec2Pills[0].getAttribute('data-trend')).toBe('down')
    expect(sec2Pills[0].textContent).toContain('ChatGPT')
    expect(sec2Pills[0].textContent).toContain('↓')

    // Idempotent bei erneutem Aufruf
    appendProductVoteBlock(c, PRODUCTS)
    expect(paras[2].querySelectorAll('.synthszr-chart-pills-inline')).toHaveLength(1)
    expect(paras[3].querySelectorAll('.synthszr-chart-pills-inline')).toHaveLength(1)
  })

  it('hält die Reihenfolge [Barometer][Pills] auch ein, wenn insertTakeBarometers nach appendProductVoteBlock läuft', () => {
    const c = setupContainer(LEITARTIKEL_HTML)
    appendProductVoteBlock(c, PRODUCTS)
    insertTakeBarometers(c)

    const target = c.querySelectorAll('p')[2]
    const bar = target.querySelector(':scope > [data-take-barometer]')!
    const pills = target.querySelector(':scope > .synthszr-product-vote')!
    expect(bar).toBeTruthy()
    expect(pills).toBeTruthy()
    // Barometer muss im DOM VOR den Pills stehen
    expect(bar.compareDocumentPosition(pills) & 4 /* DOCUMENT_POSITION_FOLLOWING */).toBe(4)
  })
})

describe('Regression — klassische Posts und gemischte Posts', () => {
  it('behält bei klassischen Posts mit .mattes-synthese den "Synthszr Charts: "-Block', () => {
    const c = setupContainer(`
      <h2 data-queue-item-id="q1">News</h2>
      <p>Gemini bekommt ein Update.</p>
      <p><span class="mattes-synthese">Synthszr Take:</span> Starkes Signal.</p>
    `)
    appendProductVoteBlock(c, PRODUCTS)

    const takeP = c.querySelectorAll('p')[1]
    expect(takeP.textContent).toContain('Synthszr Charts: ')
    expect(takeP.querySelector('.synthszr-chart-pills-inline')).toBeNull()
    expect(takeP.querySelector('.synthszr-product-pill')).toBeTruthy()
  })

  it('löst bei gemischtem Post (1 Abschnitt ohne Take, 1 mit Take) keinen Leitartikel-Fallback aus', () => {
    const c = setupContainer(`
      <h2 data-queue-item-id="q1">Abschnitt ohne Take</h2>
      <p>Nur Bericht über Gemini.</p>
      <h2 data-queue-item-id="q2">Abschnitt mit Take</h2>
      <p>Bericht über ChatGPT.</p>
      <p>Synthszr Take: Einordnung.</p>
    `)
    const r = insertTakeBarometers(c)
    expect(r.barometers.map((b) => b.anchor)).toEqual(['q2'])
    expect(c.querySelectorAll('p')[0].querySelector('[data-take-barometer]')).toBeNull()
    expect(c.querySelectorAll('p')[2].querySelector('[data-take-barometer]')).toBeTruthy()

    appendProductVoteBlock(c, PRODUCTS)
    expect(c.querySelectorAll('p')[0].querySelector('.synthszr-chart-pills-inline')).toBeNull()
  })
})

describe('Agent-Feed — sectionsOf Parität für Leitartikel', () => {
  it('liefert dieselben Anker wie insertTakeBarometers für Leitartikel-Fixtures', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro ohne H2.' }] },
        { type: 'heading', attrs: { level: 2, queueItemId: 'q1' }, content: [{ type: 'text', text: 'Erste H2' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Absatz 1.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Absatz 2.' }] },
        { type: 'heading', attrs: { level: 2, queueItemId: 'q2' }, content: [{ type: 'text', text: 'Zweite H2' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Einzelabsatz.' }] },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'ID-lose H2' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Noch ein Absatz.' }] },
      ],
    }

    const c = setupContainer(LEITARTIKEL_HTML + `
      <h2 data-queue-item-id="">ID-lose H2</h2>
      <p>Noch ein Absatz.</p>
    `)
    const domAnchors = insertTakeBarometers(c).barometers.map((b) => b.anchor)
    const feedSections = sectionsOf(doc)

    expect(feedSections.map((s) => s.sectionAnchor)).toEqual(domAnchors)
    expect(feedSections[0].report).toBe('Absatz 1.')
    expect(feedSections[0].take).toBe('Absatz 2.')
    expect(feedSections[1].report).toBe('Einzelabsatz.')
    expect(feedSections[1].take).toBe('Einzelabsatz.')
  })
})

describe('Newsletter — Prototyp-Chart-Pills & Leitartikel-Barometer', () => {
  it('generateChartPillsHtml rendert inline-gestylte Prototyp-Pills ohne "Synthszr Charts:"', () => {
    const html = generateChartPillsHtml(
      [
        { name: 'Gemini', slug: 'gemini', rank: 2, trend: 'up' },
        { name: 'ChatGPT', slug: 'chatgpt', rank: 1, trend: 'down' },
        { name: 'Meta AI', slug: 'meta-ai', rank: 5, trend: 'flat' },
      ],
      'https://www.synthszr.com',
      'de',
    )

    expect(html).not.toContain('Synthszr Charts:')
    expect(html).not.toContain('<br/>')
    expect(html).toContain('href="https://www.synthszr.com/rankings/gemini"')
    expect(html).toContain('background:rgba(57,255,20,0.18)')
    expect(html).toContain('#16a34a')
    expect(html).toContain('↑')
    expect(html).toContain('background:rgba(255,77,0,0.16)')
    expect(html).toContain('#dc2626')
    expect(html).toContain('↓')
    expect(html).toContain('background:rgba(0,255,255,0.22)')
    expect(html).toContain('#0891b2')
    expect(html).toContain('→')
  })

  it('generateEmailContentWithVotes setzt inline Vote-Links und Prototyp-Chart-Pills an den letzten Absatz jeder H2-Sektion', async () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro-Absatz mit Gemini.' }] },
        { type: 'heading', attrs: { level: 2, queueItemId: 'q1' }, content: [{ type: 'text', text: 'Googles Gemini Update' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Meta AI wird hier erwähnt.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Letzter Absatz Sektion eins.' }] },
        { type: 'heading', attrs: { level: 2, queueItemId: 'q2' }, content: [{ type: 'text', text: 'OpenAI Audio' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'ChatGPT spricht jetzt schneller.' }] },
      ],
    }

    const html = await generateEmailContentWithVotes(
      { content: doc, slug: 'mein-leitartikel' },
      'https://www.synthszr.com',
      undefined,
      'de',
    )

    // Intro bekommt keine Daumen
    const introBlock = html.split('<h2')[0]
    expect(introBlock).not.toContain('/api/newsletter-vote')

    // Beide Sektionen bekommen Daumen mit queueItemId
    expect(html).toContain('/api/newsletter-vote?v=agree&s=q1')
    expect(html).toContain('/api/newsletter-vote?v=disagree&s=q1')
    expect(html).toContain('/api/newsletter-vote?v=agree&s=q2')
    expect(html).toContain('/api/newsletter-vote?v=disagree&s=q2')

    // Prototyp-Chart-Pills ohne "Synthszr Charts:"-Präfix, inline nach den Daumen
    expect(html).not.toContain('Synthszr Charts:')
    expect(html).toContain('rgba(57,255,20,0.18)')
    expect(html).toContain('rgba(0,255,255,0.22)')
    expect(html).toContain('rgba(255,77,0,0.16)')

    const sec1End = html.slice(html.indexOf('Letzter Absatz Sektion eins.'))
    const thumbsIdx = sec1End.indexOf('👍')
    const pillIdx = sec1End.indexOf('rgba(57,255,20,0.18)')
    const closePIdx = sec1End.indexOf('</p>')
    expect(thumbsIdx).toBeGreaterThan(-1)
    expect(pillIdx).toBeGreaterThan(thumbsIdx)
    expect(closePIdx).toBeGreaterThan(pillIdx)
  })
})
