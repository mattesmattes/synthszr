import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth/session'
import { createAdminClient } from '@/lib/supabase/admin'
import type { HealthResult } from '@/lib/health/check'
import type { CacheHealth } from '@/lib/health/cache-check'
import {
  HEALTH_HISTORY_SETTINGS_KEY,
  buildHealthStatusBars,
  type HealthHistoryDay,
} from '@/lib/health/history'

/**
 * Letztes Ergebnis der Verfügbarkeitsprüfung für das Banner im Admin.
 * Geschrieben wird es vom Cron (app/api/cron/health-check), gespeichert in
 * `settings` unter health_check_last (sowie 30-Tage-Historie unter health_check_history).
 */
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Nicht autorisiert' }, { status: 401 })

  try {
    const supabase = createAdminClient()
    const { data: rows } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', ['health_check_last', HEALTH_HISTORY_SETTINGS_KEY])

    const lastRow = (rows ?? []).find((r) => r.key === 'health_check_last')
    const histRow = (rows ?? []).find((r) => r.key === HEALTH_HISTORY_SETTINGS_KEY)
    const health = (lastRow?.value ?? null) as (HealthResult & { cache?: CacheHealth }) | null
    const rawHistory = Array.isArray(histRow?.value)
      ? (histRow.value as HealthHistoryDay[])
      : []

    if (!health) {
      return NextResponse.json({
        state: 'unbekannt',
        history: buildHealthStatusBars(rawHistory, null),
      })
    }

    // Älter als neun Stunden heisst: der Cron (alle vier Stunden) kommt nicht
    // durch. Ein veraltetes "alles gruen" waere schlimmer als keine Anzeige.
    const alterMs = Date.now() - new Date(health.checkedAt).getTime()
    const veraltet = alterMs > 9 * 60 * 60 * 1000

    return NextResponse.json({
      state: veraltet ? 'veraltet' : health.healthy ? 'ok' : 'fehler',
      checked: health.checked,
      failed: health.failed,
      // Ohne diese Zeile stuende das Banner bei einem reinen Cache-Ausfall auf
      // rot, ohne einen Grund zu nennen: failed waere leer.
      cache: health.cache ?? null,
      checkedAt: health.checkedAt,
      history: buildHealthStatusBars(rawHistory, health),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unbekannter Fehler'
    console.error('[HealthStatus]', err)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
