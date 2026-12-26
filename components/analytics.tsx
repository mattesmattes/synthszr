'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Script from 'next/script'
import { ANALYTICS_OPTOUT_EVENT, isAnalyticsAllowed } from '@/lib/consent'

/**
 * Cookiefreie Umami Analytics (first-party proxied via /u/script.js & /u/api/send).
 * Lädt auf Basis Art. 6 Abs. 1 lit. f DSGVO solange kein Opt-out oder DNT/GPC aktiv ist
 * und NEXT_PUBLIC_UMAMI_WEBSITE_ID gesetzt ist.
 */
export function Analytics() {
  const pathname = usePathname()
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false)

  useEffect(() => {
    const syncState = () => {
      setAnalyticsEnabled(isAnalyticsAllowed())
    }

    syncState()
    window.addEventListener(ANALYTICS_OPTOUT_EVENT, syncState)

    return () => {
      window.removeEventListener(ANALYTICS_OPTOUT_EVENT, syncState)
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
      data-do-not-track="true"
    />
  )
}
