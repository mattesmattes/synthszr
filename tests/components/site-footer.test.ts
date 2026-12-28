import fs from 'node:fs'
import postcss, { type AtRule } from 'postcss'
import { Children, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { FooterBrands } from '@/components/footer-brands'
import { SiteFooter } from '@/components/site-footer'

vi.mock('@/lib/i18n/get-translations', () => ({ getTranslations: async () => ({ 'nav.glossary': 'Lexikon' }) }))
vi.mock('@/components/language-switcher', () => ({ LanguageSwitcher: () => null }))
vi.mock('@/components/newsletter', () => ({ Newsletter: () => null }))

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])

/** Deklarationen eines Selektors aus globals.css, ohne oder in genau dieser Media-Query. */
function declarations(selector: string, media?: string) {
  const found: Record<string, string> = {}
  postcss.parse(fs.readFileSync('app/globals.css', 'utf8')).walkRules((rule) => {
    const parent = rule.parent as AtRule | undefined
    const query = parent?.type === 'atrule' && parent.name === 'media' ? parent.params : undefined
    if (query !== media || !rule.selectors.includes(selector)) return
    rule.walkDecls((decl) => {
      found[decl.prop] = decl.value
    })
  })
  return found
}

it('zeigt die Marken in der Reihenfolge von codecrash.ai, Code Crash als Schalter mit zwei Zielen', () => {
  const html = renderToStaticMarkup(createElement(FooterBrands))

  expect(hrefs(html)).toEqual([
    'https://oh-so.com',
    'https://oh-so.com/raidar',
    'https://www.synthszr.com',
    'https://codecrash.ai',
    'https://codecrash.ai/circle',
  ])
  expect(html).toContain('aria-label="Code Crash"')
  expect(html).toContain('aria-label="Code Crash Circle"')
  expect(html).not.toContain('voxel')
})

it('ordnet die Marken wie codecrash.ai an: eine Reihe, bis 559 px ein 2×2-Raster mit Linienkreuz', async () => {
  const bar = FooterBrands()
  const phone = '(max-width: 559px)'

  // Zwei Spalten ergeben nur mit genau vier Kindern zwei Zeilen
  expect(bar.props.className).toBe('footer-brands')
  expect(Children.toArray(bar.props.children)).toHaveLength(4)

  expect(declarations('.footer-brands')).toMatchObject({ display: 'flex', gap: '10px 28px' })
  expect(declarations('.footer-brands', phone)).toMatchObject({
    display: 'grid',
    'grid-template-columns': '1fr 1fr',
    gap: '0',
    width: '100%',
  })
  expect(declarations('.footer-brands > *', phone)).toEqual({ 'place-self': 'center' })
  expect(declarations('.footer-brands > a', phone)).toEqual({ height: '88px' })
  expect(declarations('.footer-brands::before', phone)).toMatchObject({ content: '""', inset: '50% 0 auto', height: '1px' })
  expect(declarations('.footer-brands::after', phone)).toMatchObject({ content: '""', inset: '0 auto 0 50%', width: '1px' })

  // Das Band nimmt an derselben Grenze Seitenrand und Abstände der Vorlage an
  const html = renderToStaticMarkup(await SiteFooter({ locale: 'de' }))
  expect(html).toContain('[@media(max-width:559px)]:px-[clamp(20px,5vw,72px)]')
  expect(html).toContain('[@media(max-width:559px)]:pt-7')
  expect(html).toContain('[@media(max-width:559px)]:gap-5')

  // Unter 360 px ist eine Zelle schmaler als der Code-Crash-Schalter, er schrumpft mit
  expect(html).toContain('width:calc(147px * var(--mark-scale, 1))')
  expect(html.match(/\[@media\(max-width:359px\)\]:\[--mark-scale:0\.8925\]/g)).toHaveLength(1)
})

it('nutzt nur Logos ohne <mask>, Safari zeichnet sie sonst unscharf', () => {
  const html = renderToStaticMarkup(createElement(FooterBrands))
  const files = new Set([...html.matchAll(/\/footer\/[\w-]+\.svg/g)].map((match) => match[0]))

  expect(files.size).toBe(3)
  for (const file of files) expect(fs.readFileSync(`public${file}`, 'utf8'), file).not.toContain('<mask')
})

it('ist in jedem Theme dunkel und zeigt die Links von Synthszr, ohne Quellen- und Autorenseite', async () => {
  const html = renderToStaticMarkup(await SiteFooter({ locale: 'de' }))

  expect(html).toMatch(/<footer class="dark /)
  expect(hrefs(html).filter((href) => href.startsWith('/'))).toEqual([
    '/de/rankings',
    '/de/rankings/reports',
    '/de/stocks',
    '/de/companies',
    '/de/glossary',
    '/de/agents',
    '/de/impressum',
    '/de/datenschutz',
  ])
})
