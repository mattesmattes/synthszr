'use client'

import { useEffect, useState, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { ThemeToggle } from '@/components/theme-toggle'
import Image from 'next/image'
import Link from 'next/link'
import type { LanguageCode } from '@/lib/types'
import type { ActiveLanguage } from '@/lib/i18n/active-languages'
import { addLocaleToPathname } from '@/lib/i18n/config'
import { scrollBehavior } from '@/lib/ui/reduced-motion'

interface BloomLanguageSwitcherClientProps {
  currentLocale: LanguageCode
  /** Serverseitig geladen (s. bloom-language-switcher.tsx) — kein Client-Fetch,
   *  also auch kein Ladezustand, der als Layout-Sprung sichtbar wird. */
  languages: ActiveLanguage[]
}

const HEADER_TAGLINE = 'High-signal news across AI, business, UX, and tech. Every morning.'

/** Öffnet das globale Such-Overlay und gibt mit, wo „Search" steht: daraus
 *  wächst die Suche heraus (s. search-overlay.tsx). */
function openSearch(event: React.MouseEvent<HTMLButtonElement>) {
  window.dispatchEvent(new CustomEvent('synthszr-search-open', {
    detail: event.currentTarget.getBoundingClientRect(),
  }))
}

export function BloomLanguageSwitcherClient({
  currentLocale,
  languages,
}: BloomLanguageSwitcherClientProps) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isOpen, setIsOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // Auto-open + scroll into view when arriving from newsletter "Sprache ändern" link.
  // We read from window.location as a belt-and-braces fallback — useSearchParams()
  // can lag behind the initial URL on some route transitions.
  useEffect(() => {
    if (languages.length <= 1) return
    const fromHook = searchParams.get('openLangSwitch') === '1'
    const fromUrl = typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('openLangSwitch') === '1'
    if (!fromHook && !fromUrl) return
    // Defer one tick, damit der Container-Ref sicher hängt, bevor gescrollt
    // wird. Früher war das nötig, weil der Sprach-Fetch ein Re-Render auslöste;
    // die Liste kommt jetzt vom Server, das Deferral bleibt nur noch für das
    // Layout des smooth-scroll.
    const t = setTimeout(() => {
      setIsOpen(true)
      containerRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' })
    }, 50)
    return () => clearTimeout(t)
  }, [searchParams, languages.length])

  // Close menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Escape schließt und gibt den Fokus an „Language" zurück.
  useEffect(() => {
    if (!isOpen) return
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setIsOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [isOpen])

  const handleLanguageSelect = async (langCode: string) => {
    setIsOpen(false)

    // Switches the UI language only. The newsletter language lives on the
    // preferences page, reached with a scoped token from the mail footer
    // (SEC-001) - it is no longer changed from a subscriber id carried in the
    // URL or localStorage.
    const newPath = addLocaleToPathname(pathname, langCode as LanguageCode)
    window.location.href = newPath
  }

  const linkStyle = "font-mono text-xs text-muted-foreground hover:text-foreground transition-colors"

  const tagline = (
    <p className="mt-2.5 text-center font-serif italic text-xs sm:text-sm leading-snug text-muted-foreground text-balance">
      {HEADER_TAGLINE}
    </p>
  )

  // Don't render language switcher if only one language, but still show companies link
  if (languages.length <= 1) {
    return (
      <div className="mb-6 flex flex-col items-center">
        <div className="flex justify-center items-center gap-4">
          <ThemeToggle mode="light" />
          <span className={`${linkStyle} opacity-50`}>Language</span>
          {/* Zweite Fassung desselben Headers (nur eine Sprache aktiv). Muss
              identisch bleiben — die beiden Zweige sind heute schon einmal
              auseinandergelaufen, deshalb hier dieselbe Wortmarke und dieselben
              Trennstriche wie unten. */}
          <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
          <Link
            href={`/${currentLocale}`}
            aria-label="Home"
            className="flex-shrink-0"
          >
            <Image src="/synthszr-logo-dark.svg" alt="synthszr" width={120} height={24} className="h-5 w-auto dark:hidden" priority />
            <Image src="/synthszr-logo.svg" alt="" width={120} height={24} className="hidden h-5 w-auto dark:block" aria-hidden />
          </Link>
          <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
          <button onClick={openSearch} className={`${linkStyle} cursor-pointer`}>
            Search
          </button>
          <ThemeToggle mode="dark" />
        </div>
        {tagline}
      </div>
    )
  }

  return (
    <div ref={containerRef} className="mb-6 flex flex-col items-center">
      <div className="flex justify-center items-center gap-4">
      {/* Hell-Schalter LINKS neben „Language" — das Gegenstück zum Dunkel-Schalter
          ganz rechts. Er fehlte hier, während er im Zweig oben (nur eine Sprache
          aktiv) stand; produktiv gerendert wird aber dieser Zweig, also war auf
          der Seite nie ein Weg zurück ins Helle. Beide Zweige sind schon zweimal
          auseinandergelaufen — wer hier etwas ändert, ändert es auch oben. */}
      <ThemeToggle mode="light" />

      {/* Switch Language dropdown */}
      <div className="relative" ref={menuRef}>
        <button
          ref={triggerRef}
          onClick={() => setIsOpen(!isOpen)}
          aria-expanded={isOpen}
          aria-controls="language-menu"
          className={`${linkStyle} cursor-pointer`}
        >
          Language
        </button>
        {/* Immer im DOM, damit das Menü auch beim Schließen animieren und die
            Bewegung mittendrin umkehren kann. `invisible` nimmt es geschlossen
            aus Tab-Reihenfolge und Vorlesen. Es wächst aus „Language" heraus
            (origin-top) und schließt schneller, als es öffnet. */}
        <div
          id="language-menu"
          data-open={isOpen}
          className="absolute top-full left-1/2 -translate-x-1/2 max-sm:left-0 max-sm:translate-x-0 max-sm:origin-top-left mt-2 py-2 bg-background border border-border rounded-2xl shadow-lg min-w-[180px] z-50 origin-top invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-snap data-[open=true]:visible data-[open=true]:scale-100 data-[open=true]:opacity-100 data-[open=true]:duration-[180ms] motion-reduce:scale-100"
        >
          {languages.map((lang) => (
            <button
              key={lang.code}
              onClick={() => handleLanguageSelect(lang.code)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm cursor-pointer transition-colors text-left ${
                lang.code === currentLocale
                  ? 'font-semibold text-foreground bg-secondary'
                  : 'text-muted-foreground hover:text-foreground hover:bg-secondary/50'
              }`}
            >
              <span className="font-mono text-xs w-8 uppercase">
                {lang.code}
              </span>
              <span>{lang.native_name || lang.name}</span>
              {lang.code === currentLocale && (
                <span className="ml-auto text-xs">✓</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* items-center am Container, NICHT items-baseline: bei baseline setzt der
          Browser die UNTERKANTE eines Bildes auf die Schriftlinie der Nachbarn.
          Die Wortmarke hat mit dem „y" eine Unterlänge, saß dadurch zu hoch und
          Text und Bild folgten zwei verschiedenen Ausrichtungssystemen. Mit
          center liegen Labels, Trennstriche und Wortmarke auf einer optischen
          Mitte. Das runde OH-SO-Icon vorher fiel damit nicht auf, weil es
          symmetrisch war und keine Unterlänge hatte. */}
      {/* Synthszr-Wortmarke in der Mitte → Home. Ersetzt das OH-SO-Icon: der
          Header trägt die Marke der Seite, nicht die der Agentur. Dasselbe Asset
          wie im Podcast-/Newsletter-Cover (public/synthszr-logo.svg), also 1:1
          dieselbe Wortmarke. Senkrechte Trennstriche gliedern die drei Elemente,
          weil die Wortmarke breiter ist als das runde Icon und sonst mit
          „Language" und „Search" verschwimmt. */}
      <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
      <Link
        href={`/${currentLocale}`}
        aria-label="Home"
        className="flex-shrink-0"
      >
        {/* Die Wortmarke in public/synthszr-logo.svg ist WEISS (fill: #fff) — sie
            ist für die dunklen Podcast-/Newsletter-Cover gemacht und war im
            hellen Header unsichtbar. synthszr-logo-dark.svg ist dieselbe Datei
            mit getauschter Füllfarbe, identische Pfade. Beide eingebunden und per
            dark: umgeschaltet, statt eine per CSS-Filter zu invertieren: die
            Marke soll in beiden Themes exakt sie selbst sein.
            Das zweite Bild trägt alt="" und aria-hidden, damit Screenreader die
            Wortmarke nicht doppelt vorlesen. */}
        <Image
          src="/synthszr-logo-dark.svg"
          alt="synthszr"
          width={120}
          height={24}
          className="h-5 w-auto dark:hidden"
          priority
        />
        <Image
          src="/synthszr-logo.svg"
          alt=""
          width={120}
          height={24}
          className="hidden h-5 w-auto dark:block"
          aria-hidden
        />
      </Link>
      <span aria-hidden className="h-5 w-px shrink-0 bg-border" />

      {/* Search toggle */}
      <button onClick={openSearch} className={`${linkStyle} cursor-pointer`}>
        Search
      </button>
      <ThemeToggle mode="dark" />
      </div>
      {tagline}
    </div>
  )
}
