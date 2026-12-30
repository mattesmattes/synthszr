import { describe, expect, it } from 'vitest'
import { NextRequest, type NextFetchEvent } from 'next/server'
import { config, middleware } from '@/middleware'
import nextConfig from '@/next.config.mjs'
import { UMAMI_PROXY_PATHS, isUmamiProxyPath, umamiProxyHeaders } from '@/lib/analytics/umami-proxy'

const event = { waitUntil: () => {} } as unknown as NextFetchEvent
const SITE = 'https://www.synthszr.com'

const vomBrowser = () => ({
  cookie: 'synthszr_session=SITZUNG; synthszr_reader=LESER',
  referer: `${SITE}/de/newsletter/preferences?token=TOKEN`,
  origin: SITE,
  'user-agent': 'Mozilla/5.0',
  'x-forwarded-for': '203.0.113.7',
  'content-type': 'application/json',
})

describe('umamiProxyHeaders', () => {
  it('nimmt die Cookies heraus und lässt vom Referer nur die Herkunft', () => {
    const eingang = new Headers(vomBrowser())

    expect(Object.fromEntries(umamiProxyHeaders(eingang))).toEqual({
      referer: `${SITE}/`,
      origin: SITE,
      'user-agent': 'Mozilla/5.0',
      'x-forwarded-for': '203.0.113.7',
      'content-type': 'application/json',
    })
    expect(eingang.get('cookie')).toContain('SITZUNG')
  })

  it('lässt einen Referer weg, der keine Herkunft hat', () => {
    for (const referer of ['kein referer?token=TOKEN', 'about:blank']) {
      expect(umamiProxyHeaders(new Headers({ referer })).has('referer')).toBe(false)
    }
  })
})

describe('isUmamiProxyPath', () => {
  it('erkennt die Wege in jeder Schreibweise, denn Rewrites unterscheiden sie nicht', () => {
    for (const path of ['/u/script.js', '/U/SCRIPT.JS', '/U/script.js', '/u/api/send', '/u/API/Send']) {
      expect(isUmamiProxyPath(path)).toBe(true)
    }
    for (const path of ['/u', '/u/', '/u/api', '/u/script.js/x', '/de/u/script.js', '/api/send']) {
      expect(isUmamiProxyPath(path)).toBe(false)
    }
  })
})

describe('Middleware vor dem Umami-Proxy', () => {
  const wege = [...UMAMI_PROXY_PATHS, '/U/SCRIPT.JS', '/U/script.js', '/u/API/Send']

  it.each(wege)('%s geht ohne Cookies und ohne volle Adresse weiter', async path => {
    const request = new NextRequest(`${SITE}${path}`, {
      method: path.toLowerCase() === '/u/api/send' ? 'POST' : 'GET',
      headers: vomBrowser(),
    })
    const res = await middleware(request, event)

    // So nennt Next die Kopfzeilen, mit denen die Anfrage weiterläuft.
    const weitergereicht = (res.headers.get('x-middleware-override-headers') ?? '').split(',')
    expect(weitergereicht).toEqual(expect.arrayContaining(['user-agent', 'x-forwarded-for', 'referer']))
    expect(weitergereicht).not.toContain('cookie')
    expect(res.headers.get('x-middleware-request-cookie')).toBeNull()
    expect(res.headers.get('x-middleware-request-referer')).toBe(`${SITE}/`)
    expect(res.headers.get('location')).toBeNull()
  })

  it('lässt die Kopfzeilen aller anderen Wege, wie sie sind', async () => {
    const res = await middleware(new NextRequest(`${SITE}/wrapped`, { headers: vomBrowser() }), event)
    expect(res.headers.get('x-middleware-override-headers')).toBeNull()
  })

  it('erfasst jeden Weg, den next.config.mjs an Umami durchreicht', async () => {
    const rewrites = (await nextConfig.rewrites?.()) as { source: string; destination: string }[]
    const durchgereicht = rewrites.filter(r => r.source.startsWith('/u/')).map(r => r.source)

    expect(durchgereicht.sort()).toEqual([...UMAMI_PROXY_PATHS].sort())
    // /u/script.js fiele sonst durch die Ausnahme für Dateiendungen, /U/script.js
    // durch beide: Matcher unterscheiden Groß- und Kleinschreibung.
    expect(config.matcher).toEqual(expect.arrayContaining(['/u/:path*', '/U/:path*']))
  })
})
