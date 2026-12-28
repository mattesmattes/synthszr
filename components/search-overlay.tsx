'use client'

import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { X } from 'lucide-react'
import { expandFrom } from '@/lib/ui/expand-from'
import { prefersReducedMotion } from '@/lib/ui/reduced-motion'

const HomeSearch = dynamic(() => import('./home-search').then((m) => m.HomeSearch), {
  ssr: false,
  // Platzhalter in den Maßen des Suchfelds: beim ersten Öffnen lädt das Modul
  // noch, ohne ihn stünde während der Animation nichts da.
  loading: () => <div className="h-[50px] rounded-full border border-border bg-background dark:border-white/20 dark:bg-neutral-800" />,
})

const KNOWN_LOCALES = ['de', 'en', 'cs', 'nds', 'fr']

/** Dauer, in der das Suchfeld aus dem Wort „Search“ herauswächst. */
const EXPAND_MS = 380

/**
 * Globales Such-Overlay: hört seitenübergreifend auf das 'synthszr-search-open'-
 * Event (vom "Search"-Button im BloomLanguageSwitcher) und blendet die Suche als
 * Modal-Layer ein. Vorher lauschte nur die Homepage (home-hero) → auf /rankings &
 * anderen Seiten öffnete die Suche nicht. Im Root-Layout gemountet = überall aktiv.
 *
 * `detail` des Events ist das Rechteck des Knopfs: das Suchfeld wächst daraus
 * heraus. Eine Fläche dahinter gibt es nicht, nur Feld und Trefferliste sind hell.
 */
export function SearchOverlay() {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const triggerRef = useRef<DOMRect | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const coverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const openFn = (e: Event) => {
      triggerRef.current = (e as CustomEvent<DOMRect | null>).detail
      setOpen(true)
    }
    window.addEventListener('synthszr-search-open', openFn)
    return () => window.removeEventListener('synthszr-search-open', openFn)
  }, [])

  // Bei Navigation schließen.
  useEffect(() => { setOpen(false) }, [pathname])

  // Escape schließt, ohne Animation: Tastatur soll sofort wirken.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Layout-Effekt, damit der erste gezeichnete Frame schon der Startzustand ist.
  // Kein fill: ein stehender clip-path würde das Aktien-Fenster abschneiden, das
  // aus den Treffern INNERHALB dieser Box aufgeht.
  //
  // Das Feld blendet nicht ein: Es ist ab dem ersten Frame deckend, sonst ist es
  // aufgezogen, bevor man es sieht. Nur die Abdunklung dahinter blendet.
  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const fadeIn = (el: HTMLElement | null, duration: number) =>
      el?.animate({ opacity: [0, 1] }, { duration, easing: 'ease-out' })
    if (!panel || !triggerRef.current || prefersReducedMotion()) {
      fadeIn(rootRef.current, 150)
      return
    }
    fadeIn(scrimRef.current, 200)
    // Verdeckt anfangs den Text im Feld, von dem sonst nur ein Rest zu sehen wäre.
    coverRef.current?.animate(
      { opacity: [1, 1, 0], offset: [0, 0.35, 1] },
      { duration: EXPAND_MS, easing: 'ease-out' },
    )
    // Das Ende liegt 4px außerhalb, dort zeichnet das Feld seinen Fokusring.
    panel.animate(
      { clipPath: [expandFrom(triggerRef.current, panel.getBoundingClientRect()), 'inset(-4px round 999px)'] },
      { duration: EXPAND_MS, easing: 'cubic-bezier(0.35, 0.1, 0.1, 1)' },
    )
  }, [open])

  const fadeOut = () => {
    const animation = rootRef.current?.animate(
      { opacity: [1, 0] },
      { duration: 120, easing: 'ease-out', fill: 'forwards' },
    )
    if (animation) animation.onfinish = () => setOpen(false)
  }

  if (!open) return null

  const seg = pathname.split('/')[1] || 'de'
  const locale = KNOWN_LOCALES.includes(seg) ? seg : 'de'

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[200] flex items-start justify-center px-4 pt-[8vh] pb-8 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) fadeOut() }}
    >
      <div ref={scrimRef} aria-hidden className="fixed inset-0 pointer-events-none bg-black/50 backdrop-blur-sm" />
      <div className="relative w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={fadeOut}
          aria-label="Suche schließen"
          className="absolute -top-1 right-0 -translate-y-full text-white/80 hover:text-white flex items-center gap-1 text-xs font-mono"
        >
          <X className="h-4 w-4" /> ESC
        </button>
        <div ref={panelRef} className="relative">
          <HomeSearch locale={locale} autoFocus />
          <div ref={coverRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[50px] rounded-full bg-background opacity-0 dark:bg-neutral-800" />
        </div>
      </div>
    </div>
  )
}
