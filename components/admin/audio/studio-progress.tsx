'use client'

import { AlertTriangle, CheckCircle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { running, type useStudioProduction, type StudioJob } from './use-studio-production'
import type { StudioPhase } from '@/lib/podcast/studio-phases'

const phases: Record<StudioPhase, [number, string]> = {
  queued: [0, 'Auftrag gespeichert'],
  preparing: [0, 'Beitrag und Episodengedächtnis laden'],
  directing: [0, 'Tagesregie und Einstieg planen'],
  writing: [0, 'Dialog schreiben'],
  dialogue: [0, 'Dialog und Wortwitz überarbeiten'],
  bridge: [0, 'Zwischenspiel einbauen'],
  reviewing: [0, 'Skript und Zeitbudget prüfen'],
  audio_pending: [1, 'Skript geprüft · Aufnahme wartet auf den nächsten Minutenlauf'],
  recording: [1, 'Stimmen aufnehmen und prüfen'],
  mix_pending: [2, 'Aufnahme fertig · Mix wartet auf den nächsten Minutenlauf'],
  mixing: [2, 'Stimmen, Intro, Zwischenspiel und Outro mischen'],
  saving: [2, 'Fertige Aufnahme speichern'],
  memory: [3, 'Episodengedächtnis und Shownotes aktualisieren'],
  done: [3, 'Produktion abgeschlossen'],
}

function description(job: StudioJob) {
  const text = phases[job.studio_phase]?.[1] ?? 'Auftrag gespeichert'
  if (job.status === 'failed') return 'Gestoppt · ' + text
  if (job.studio_phase === 'recording') return text + ' · ' + job.current_line + ' von ' + job.total_lines + ' Zeilen'
  if (job.studio_phase === 'done') return job.script_request.testRun ? 'Testaufnahme fertig' : 'Podcast fertig und mit dem Beitrag verknüpft'
  return text
}

export function StudioProgress({ studio, title, disabled }: {
  studio: ReturnType<typeof useStudioProduction>
  title?: string
  disabled: boolean
}) {
  const { job, checking, starting, delayed, loaded, openResult } = studio
  if (starting || !job) {
    if (!starting && !checking && !delayed) return null
    return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      {starting ? 'Studio-Auftrag wird gespeichert …' : delayed ? 'Status vorübergehend nicht verfügbar. Neuer Versuch läuft …' : 'Studio-Status wird geladen …'}
    </p>
  }
  const active = running(job)
  const failed = job.status === 'failed'
  const step = phases[job.studio_phase]?.[0] ?? 0
  return (
    <section aria-label="Podcast-Produktion" className={`rounded-lg border bg-background px-4 py-3 text-sm ${active ? 'sticky top-2 z-20 shadow-sm' : ''}`}>
      <div className="flex items-center gap-3">
        {active ? <Loader2 className="size-4 shrink-0 animate-spin" /> : failed ? <AlertTriangle className="size-4 shrink-0 text-destructive" /> : <CheckCircle className="size-4 shrink-0 text-green-600" />}
        <div className="min-w-0 flex-1">
          <p role="status" className="font-medium">{description(job)}</p>
          <p className="truncate text-xs text-muted-foreground">
            {job.script_request.testRun ? 'Testlauf · ' : ''}{title || 'Studio-Auftrag'} · {new Date(job.created_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} · {job.script_request.locale.toUpperCase()} · {job.script_request.durationMinutes} Min.
          </p>
        </div>
        {active && <span className="font-medium tabular-nums">{job.progress} %</span>}
        {failed && (
          <Button
            size="sm"
            disabled={checking || disabled || studio.resuming}
            onClick={() => { void studio.resume() }}
          >
            {studio.resuming ? <><Loader2 className="mr-1.5 size-3.5 animate-spin" />Setze fort …</> : 'Ab hier fortsetzen'}
          </Button>
        )}
        {!active && !loaded && <Button variant="outline" size="sm" disabled={checking || disabled} onClick={openResult}>{failed ? 'Auftrag laden' : 'Ergebnis laden'}</Button>}
      </div>
      {active && <>
        <div aria-label="Produktionsfortschritt" role="progressbar" aria-valuenow={job.progress} className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: job.progress + '%' }} />
        </div>
        <div className="mt-1 grid grid-cols-4 text-xs">
          {['Skript', 'Aufnahme', 'Mix', 'Abschluss'].map((label, i) => (
            <span key={label} aria-current={i === step ? 'step' : undefined} className={i === step ? 'font-semibold' : 'text-muted-foreground'}>{label}</span>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Läuft auf dem Server. Du kannst den Tab schließen.</p>
      </>}
      {job.error_message && <p role="alert" className="mt-2 break-words text-destructive">{job.error_message}</p>}
      {delayed && <p role="status" className="mt-2">Letzter bekannter Stand. Verbindung wird wiederhergestellt …</p>}
    </section>
  )
}
