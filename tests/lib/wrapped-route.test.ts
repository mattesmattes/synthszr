import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NextRequest, type NextFetchEvent } from 'next/server'
import { middleware } from '@/middleware'
import nextConfig from '@/next.config.mjs'

const event = { waitUntil: () => {} } as unknown as NextFetchEvent

describe('/wrapped', () => {
  it('is served without a locale redirect', async () => {
    const res = await middleware(new NextRequest('https://www.synthszr.com/wrapped'), event)
    expect(res.headers.get('location')).toBeNull()
  })

  it('still redirects other pages to a locale', async () => {
    const res = await middleware(new NextRequest('https://www.synthszr.com/archive'), event)
    expect(res.headers.get('location')).toMatch(/\/(de|en|fr|cs|nds)\/archive$/)
  })

  it('rewrites to the static page', async () => {
    expect(await nextConfig.rewrites?.()).toContainEqual({ source: '/wrapped', destination: '/wrapped/index.html' })
  })

  it('publishes podcast downloads only in percent', () => {
    const read = (file: string) => readFileSync(`public/wrapped/${file}`, 'utf8')
    expect(read('data.js')).not.toMatch(/"(\w*downloads\w*|podcast)":/)
    expect(read('index.html').replace(/<[^>]+>/g, '')).not.toMatch(/\d (podcast )?downloads/)
  })
})
