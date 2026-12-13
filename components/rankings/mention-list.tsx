'use client'

import { useState, useEffect } from 'react'
import { X, ExternalLink } from 'lucide-react'
import { useTranslation } from '@/lib/i18n/context'

export interface MentionView {
  id: string
  excerpt: string | null
  mentionDate: string | null
  sourceTitle: string | null
  sourceMedium: string | null
  sourceUrl: string | null
}

function toSafeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function fmtDate(d: string | null): string {
  if (!d) return '—'
  try {
    return new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return '—'
  }
}

export function MentionList({ mentions }: { mentions: MentionView[] }) {
  const t = useTranslation()
  const [open, setOpen] = useState<MentionView | null>(null)
  // Volltext je Erwähnung, erst beim Öffnen geladen (Egress-Befund 2026-09-19,
  // s. getProductDetail). Fehlt der Schlüssel noch = lädt, null = kein Text.
  const [sourceText, setSourceText] = useState<Record<string, string | null>>({})

  const openMention = (m: MentionView) => {
    setOpen(m)
    if (m.id in sourceText) return
    fetch(`/api/rankings/mention-source/${m.id}`)
      .then((r) => (r.ok ? r.json() : { content: null }))
      .then((d: { content: string | null }) => setSourceText((prev) => ({ ...prev, [m.id]: d.content ?? null })))
      .catch(() => setSourceText((prev) => ({ ...prev, [m.id]: null })))
  }
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // nach Medium (Quelle) gruppieren
  const groups = new Map<string, MentionView[]>()
  for (const m of mentions) {
    const src = m.sourceMedium?.trim() || t('rankings.other_source')
    if (!groups.has(src)) groups.set(src, [])
    groups.get(src)!.push(m)
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)

  const toggle = (src: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(src)) next.delete(src); else next.add(src)
      return next
    })

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {sorted.map(([src, ms]) => (
          <button
            key={src}
            onClick={() => toggle(src)}
            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
              expanded.has(src) ? 'bg-foreground text-background border-foreground' : 'border-border text-foreground/80 hover:border-foreground'
            }`}
          >
            {src} <span className="opacity-60">({ms.length})</span>
          </button>
        ))}
        {sorted.length === 0 && <span className="text-muted-foreground text-sm">{t('rankings.no_evidence')}</span>}
      </div>

      {sorted.filter(([src]) => expanded.has(src)).map(([src, ms]) => (
        <div key={src} className="mt-3">
          <div className="text-xs font-semibold text-muted-foreground mb-1">{src}</div>
          <ul className="space-y-1">
            {ms.map((m, i) => (
              <li key={i}>
                <button
                  onClick={() => openMention(m)}
                  className="w-full flex items-baseline gap-2 text-left rounded-md border border-border px-2.5 py-1.5 text-sm hover:border-foreground transition-colors"
                >
                  <span className="text-foreground text-xs font-bold shrink-0 tabular-nums">{fmtDate(m.mentionDate)}</span>
                  <span className="font-semibold text-foreground truncate">{m.sourceTitle || (m.excerpt ? `„${m.excerpt}"` : src)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(null)}>
          <div className="bg-background rounded-2xl shadow-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 mb-3">
              <div>
                <div className="text-xs font-bold text-foreground tabular-nums">{fmtDate(open.mentionDate)}{open.sourceMedium ? ` · ${open.sourceMedium}` : ''}</div>
                <h3 className="text-lg font-bold leading-tight mt-0.5">{open.sourceTitle ?? 'Newsletter'}</h3>
              </div>
              <button onClick={() => setOpen(null)} className="shrink-0 text-muted-foreground/70 hover:text-foreground" aria-label="Schließen">
                <X className="w-5 h-5" />
              </button>
            </div>
            {open.excerpt && (
              <p className="text-sm font-semibold text-foreground border-l-2 border-[#CCFF00] pl-3 mb-4">„{open.excerpt}"</p>
            )}
            {!(open.id in sourceText)
              ? <p className="text-sm text-muted-foreground/70">Lädt…</p>
              : sourceText[open.id]
                ? <div className="text-sm text-foreground/80 leading-relaxed whitespace-pre-wrap">{sourceText[open.id]}</div>
                : <p className="text-sm text-muted-foreground/70">Kein Volltext verfügbar.</p>}
            {(() => {
              const safeUrl = toSafeHttpUrl(open.sourceUrl)
              return safeUrl ? (
                <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-foreground underline mt-4">
                  {t('rankings.to_original')} <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ) : null
            })()}
          </div>
        </div>
      )}
    </>
  )
}
