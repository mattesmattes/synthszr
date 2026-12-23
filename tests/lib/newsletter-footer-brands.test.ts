import fs from 'node:fs'
import { render } from '@react-email/components'
import { expect, it } from 'vitest'
import { NewsletterEmail } from '@/lib/resend/templates/newsletter'

const BASE = 'https://www.synthszr.com'

it('zeigt im Newsletter dieselben Marken wie der Web-Footer, Code Crash mit zwei Zielen', async () => {
  const html = await render(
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
