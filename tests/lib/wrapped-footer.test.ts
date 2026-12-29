// @vitest-environment jsdom
/**
 * Footer am Ende von /wrapped. Die Seite ist statisch und ohne React, der
 * Footer der Website ist dort nachgebaut. Diese Tests lesen beide Fassungen und
 * schlagen an, sobald eine davon allein geändert wird.
 */
import { readdirSync, readFileSync } from 'node:fs'
import postcss, { type AtRule } from 'postcss'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SiteFooter } from '@/components/site-footer'

vi.mock('@/lib/i18n/get-translations', () => ({ getTranslations: async () => ({ 'nav.glossary': 'Glossary' }) }))
// Den Jahresrückblick gibt es nur auf Englisch, die Sprachauswahl entfällt dort.
vi.mock('@/components/language-switcher', () => ({ LanguageSwitcher: () => null }))

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const page = parse(readFileSync('public/wrapped/index.html', 'utf8'))
const website = async () => parse(renderToStaticMarkup(await SiteFooter({ locale: 'en', showNewsletter: false })))

const links = (root: ParentNode) =>
  [...root.querySelectorAll('footer a')].map((a) => ({
    name: a.getAttribute('aria-label') ?? a.textContent?.trim(),
    href: a.getAttribute('href'),
    target: a.getAttribute('target'),
    rel: a.getAttribute('rel'),
  }))

/** Deklarationen eines Selektors, ohne oder in genau dieser Media-Query. */
function declarations(file: string, selector: string, media?: string) {
  const found: Record<string, string> = {}
  postcss.parse(readFileSync(file, 'utf8')).walkRules((rule) => {
    const parent = rule.parent as AtRule | undefined
    const query = parent?.type === 'atrule' ? parent.params : undefined
    if (query !== media || !rule.selectors.includes(selector)) return
    rule.walkDecls((decl) => {
      found[decl.prop] = decl.value
    })
  })
  return found
}

describe('wrapped-footer', () => {
  it('steht nach dem Inhalt, damit der Musikschalter ihn nicht verdeckt', () => {
    expect(page.querySelectorAll('footer')).toHaveLength(1)
    expect(page.querySelector('main')!.nextElementSibling?.tagName).toBe('FOOTER')
    expect(page.querySelector('main .sw-dock')).not.toBeNull()
  })

  it('hat dieselben Links wie der Footer der Website, in derselben Reihenfolge', async () => {
    const theirs = links(await website())
    expect(theirs).toHaveLength(13)
    expect(links(page)).toEqual(theirs)
  })

  it('zeigt dieselben Marken in derselben Größe', async () => {
    const theirs = [...(await website()).querySelectorAll('footer [aria-hidden]')].map((el) => {
      const style = el.getAttribute('style')!
      return [/mask-image:url\(([^)]+)\)/.exec(style)![1], /height:calc\((\d+px)/.exec(style)![1], /width:calc\((\d+px)/.exec(style)![1]]
    })
    const mine = [...page.querySelectorAll('footer [aria-hidden]')].map((el) => {
      const style = el.getAttribute('style')!
      return [/--logo:\s*url\(([^)]+)\)/.exec(style)![1], /--h:\s*(\d+px)/.exec(style)![1], /--w:\s*(\d+px)/.exec(style)![1]]
    })
    expect(theirs).toHaveLength(4)
    expect(mine).toEqual(theirs)
  })

  it('ordnet die Marken wie die Website an: eine Reihe, bis 559 px das 2×2-Raster', () => {
    expect(page.querySelector('footer .sw-brands')!.children).toHaveLength(4)
    const phone = '(max-width: 559px)'
    for (const [part, media] of [['', undefined], ['', phone], [' > *', phone], [' > a', phone], ['::before', phone], ['::after', phone]] as const) {
      const theirs = declarations('app/globals.css', `.footer-brands${part}`, media)
      expect(Object.keys(theirs), part).not.toHaveLength(0)
      expect(declarations('public/wrapped/style.css', `.sw-brands${part}`, media), part).toMatchObject(theirs)
    }
  })

  it('teilt und schrumpft den Code-Crash-Schalter wie die Website', async () => {
    const theirs = (await website()).querySelector('.footer-brands > span')!
    const [left, right] = [...theirs.querySelectorAll('a')].map((a) => Number(/w-\[(\d+)%\]/.exec(a.className)![1]))
    const css = (selector: string, media?: string) => declarations('public/wrapped/style.css', selector, media)
    expect(css('.sw-switch a').inset).toBe(`0 ${100 - left}% 0 0`)
    expect(css('.sw-switch a:last-child').inset).toBe(`0 0 0 ${100 - right}%`)
    const scale = /max-width:359px\)\]:\[--mark-scale:([\d.]+)\]/.exec(theirs.className)![1]
    expect(css('.sw-switch', '(max-width: 359px)')).toEqual({ '--mark-scale': scale })
  })

  it('teilt keine Klasse mit den Grafiken, sonst verformen seine Regeln deren 3D-Aufbau', () => {
    const scripts = readdirSync('public/wrapped').filter((file) => file.endsWith('.js')).map((file) => readFileSync(`public/wrapped/${file}`, 'utf8')).join('\n')
    const classes = new Set([...page.querySelectorAll('footer, footer *')].flatMap((el) => [...el.classList]))
    expect(classes.size).toBeGreaterThan(0)
    expect([...classes].filter((name) => scripts.includes(name))).toEqual([])
  })
})
