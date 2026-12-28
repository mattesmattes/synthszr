import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BloomLanguageSwitcherClient } from '@/components/bloom-language-switcher-client'
import { RangePills, pillWindow } from '@/components/range-pills'
import { SubscribeButton, type SubscribeStatus } from '@/components/subscribe-button'
import { SwipeNavigation } from '@/components/swipe-navigation'
import { SynthesisHandoff } from '@/components/synthesis-handoff'
import { expandFrom } from '@/lib/ui/expand-from'

vi.mock('next/navigation', () => ({
  usePathname: () => '/de',
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}))

describe('expandFrom', () => {
  const panel = { top: 73, right: 1000, bottom: 207, left: 330 }

  it('beginnt genau über dem Auslöser, wenn er hinter dem Fenster liegt', () => {
    expect(expandFrom({ top: 100, right: 760, bottom: 116, left: 710 }, panel))
      .toBe('inset(27px 240px 91px 380px round 999px)')
  })

  it('beginnt als Strich an der nächsten Kante, wenn der Auslöser außerhalb liegt', () => {
    expect(expandFrom({ top: 50, right: 760, bottom: 66, left: 710 }, panel))
      .toBe('inset(0px 240px 134px 380px round 999px)')
    expect(expandFrom({ top: 300, right: 1100, bottom: 316, left: 1050 }, panel))
      .toBe('inset(134px 0px 0px 670px round 999px)')
  })
})

describe('RangePills', () => {
  const options = [90, 30, 7].map((value) => ({ value, label: `${value} Tage` }))
  const render = (value: number) =>
    renderToStaticMarkup(createElement(RangePills<number>, { options, value, onChange: () => {} }))

  it('legt das Fenster über die aktive Spalte, schon im Server-HTML', () => {
    expect(pillWindow(0, 3)).toBe('inset(0 calc(2 * (100% + 4px) / 3) 0 calc(0 * (100% + 4px) / 3) round 999px)')
    expect(render(7)).toContain(pillWindow(2, 3))
  })

  it('meldet Hilfstechnik genau eine Auswahl, die zweite Lage ist versteckt', () => {
    const html = render(30)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-pressed="true"[^>]*>30 Tage/)
    expect(html).toContain('<div aria-hidden="true"')
  })
})

describe('SubscribeButton', () => {
  const render = (status: SubscribeStatus) =>
    renderToStaticMarkup(createElement(SubscribeButton, { status, className: '' }))
  /** Text der Lagen, die nicht versteckt sind: das ist der Name des Knopfs. */
  const visible = (html: string) =>
    [...html.matchAll(/<span class="(\[grid-area:1\/1\][^"]*)">(.*?)<\/span>(?=<span class="\[grid|<\/button>)/g)]
      .filter(([, classes]) => !/(^|\s)invisible(\s|$)/.test(classes))
      .map(([, , inner]) => inner.replace(/<[^>]+>/g, ''))

  it.each([
    ['idle', 'Subscribe'],
    ['loading', 'Sending...'],
    ['success', 'Done'],
    ['error', 'Subscribe'],
  ] as const)('zeigt bei %s nur „%s"', (status, label) => {
    expect(visible(render(status))).toEqual([label])
  })

  it('ist nach einem Fehler wieder bedienbar, während und nach dem Senden nicht', () => {
    expect(render('error')).not.toContain('disabled=""')
    expect(render('loading')).toContain('disabled=""')
    expect(render('success')).toContain('disabled=""')
  })
})

describe('SynthesisHandoff', () => {
  const render = (loading: boolean) =>
    renderToStaticMarkup(createElement(SynthesisHandoff, { loading, lead: 'summary' } as Parameters<typeof SynthesisHandoff>[0], 'Analyse'))

  it('zeigt erst den Platzhalter, dann den Inhalt', () => {
    expect(render(true)).not.toContain('Analyse')
    expect(render(true)).not.toContain('invisible')
    expect(render(false)).toContain('Analyse')
    expect(render(false)).toContain('invisible opacity-0')
  })

  it('hält den Inhalt auf Fensterbreite, auch bei sehr langen Quellenlinks', () => {
    expect(render(false)).toMatch(/^<div class="[^"]*\bgrid-cols-1\b/)
  })
})

it('Artikelseiten tragen keine Testanzeige der Wischnavigation mehr', () => {
  const html = renderToStaticMarkup(
    createElement(SwipeNavigation, { olderPostSlug: '/de/posts/x' } as Parameters<typeof SwipeNavigation>[0], 'Artikel'),
  )
  expect(html).toBe('<div style="min-height:100vh">Artikel</div>')
})

it('das Sprachmenü ist geschlossen im HTML, aber unsichtbar und als zugeklappt gemeldet', () => {
  const languages = [
    { code: 'de', name: 'German', native_name: 'Deutsch' },
    { code: 'en', name: 'English', native_name: 'English' },
  ] as unknown as Parameters<typeof BloomLanguageSwitcherClient>[0]['languages']
  const html = renderToStaticMarkup(createElement(BloomLanguageSwitcherClient, { currentLocale: 'de', languages }))

  expect(html).toContain('aria-expanded="false"')
  expect(html).toMatch(/id="language-menu" data-open="false" class="[^"]*\binvisible\b/)
})
