'use client'

import { useEffect, useState } from 'react'
import {
  ANALYTICS_OPTOUT_EVENT,
  isAnalyticsOptedOut,
  isDntEnabled,
  setAnalyticsOptOut,
} from '@/lib/consent'

interface ToggleCopy {
  label: string
  statusActive: string
  statusOptedOut: string
  statusDnt: string
}

const COPY: Record<string, ToggleCopy> = {
  de: {
    label: 'Anonyme Reichweitenmessung (Umami & interne Zählung)',
    statusActive: 'Aktiv (cookiefrei, ohne Speicherung von IP-Adressen). Ein Klick deaktiviert die Messung sofort.',
    statusOptedOut: 'Widerspruch aktiv — in diesem Browser findet keine Reichweitenmessung statt.',
    statusDnt: 'Do Not Track (DNT) oder Global Privacy Control (GPC) ist in Ihrem Browser aktiv — die Messung ist automatisch deaktiviert.',
  },
  en: {
    label: 'Anonymous usage analytics (Umami & first-party counter)',
    statusActive: 'Active (cookie-free, no IP addresses stored). Click the switch to disable immediately.',
    statusOptedOut: 'Opt-out active — no usage analytics run in this browser.',
    statusDnt: 'Do Not Track (DNT) or Global Privacy Control (GPC) is enabled in your browser — analytics are automatically disabled.',
  },
  fr: {
    label: "Mesure d'audience anonyme (Umami & compteur interne)",
    statusActive: 'Active (sans cookies, sans stockage d’adresses IP). Un clic désactive immédiatement la mesure.',
    statusOptedOut: "Opposition active — aucune mesure d'audience n'est effectuée dans ce navigateur.",
    statusDnt: 'Do Not Track (DNT) ou Global Privacy Control (GPC) est actif dans votre navigateur — la mesure est automatiquement désactivée.',
  },
  cs: {
    label: 'Anonymní měření návštěvnosti (Umami a interní měření)',
    statusActive: 'Aktivní (bez cookies a bez ukládání IP adres). Kliknutím měření okamžitě vypnete.',
    statusOptedOut: 'Námitka je aktivní — v tomto prohlížeči neprobíhá žádné měření návštěvnosti.',
    statusDnt: 'Ve vašem prohlížeči je aktivní Do Not Track (DNT) nebo Global Privacy Control (GPC) — měření je automaticky vypnuto.',
  },
  nds: {
    label: 'Anonyme Besökerstatistik (Umami & interne Tellen)',
    statusActive: 'Aktiv (ahn Cookies, ahn IP-Adressen to spiekern). Mit een Klick warrt dat Meten foorts utmaakt.',
    statusOptedOut: 'Wedderspröök is aktiv — in dissen Browser warrt nix meten.',
    statusDnt: 'Do Not Track (DNT) oder Global Privacy Control (GPC) is in dien Browser aktiv — dat Meten is automaatsch ut.',
  },
}

export function AnalyticsOptOutToggle({ locale }: { locale: string }) {
  const [mounted, setMounted] = useState(false)
  const [optedOut, setOptedOut] = useState(false)
  const [dnt, setDnt] = useState(false)

  useEffect(() => {
    const sync = () => {
      setOptedOut(isAnalyticsOptedOut())
      setDnt(isDntEnabled())
    }
    sync()
    setMounted(true)

    window.addEventListener(ANALYTICS_OPTOUT_EVENT, sync)
    return () => {
      window.removeEventListener(ANALYTICS_OPTOUT_EVENT, sync)
    }
  }, [])

  const copy = COPY[locale] ?? COPY.en
  const isActive = mounted && !dnt && !optedOut

  const handleToggle = () => {
    if (dnt) return
    const nextOptedOut = isActive
    setAnalyticsOptOut(nextOptedOut)
    setOptedOut(nextOptedOut)
  }

  const statusText = !mounted
    ? copy.statusActive
    : dnt
      ? copy.statusDnt
      : optedOut
        ? copy.statusOptedOut
        : copy.statusActive

  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-muted/30 p-4">
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{copy.label}</p>
        <p className="text-xs text-muted-foreground">{statusText}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isActive}
        aria-label={copy.label}
        disabled={!mounted || dnt}
        onClick={handleToggle}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
          isActive ? 'bg-primary' : 'bg-muted-foreground/30'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            isActive ? 'translate-x-[18px]' : 'translate-x-0.5'
          }`}
        />
      </button>
    </div>
  )
}
