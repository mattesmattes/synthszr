import { isAnalyticsAllowed } from '@/lib/consent'

declare global {
  interface Window {
    umami?: {
      track: (event: string, data?: Record<string, unknown>) => void
    }
  }
}

export function trackEvent(
  eventType: 'page_view' | 'stock_ticker_click' | 'synthszr_vote_click' | 'synthszr_analysis_click' | 'podcast_play',
  options?: { company?: string; locale?: string }
) {
  if (typeof window === 'undefined') return
  if (!isAnalyticsAllowed()) return
  const payload = JSON.stringify({ eventType, path: window.location.pathname, ...options })
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/track/event', new Blob([payload], { type: 'application/json' }))
    } else {
      fetch('/api/track/event', {
        method: 'POST',
        body: payload,
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
      }).catch(() => {})
    }
  } catch {
    // silent — tracking never blocks UX
  }

  // Forward custom Synthszr events to Umami (page_view is tracked automatically by script.js)
  if (eventType !== 'page_view' && typeof window.umami?.track === 'function') {
    try {
      window.umami.track(eventType, options)
    } catch {
      // silent — tracking never blocks UX
    }
  }
}
