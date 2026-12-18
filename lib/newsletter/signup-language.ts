export interface SignupLanguageOption {
  code: string
  label: string
}

const EXTRA_LOCALE_LABELS: Record<string, string> = {
  nds: 'Plattdüütsch',
  cs: 'Čeština',
  fr: 'Français',
}

/**
 * Extracts the active public locale from a URL pathname, falling back to 'de'
 * (the platform default) when no locale prefix is present.
 */
export function extractLocaleFromPathname(pathname: string | null | undefined): string {
  if (!pathname) return 'de'
  const match = pathname.match(/^\/(de|en|nds|cs|fr)(?:\/|$)/)
  return match ? match[1] : 'de'
}

/**
 * Returns language pills for newsletter signup forms: always Deutsch + English,
 * plus the current localized edition (e.g. Plattdüütsch/Čeština/Français) when active.
 */
export function getSignupLanguageOptions(pageLocale: string): SignupLanguageOption[] {
  const options: SignupLanguageOption[] = [
    { code: 'de', label: 'Deutsch' },
    { code: 'en', label: 'English' },
  ]
  const extraLabel = EXTRA_LOCALE_LABELS[pageLocale]
  if (extraLabel) {
    options.push({ code: pageLocale, label: extraLabel })
  }
  return options
}

/**
 * Reads the referral code from `?ref=` and persists it in localStorage so a
 * later signup still attributes the referrer.
 */
export function getStoredRefCode(): string | undefined {
  if (typeof window === 'undefined') return undefined
  const fromUrl = new URLSearchParams(window.location.search).get('ref')
  if (fromUrl) {
    try {
      localStorage.setItem('synthszr_ref', fromUrl)
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
    return fromUrl
  }
  try {
    return localStorage.getItem('synthszr_ref') || undefined
  } catch {
    return undefined
  }
}
