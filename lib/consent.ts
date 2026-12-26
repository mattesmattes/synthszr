/**
 * Schlankes Analytics-Opt-out & DNT/GPC-Modul für cookiefreie Reichweitenmessung
 * (Umami Analytics + interne First-Party-Zählung auf Basis Art. 6 Abs. 1 lit. f DSGVO).
 */

export const ANALYTICS_OPTOUT_KEY = 'synthszr_analytics_optout'
export const UMAMI_DISABLED_KEY = 'umami.disabled'
export const ANALYTICS_OPTOUT_EVENT = 'analytics-optout-changed'

const LEGACY_CONSENT_KEY = 'synthszr_consent'

/**
 * Prüft ob im Browser Do Not Track (DNT) oder Global Privacy Control (GPC) aktiv ist.
 */
export function isDntEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const nav = window.navigator as Navigator & { globalPrivacyControl?: boolean } | undefined
    const dnt = nav?.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack
    if (dnt === '1' || dnt === 'yes') return true
    if (nav?.globalPrivacyControl === true) return true
    return false
  } catch {
    return false
  }
}

/**
 * Prüft ob ein expliziter Opt-out im Local Storage gespeichert ist.
 */
export function isAnalyticsOptedOut(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const storage = window.localStorage
    if (!storage) return false
    return (
      storage.getItem(ANALYTICS_OPTOUT_KEY) === '1' ||
      storage.getItem(UMAMI_DISABLED_KEY) === '1'
    )
  } catch {
    return false
  }
}

/**
 * Gibt true zurück, wenn weder Opt-out noch DNT/GPC aktiv sind.
 */
export function isAnalyticsAllowed(): boolean {
  return !(isAnalyticsOptedOut() || isDntEnabled())
}

/**
 * Speichert oder entfernt den Analytics-Opt-out (Art. 21 DSGVO).
 * Synchronisiert gleichzeitig den nativen Umami-Key (`umami.disabled`)
 * und räumt einen ggf. vorhandenen Legacy-Consent-Eintrag auf.
 */
export function setAnalyticsOptOut(optedOut: boolean): void {
  if (typeof window === 'undefined') return
  try {
    const storage = window.localStorage
    if (storage) {
      if (optedOut) {
        storage.setItem(ANALYTICS_OPTOUT_KEY, '1')
        storage.setItem(UMAMI_DISABLED_KEY, '1')
      } else {
        storage.removeItem(ANALYTICS_OPTOUT_KEY)
        storage.removeItem(UMAMI_DISABLED_KEY)
      }
      storage.removeItem(LEGACY_CONSENT_KEY)
    }
  } catch {
    // silent — storage may be blocked in privacy browsers
  }

  try {
    window.dispatchEvent(new CustomEvent(ANALYTICS_OPTOUT_EVENT, { detail: { optedOut } }))
  } catch {
    // silent
  }
}
