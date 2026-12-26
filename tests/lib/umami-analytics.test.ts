import { afterEach, describe, expect, it, vi } from 'vitest'
import nextConfig from '@/next.config.mjs'
import { trackEvent } from '@/lib/analytics/tracker'
import {
  ANALYTICS_OPTOUT_EVENT,
  ANALYTICS_OPTOUT_KEY,
  UMAMI_DISABLED_KEY,
  isAnalyticsAllowed,
  isAnalyticsOptedOut,
  isDntEnabled,
  setAnalyticsOptOut,
} from '@/lib/consent'

function createMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value)
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key)
    }),
    _store: store,
  }
}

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
    const storage = createMockStorage()

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/de/posts/test' },
        umami: { track: umamiTrack },
        localStorage: storage,
        navigator: { sendBeacon, doNotTrack: '0' },
        dispatchEvent: vi.fn(),
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon, doNotTrack: '0' },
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

  it('supports opt-out toggle, syncs umami.disabled, clears legacy consent, and blocks tracking', () => {
    const umamiTrack = vi.fn()
    const sendBeacon = vi.fn(() => true)
    const dispatchEvent = vi.fn()
    const storage = createMockStorage({ synthszr_consent: '{"version":"1.0"}' })

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/de/datenschutz' },
        umami: { track: umamiTrack },
        localStorage: storage,
        navigator: { sendBeacon, doNotTrack: '0' },
        dispatchEvent,
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon, doNotTrack: '0' },
      configurable: true,
    })

    expect(isAnalyticsOptedOut()).toBe(false)
    expect(isAnalyticsAllowed()).toBe(true)

    setAnalyticsOptOut(true)
    expect(storage._store.get(ANALYTICS_OPTOUT_KEY)).toBe('1')
    expect(storage._store.get(UMAMI_DISABLED_KEY)).toBe('1')
    expect(storage._store.has('synthszr_consent')).toBe(false)
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: ANALYTICS_OPTOUT_EVENT }))
    expect(isAnalyticsOptedOut()).toBe(true)
    expect(isAnalyticsAllowed()).toBe(false)

    trackEvent('synthszr_vote_click', { company: 'Apple', locale: 'de' })
    expect(sendBeacon).not.toHaveBeenCalled()
    expect(umamiTrack).not.toHaveBeenCalled()

    setAnalyticsOptOut(false)
    expect(storage._store.has(ANALYTICS_OPTOUT_KEY)).toBe(false)
    expect(storage._store.has(UMAMI_DISABLED_KEY)).toBe(false)
    expect(isAnalyticsOptedOut()).toBe(false)
    expect(isAnalyticsAllowed()).toBe(true)

    trackEvent('synthszr_vote_click', { company: 'Apple', locale: 'de' })
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    expect(umamiTrack).toHaveBeenCalledWith('synthszr_vote_click', { company: 'Apple', locale: 'de' })
  })

  it('respects navigator.doNotTrack = "1" and blocks tracking', () => {
    const umamiTrack = vi.fn()
    const sendBeacon = vi.fn(() => true)
    const storage = createMockStorage()

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/en' },
        umami: { track: umamiTrack },
        localStorage: storage,
        navigator: { sendBeacon, doNotTrack: '1' },
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon, doNotTrack: '1' },
      configurable: true,
    })

    expect(isDntEnabled()).toBe(true)
    expect(isAnalyticsAllowed()).toBe(false)

    trackEvent('page_view')
    trackEvent('podcast_play', { locale: 'en' })
    expect(sendBeacon).not.toHaveBeenCalled()
    expect(umamiTrack).not.toHaveBeenCalled()
  })

  it('respects navigator.globalPrivacyControl = true and blocks tracking', () => {
    const umamiTrack = vi.fn()
    const sendBeacon = vi.fn(() => true)
    const storage = createMockStorage()

    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { pathname: '/en' },
        umami: { track: umamiTrack },
        localStorage: storage,
        navigator: { sendBeacon, globalPrivacyControl: true },
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon, globalPrivacyControl: true },
      configurable: true,
    })

    expect(isDntEnabled()).toBe(true)
    expect(isAnalyticsAllowed()).toBe(false)

    trackEvent('page_view')
    trackEvent('synthszr_analysis_click', { company: 'Microsoft', locale: 'en' })
    expect(sendBeacon).not.toHaveBeenCalled()
    expect(umamiTrack).not.toHaveBeenCalled()
  })
})
