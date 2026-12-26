import { afterEach, describe, expect, it, vi } from 'vitest'
import nextConfig from '@/next.config.mjs'
import { trackEvent } from '@/lib/analytics/tracker'

describe('Umami Analytics integration', () => {
  const originalWindow = globalThis.window
  const originalNavigator = globalThis.navigator

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error test cleanup
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
    if (originalNavigator === undefined) {
      // @ts-expect-error test cleanup
      delete globalThis.navigator
    } else {
      Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true })
    }
  })

  it('configures first-party Umami rewrites pointing to cloud.umami.is by default', async () => {
    const rewrites = await nextConfig.rewrites?.()
    expect(rewrites).toEqual(
      expect.arrayContaining([
        { source: '/u/script.js', destination: 'https://cloud.umami.is/script.js' },
        { source: '/u/api/send', destination: 'https://cloud.umami.is/api/send' },
      ]),
    )
  })

  it('forwards custom events to window.umami.track and skips page_view double tracking', () => {
    const umamiTrack = vi.fn()
    const sendBeacon = vi.fn(() => true)

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/de/posts/test' },
        umami: { track: umamiTrack },
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon },
      configurable: true,
    })

    trackEvent('page_view')
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    expect(umamiTrack).not.toHaveBeenCalled()

    trackEvent('synthszr_vote_click', { company: 'Nvidia', locale: 'de' })
    expect(sendBeacon).toHaveBeenCalledTimes(2)
    expect(umamiTrack).toHaveBeenCalledWith('synthszr_vote_click', { company: 'Nvidia', locale: 'de' })

    trackEvent('podcast_play', { locale: 'en' })
    expect(sendBeacon).toHaveBeenCalledTimes(3)
    expect(umamiTrack).toHaveBeenCalledWith('podcast_play', { locale: 'en' })
  })
})
