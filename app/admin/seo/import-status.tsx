'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import type { Sync } from '@/lib/seo/monitor/store'

export function ImportStatus({ sync, connected }: { sync: Sync | null; connected: string }) {
  const router = useRouter()
  const busy = !sync?.error && !sync?.inspectionError && (!sync?.finished || sync.finished < connected ||
    (sync.started && sync.started > sync.finished) || !!sync.backlog || !!sync.inspections)
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') router.refresh() }, 20000)
    return () => clearInterval(timer)
  }, [busy, router])
  return <span className="text-xs text-muted-foreground" role="status">
    {busy ? 'Import läuft' + (sync?.backlog ? ' · noch ' + sync.backlog + ' Tage' : '')
      + (sync?.inspections ? ' · ' + sync.inspections + ' URLs offen' : '')
      : sync?.lastImport ? 'Zuletzt abgerufen am ' + new Date(sync.lastImport).toLocaleString('de-DE', {
        timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short',
      }) : 'Abruf ausstehend'}
  </span>
}
