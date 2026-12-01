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

test.describe('Public frontend smoke & critical user journeys', () => {
  test('German and English homepages render cleanly without 500s or page errors', async ({ page }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    const resDe = await page.goto('/de', { waitUntil: 'domcontentloaded' })
    expect(resDe?.status()).toBe(200)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('a[href^="/de/posts/"]').first()).toBeVisible()

    const resEn = await page.goto('/en', { waitUntil: 'domcontentloaded' })
    expect(resEn?.status()).toBe(200)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.locator('a[href^="/en/posts/"]').first()).toBeVisible()

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })

  test('Article detail page renders content and supports markdown content negotiation', async ({ page, request }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    await page.goto('/de', { waitUntil: 'domcontentloaded' })
    const firstPostLink = page.locator('a[href^="/de/posts/"]').first()
    const href = await firstPostLink.getAttribute('href')
    expect(href).toBeTruthy()

    const res = await page.goto(href!, { waitUntil: 'domcontentloaded' })
    expect(res?.status()).toBe(200)
    await expect(page.locator('h1').first()).toBeVisible()

    const mdRes = await request.get(href!, {
      headers: { Accept: 'text/markdown' },
    })
    expect(mdRes.status()).toBe(200)
    const mdText = await mdRes.text()
    expect(mdText.length).toBeGreaterThan(50)

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })

  test('Glossary index and detail pages render cleanly', async ({ page }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    const res = await page.goto('/de/glossary', { waitUntil: 'domcontentloaded' })
    expect(res?.status()).toBe(200)
    await expect(page.locator('h1').first()).toBeVisible()

    const termLink = page.locator('a[href^="/de/glossary/"]').first()
    if ((await termLink.count()) > 0) {
      const termHref = await termLink.getAttribute('href')
      const termRes = await page.goto(termHref!, { waitUntil: 'domcontentloaded' })
      expect(termRes?.status()).toBe(200)
      await expect(page.locator('h1').first()).toBeVisible()
    }

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })

  test('Rankings, compare, and Momentum Map A2 poster render with SVG and PDF download button', async ({ page }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    for (const path of ['/de/rankings', '/de/rankings/compare']) {
      const res = await page.goto(path, { waitUntil: 'domcontentloaded' })
      expect(res?.status()).toBe(200)
    }

    const posterDe = await page.goto('/de/rankings/poster', { waitUntil: 'domcontentloaded' })
    expect(posterDe?.status()).toBe(200)
    await expect(page.locator('#synthszr-momentum-map-svg')).toBeVisible()
    await expect(page.getByRole('button', { name: /PDF herunterladen/i })).toBeVisible()

    const posterEn = await page.goto('/en/rankings/poster', { waitUntil: 'domcontentloaded' })
    expect(posterEn?.status()).toBe(200)
    await expect(page.getByRole('button', { name: /Download PDF/i })).toBeVisible()

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })

  test('Search and Archive pages render cleanly', async ({ page }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    const searchRes = await page.goto('/de/search?q=AI', { waitUntil: 'domcontentloaded' })
    expect(searchRes?.status()).toBe(200)

    const archiveRes = await page.goto('/de/archive', { waitUntil: 'domcontentloaded' })
    expect(archiveRes?.status()).toBe(200)
    await expect(page.locator('a[href^="/de/posts/"]').first()).toBeVisible()

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })

  test('Discovery endpoints and security headers are intact', async ({ request }) => {
    const agentCard = await request.get('/.well-known/agent-card.json')
    expect(agentCard.status()).toBe(200)
    const cardJson = await agentCard.json()
    expect(cardJson).toHaveProperty('name')

    const languages = await request.get('/api/languages')
    expect(languages.status()).toBe(200)

    const homeRes = await request.get('/de')
    expect(homeRes.status()).toBe(200)
    expect(homeRes.headers()['x-content-type-options']).toBe('nosniff')
    expect(homeRes.headers()['x-frame-options']).toBe('DENY')
    expect(homeRes.headers()['content-security-policy']).toBeTruthy()
  })

  test('Newsletter confirm redirect and unsubscribe confirmation render cleanly', async ({ page }) => {
    const { pageErrors, serverErrors } = attachErrorCollectors(page)

    await page.goto('/newsletter/confirm?error=missing_token', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/de\/newsletter\/confirm\?error=missing_token/)
    await expect(page.locator('main')).toBeVisible()

    const unsubRes = await page.goto('/newsletter/unsubscribe?confirm=1&token=test-preview', { waitUntil: 'domcontentloaded' })
    expect(unsubRes?.status()).toBe(200)
    await expect(page.getByRole('button', { name: /Yes, unsubscribe me/i })).toBeVisible()

    expect(pageErrors).toEqual([])
    expect(serverErrors).toEqual([])
  })
})
