// @vitest-environment jsdom
/**
 * Firmentreffer der Suche: Premarket-Treffer öffnen das Premarket-Fenster,
 * börsennotierte das Stock-Fenster. Der fetch-Ersatz entscheidet mit der echten
 * Allowlist über 200 oder 404, damit der Test auch merkt, wenn das Fenster mit
 * einem Wert geöffnet wird, den /api/premarket/view ablehnt. Als .ts mit
 * createElement, weil vitest nur tests/**\/*.test.ts einsammelt.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { HomeSearch } from '@/components/home-search'
import { resolveAllowedPremarketQuery } from '@/lib/premarket/allowlist'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const COMPANIES = [
  { name: 'Anthropic', slug: 'Anthropic', type: 'premarket' },
  { name: 'Nvidia', slug: 'nvidia', type: 'public' },
]

// Platzhalter statt echter ISIN, so liefert ihn die Premarket-API für Anthropic.
const PLACEHOLDER_ISIN = 'FORGEAIANTHRO'

let root: Root | null = null
let container: HTMLDivElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
  vi.unstubAllGlobals()
})

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function answer(input: RequestInfo | URL): Response {
  const url = new URL(String(input), 'https://synthszr.com')
  switch (url.pathname) {
    case '/api/search':
      return json({ posts: [], companies: COMPANIES, products: [], glossary: [] })
    case '/api/premarket/batch-ratings':
      return json({ ok: true, ratings: [{ company: 'Anthropic', rating: 'SELL', isin: PLACEHOLDER_ISIN }] })
    case '/api/premarket/view': {
      const allowed = resolveAllowedPremarketQuery({
        search: url.searchParams.get('search') ?? undefined,
        isin: url.searchParams.get('isin') ?? undefined,
      })
      if (!allowed) return json({ ok: false, error: 'Kein Premarket-Instrument gefunden' }, 404)
      return json({
        ok: true,
        data: [{
          instrument: { isin: PLACEHOLDER_ISIN, name: allowed.search, symbol: null, currency: 'USD' },
          premarket: { id: 'p1', name: 'Forge AI' },
          latestPrice: null,
          synthesis: null,
        }],
      })
    }
    case '/api/stock-synthszr':
      return json({ ok: false, error: 'Unbekanntes Unternehmen' }, 400)
    default:
      return json({ ok: true, quotes: [] })
  }
}

async function searchAndOpen(company: string) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => answer(input))
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root!.render(h(HomeSearch, { locale: 'de' })))

  const input = container.querySelector('input')!
  act(() => {
    // Am React-Tracker vorbei setzen, sonst gilt der Wert als unverändert.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, company)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

  const hit = () => [...container!.querySelectorAll('li button')].find((b) => b.textContent?.includes(company))
  // Entprellung der Eingabe abwarten; je Runde ein eigenes act, weil React
  // Updates erst an dessen Ende anwendet.
  for (let i = 0; i < 100 && !hit(); i++) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  }
  expect(hit()).toBeDefined()
  await act(async () => { (hit() as HTMLButtonElement).click() })

  return {
    text: container.textContent ?? '',
    paths: fetchMock.mock.calls.map(([url]) => new URL(String(url), 'https://synthszr.com').pathname),
  }
}

describe('HomeSearch Firmentreffer', () => {
  it('öffnet für einen Premarket-Treffer das Premarket-Fenster mit Daten', async () => {
    const { text, paths } = await searchAndOpen('Anthropic')

    expect(text).toContain('Premarket-Synthszr')
    expect(text).toContain('Forge AI')
    expect(text).not.toContain('Kein Premarket-Instrument gefunden')
    expect(paths).not.toContain('/api/stock-synthszr')
  })

  it('öffnet für einen börsennotierten Treffer weiter das Stock-Fenster', async () => {
    const { text, paths } = await searchAndOpen('Nvidia')

    expect(text).toContain('Stock-Synthszr')
    expect(paths).toContain('/api/stock-synthszr')
    expect(paths).not.toContain('/api/premarket/view')
  })
})
