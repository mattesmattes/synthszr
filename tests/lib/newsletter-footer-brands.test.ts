import fs from 'node:fs'
import { render } from '@react-email/components'
import { expect, it } from 'vitest'
import { NewsletterEmail } from '@/lib/resend/templates/newsletter'

const BASE = 'https://www.synthszr.com'

const renderFooter = () =>
  render(
    NewsletterEmail({
      subject: 'Test',
      previewText: 'Preview',
      content: '<p>Body</p>',
      postUrl: `${BASE}/posts/test`,
      unsubscribeUrl: '{{UNSUBSCRIBE_URL}}',
      footerText: 'Footer',
      baseUrl: BASE,
      locale: 'de',
    })
  )

it('zeigt im Newsletter dieselben Marken wie der Web-Footer, Code Crash mit zwei Zielen', async () => {
  const html = await renderFooter()
  const logos = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>\s*<img[^>]*alt="([^"]*)"[^>]*src="[^"]*\/footer\/([^"]+)"/g)]

  expect(logos.map(([, href, alt]) => [alt, href])).toEqual([
    ['OH-SO', 'https://oh-so.com'],
    ['RAIDAR', 'https://oh-so.com/raidar'],
    ['SYNTHSZR', 'https://www.synthszr.com'],
    ['Code Crash', 'https://codecrash.ai'],
    ['Circle', 'https://codecrash.ai/circle'],
  ])
  // Alle in einer Tabellenzeile, damit nichts umbricht
  const row = html.slice(html.lastIndexOf('/footer/email-oh-so.png'), html.lastIndexOf('/footer/email-circle.png'))
  expect(row).not.toContain('</tr>')
  for (const [, , , file] of logos) expect(fs.existsSync(`public/footer/${file}`), file).toBe(true)
  // Verschickte Mails laden das alte Logo weiter von hier
  expect(fs.existsSync('public/footer/email-voxel.png')).toBe(true)
})

it('zeichnet alle Logos im Dark Mode weiß und auf einer Mitte', async () => {
  const html = await renderFooter()

  for (const name of ['oh-so', 'raidar', 'synthszr', 'code-crash', 'circle']) {
    // Schwarz ist der Normalfall, Weiß ist ohne Unterstützung im Mailprogramm unsichtbar
    expect(html, name).toMatch(new RegExp(`<img[^>]*class="logo-black"[^>]*/footer/email-${name}\\.png`))
    expect(html, name).toMatch(
      new RegExp(`<span class="logo-white" style="display:none[^"]*">\\s*<img[^>]*/footer/email-${name}-white\\.png`)
    )
    expect(fs.existsSync(`public/footer/email-${name}-white.png`), name).toBe(true)
  }

  // Gmail, Outlook und Apple Mail brauchen je einen eigenen Selektor
  expect(html).toMatch(/<body[^>]*class="body"/)
  for (const selector of ['u + .body .logo-white', '[data-ogsc] .logo-white', '@supports (mix-blend-mode: difference)']) {
    expect(html).toContain(selector)
  }
  // Rechnet gegen den echten Hintergrund: auf Hell schwarz, auf Dunkel weiß.
  // block statt inline-block: Sonst sitzt das Logo auf der Textzeile und rutscht nach oben
  expect(html.match(/display: block !important; mix-blend-mode: difference !important/g)).toHaveLength(3)
})
