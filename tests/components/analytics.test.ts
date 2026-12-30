// @vitest-environment jsdom
/**
 * Der Umami-Tracker darf erst geladen werden, wenn sein Filter auf window
 * steht: Er sucht ihn bei jedem Versand und schickt sonst die volle Adresse.
 * next/script ist ersetzt und hält fest, ob der Filter beim Rendern schon da
 * war. Als .ts mit createElement, weil vitest nur tests/**\/*.test.ts einsammelt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const seen = vi.hoisted(() => ({
  path: '/de',
  scripts: [] as { filterReady: boolean; props: Record<string, unknown> }[],
}))

vi.mock('next/navigation', () => ({ usePathname: () => seen.path }))
vi.mock('next/script', () => ({
  default: (props: Record<string, unknown>) => {
    const name = String(props['data-before-send'])
    const filter = (window as unknown as Record<string, unknown>)[name]
    seen.scripts.push({ filterReady: typeof filter === 'function', props })
    return null
  },
}))

import { Analytics } from '@/components/analytics'
import { UMAMI_BEFORE_SEND } from '@/lib/analytics/umami-filter'
import { ANALYTICS_OPTOUT_KEY } from '@/lib/consent'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let container: HTMLDivElement | null = null

function mount(path: string) {
  seen.path = path
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root!.render(h(Analytics)))
}

beforeEach(() => {
  seen.scripts.length = 0
  delete (window as unknown as Record<string, unknown>)[UMAMI_BEFORE_SEND]
  window.localStorage.clear()
  vi.stubEnv('NEXT_PUBLIC_UMAMI_WEBSITE_ID', '00000000-0000-4000-8000-000000000000')
})

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
  vi.unstubAllEnvs()
})

describe('Analytics', () => {
  it('lädt den Tracker erst, wenn der Filter auf window steht, und nennt ihn dem Tracker', () => {
    mount('/de/posts/beispiel')

    expect(seen.scripts.length).toBeGreaterThan(0)
    for (const script of seen.scripts) {
      expect(script.filterReady).toBe(true)
      expect(script.props).toMatchObject({ src: '/u/script.js', 'data-before-send': UMAMI_BEFORE_SEND })
    }
  })

  it.each(['/admin/agents', '/login'])('lädt auf %s nichts', path => {
    mount(path)
    expect(seen.scripts).toEqual([])
  })

  it('lädt nach einem Widerspruch nichts', () => {
    window.localStorage.setItem(ANALYTICS_OPTOUT_KEY, '1')
    mount('/de')
    expect(seen.scripts).toEqual([])
  })
})
