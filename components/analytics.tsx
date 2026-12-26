'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Script from 'next/script'
import { getConsent, hasConsent } from '@/lib/consent'

/**
 * Conditional Analytics Component
 * Lädt Umami Analytics (first-party proxied via /u/script.js & /u/api/send)
 * nur wenn Consent erteilt wurde und NEXT_PUBLIC_UMAMI_WEBSITE_ID gesetzt ist.
 */
export function Analytics() {
  const pathname = usePathname()
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false)

  useEffect(() => {
    // Initial check
    if (hasConsent()) {
      const consent = getConsent()
      setAnalyticsEnabled(consent.analytics)
    }

    // Listen for consent updates
    const handleConsentUpdate = (event: CustomEvent) => {
      const consent = event.detail
      setAnalyticsEnabled(consent?.analytics ?? false)
    }

    const handleConsentReset = () => {
      setAnalyticsEnabled(false)
    }

    window.addEventListener('consent-updated', handleConsentUpdate as EventListener)
    window.addEventListener('consent-reset', handleConsentReset)

    return () => {
      window.removeEventListener('consent-updated', handleConsentUpdate as EventListener)
      window.removeEventListener('consent-reset', handleConsentReset)
    }
  }, [])

  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID?.trim()
  const domains = process.env.NEXT_PUBLIC_UMAMI_DOMAINS?.trim() || 'www.synthszr.com,synthszr.com'
  const isInternalRoute = pathname?.startsWith('/admin') || pathname?.startsWith('/login')

  // Nur rendern wenn Analytics erlaubt, Website-ID konfiguriert und keine Admin/Login-Route
  if (!analyticsEnabled || !websiteId || isInternalRoute) {
    return null
  }

  return (
    <Script
      id="umami-analytics"
      src="/u/script.js"
      strategy="afterInteractive"
      data-website-id={websiteId}
      data-host-url="/u"
      data-domains={domains}
    />
  )
}
