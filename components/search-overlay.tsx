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
  // noch, ohne ihn spränge die Box mitten in der Animation auf.
  loading: () => <div className="mb-8 h-[50px] rounded-full border border-border bg-background" />,
})

const KNOWN_LOCALES = ['de', 'en', 'cs', 'nds', 'fr']

/**
 * Globales Such-Overlay: hört seitenübergreifend auf das 'synthszr-search-open'-
 * Event (vom "Search"-Button im BloomLanguageSwitcher) und blendet die Suche als
 * Modal-Layer ein. Vorher lauschte nur die Homepage (home-hero) → auf /rankings &
 * anderen Seiten öffnete die Suche nicht. Im Root-Layout gemountet = überall aktiv.
 *
 * `detail` des Events ist das Rechteck des Knopfs: die Box wächst daraus heraus.
 */
export function SearchOverlay() {
  const [open, setOpen] = useState(false)
  const pathname = usePathname()
  const triggerRef = useRef<DOMRect | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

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
  // aus den Treffern INNERHALB dieser Box aufgeht. Das Ende liegt 64px außerhalb,
  // damit der Schatten nicht erst nach der Animation aufspringt.
  useLayoutEffect(() => {
    if (!open) return
    rootRef.current?.animate({ opacity: [0, 1] }, { duration: 150, easing: 'ease-out' })
    const panel = panelRef.current
    if (!panel || !triggerRef.current) return
    if (prefersReducedMotion()) return
    panel.animate(
      { clipPath: [expandFrom(triggerRef.current, panel.getBoundingClientRect()), 'inset(-64px round 16px)'] },
      { duration: 280, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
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
      className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-sm flex items-start justify-center px-4 pt-[8vh] overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) fadeOut() }}
    >
      <div className="relative w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={fadeOut}
          aria-label="Suche schließen"
          className="absolute -top-1 right-0 -translate-y-full text-white/80 hover:text-white flex items-center gap-1 text-xs font-mono"
        >
          <X className="h-4 w-4" /> ESC
        </button>
        <div ref={panelRef} className="rounded-2xl bg-background p-4 shadow-2xl">
          <HomeSearch locale={locale} autoFocus />
        </div>
      </div>
    </div>
  )
}
