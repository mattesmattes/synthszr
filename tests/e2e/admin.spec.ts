import { test, expect, type Page } from '@playwright/test'

function attachErrorCollectors(page: Page) {
  const pageErrors: string[] = []
  const serverErrors: string[] = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`)
    }
  })
  return { pageErrors, serverErrors }
}

test.describe('Admin auth guards and workbench smoke tests', () => {
  test('Unauthenticated /admin redirects to /login and admin APIs return 401', async ({ page, request }) => {
    await page.goto('/admin', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText('Synthszr Admin')).toBeVisible()

    for (const apiPath of [
      '/api/admin/generated-posts',
      '/api/admin/ad-promos',
      '/api/admin/newsletter-settings',
      '/api/admin/newsletter-sources',
      '/api/admin/tts-settings',
      '/api/cron/scheduled-tasks',
    ]) {
      const res = await request.get(apiPath)
      expect(res.status(), `Expected 401 on GET ${apiPath}`).toBe(401)
    }

    expect((await request.post('/api/admin/ad-promos', { data: {} })).status()).toBe(401)
    expect((await request.patch('/api/admin/ad-promos/test-id', { data: {} })).status()).toBe(401)
    expect((await request.post('/api/admin/newsletter-sources', { data: {} })).status()).toBe(401)
  })

  test('Authenticated admin workbench pages load without runtime errors and sidebar collapses', async ({ browser }) => {
    const adminPassword = process.env.ADMIN_PASSWORD
    test.skip(!adminPassword, 'ADMIN_PASSWORD not configured in environment')

    const context = await browser.newContext()
    const page = await context.newPage()
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    try {
      // Authenticate once per run to stay well below /api/auth/login rate limit
      const loginRes = await context.request.post('/api/auth/login', {
        data: { password: adminPassword },
      })
      expect(loginRes.status()).toBe(200)

      await page.goto('/admin', { waitUntil: 'domcontentloaded' })
      await expect(page).toHaveURL(/\/admin$/)
      await expect(page.getByText('Blog Posts').first()).toBeVisible()

      // Sidebar collapse/expand toggle on desktop
      const collapseBtn = page.getByRole('button', { name: 'Navigation einklappen' })
      await expect(collapseBtn).toBeVisible()
      await collapseBtn.click()
      const expandBtn = page.getByRole('button', { name: 'Navigation ausklappen' })
      await expect(expandBtn).toBeVisible()
      await expandBtn.click()
      await expect(page.getByRole('button', { name: 'Navigation einklappen' })).toBeVisible()

      // Redirect from retired duplicate blog-posts route
      await page.goto('/admin/generated-articles', { waitUntil: 'domcontentloaded' })
      await expect(page).toHaveURL(/\/admin$/)

      // Full sidebar link crawl across all 32 internal admin routes
      const adminRoutes = [
        '/admin',
        '/admin/news-queue',
        '/admin/translations',
        '/admin/audio',
        '/admin/newsletter-send',
        '/admin/daily-repo',
        '/admin/digests',
        '/admin/create-article',
        '/admin/week-wrapup',
        '/admin/comments',
        '/admin/agents',
        '/admin/subscribers',
        '/admin/ad-promos',
        '/admin/tip-promos',
        '/admin/glossary',
        '/admin/rankings',
        '/admin/premarket',
        '/admin/why',
        '/admin/statistics',
        '/admin/top-sources',
        '/admin/llm-costs',
        '/admin/subscriptions',
        '/admin/prompts',
        '/admin/ghostwriter',
        '/admin/enrich-prompts',
        '/admin/image-prompts',
        '/admin/vocabulary',
        '/admin/mattes',
        '/admin/languages',
        '/admin/newsletters',
        '/admin/credentials',
        '/admin/settings',
        '/docs/architecture',
      ]
      for (const route of adminRoutes) {
        const res = await page.goto(route, { waitUntil: 'domcontentloaded' })
        expect(res?.status(), `Unexpected status for ${route}`).toBe(200)
      }

      // Wave 3 + Wave 5B smoke checks: Settings tabs, Audio tabs, LLM Costs, Translations
      await page.goto('/admin/settings', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('tab', { name: /KI-Modelle/i })).toBeVisible()
      await expect(page.getByText('API-Verbindungen', { exact: true })).toBeVisible()

      await page.getByRole('tab', { name: /Zeitplan/i }).click()
      await expect(page.getByText('Wann sollen Newsletter abgerufen, analysiert und Blogposts generiert werden?')).toBeVisible()

      await page.getByRole('tab', { name: /Verbindungen/i }).click()
      await expect(page.getByText('Gmail-Verbindung', { exact: true })).toBeVisible()
      await expect(page.getByText('Benachrichtigungen', { exact: true })).toBeVisible()

      await page.getByRole('tab', { name: /Export/i }).click()
      await expect(page.getByText('Newsletter-Abonnenten', { exact: true })).toBeVisible()

      await page.getByRole('tab', { name: /Cover Animation/i }).click()
      await expect(page.getByRole('tab', { name: /Cover Animation/i })).toHaveAttribute('aria-selected', 'true')

      await page.getByRole('tab', { name: /KI-Modelle/i }).click()
      await expect(page.getByText('API-Verbindungen', { exact: true })).toBeVisible()

      await page.goto('/admin/audio', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('tab', { name: /Episode/i })).toBeVisible()

      await page.getByRole('tab', { name: /Recording/i }).click()
      await expect(page.getByText('Audio Mixer', { exact: true })).toBeVisible()
      await expect(page.getByText('Podcast-Einstellungen', { exact: true })).toBeVisible()

      const voiceLabTab = page.getByRole('tab', { name: /Stimmtest/i })
      await expect(voiceLabTab).toBeVisible()
      await voiceLabTab.click()
      await expect(voiceLabTab).toHaveAttribute('aria-selected', 'true')

      await page.getByRole('tab', { name: /Character/i }).click()
      await expect(page.getByText('Podcast-Persönlichkeiten', { exact: true })).toBeVisible()
      await expect(page.getByText('Personality-Pipeline', { exact: true })).toBeVisible()

      const timeMachineTab = page.getByRole('tab', { name: /Time Machine/i })
      await timeMachineTab.click()
      await expect(timeMachineTab).toHaveAttribute('aria-selected', 'true')

      await page.getByRole('tab', { name: /Podigee/i }).click()
      await expect(page.getByText('Auf Podigee veröffentlichen', { exact: true }).first()).toBeVisible()

      await page.goto('/admin/llm-costs', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading').first()).toBeVisible()

      await page.goto('/admin/translations', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading').first()).toBeVisible()

      // Wave 4 API validation contracts: malformed JSON / invalid payloads must return 400 (never 500)
      const malformedRes = await context.request.post('/api/admin/ad-promos', {
        data: '{',
        headers: { 'content-type': 'application/json' },
      })
      expect(malformedRes.status()).toBe(400)

      expect(
        (await context.request.patch('/api/admin/ad-promos/nonexistent', { data: {} })).status()
      ).toBe(400)
      expect(
        (await context.request.put('/api/admin/ad-promos/config', { data: { mode: 'invalid' } })).status()
      ).toBe(400)
      expect(
        (await context.request.post('/api/admin/newsletter-settings', { data: {} })).status()
      ).toBe(400)
      expect(
        (await context.request.patch('/api/admin/newsletter-sources', { data: { id: '' } })).status()
      ).toBe(400)

      expect(pageErrors).toEqual([])
      expect(serverErrors).toEqual([])
    } finally {
      await context.close()
    }
  })
})
