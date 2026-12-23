import fs from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { FooterBrands } from '@/components/footer-brands'
import { SiteFooter } from '@/components/site-footer'

vi.mock('@/lib/i18n/get-translations', () => ({ getTranslations: async () => ({ 'nav.glossary': 'Lexikon' }) }))
vi.mock('@/components/language-switcher', () => ({ LanguageSwitcher: () => null }))
vi.mock('@/components/newsletter', () => ({ Newsletter: () => null }))

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1])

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

it('nutzt nur Logos ohne <mask>, Safari zeichnet sie sonst unscharf', () => {
  const html = renderToStaticMarkup(createElement(FooterBrands))
  const files = new Set([...html.matchAll(/\/footer\/[\w-]+\.svg/g)].map((match) => match[0]))

  expect(files.size).toBe(3)
  for (const file of files) expect(fs.readFileSync(`public${file}`, 'utf8'), file).not.toContain('<mask')
})

it('ist in jedem Theme dunkel und behält alle Links von Synthszr', async () => {
  const html = renderToStaticMarkup(await SiteFooter({ locale: 'de' }))

  expect(html).toMatch(/<footer class="dark /)
  expect(hrefs(html).filter((href) => href.startsWith('/'))).toEqual([
    '/de/rankings',
    '/de/rankings/reports',
    '/de/stocks',
    '/de/companies',
    '/de/glossary',
    '/de/sources',
    '/de/author/mattes-schrader',
    '/de/agents',
    '/de/impressum',
    '/de/datenschutz',
  ])
})
