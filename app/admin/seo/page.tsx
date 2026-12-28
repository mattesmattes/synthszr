import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth/session'
import { connectionDate } from '@/lib/seo/monitor/access'
import { getDashboard } from '@/lib/seo/monitor/store'
import { Traffic } from './traffic'
import { ImportStatus } from './import-status'

export const dynamic = 'force-dynamic'

const errors: Record<string, string> = {
  owner: 'Das Google-Konto stimmt nicht mit dem freigegebenen Konto überein.',
  invalid: 'Die Google-Freigabe wurde abgebrochen oder ist abgelaufen.',
  token: 'Google hat keinen dauerhaften Lesezugriff erteilt.',
  failed: 'Die Verbindung zur Search Console konnte nicht bestätigt werden.',
}
const num = (n: number, digits = 0) => n.toLocaleString('de-DE', { maximumFractionDigits: digits, minimumFractionDigits: digits })
const date = (day: string) => new Date(day).toLocaleDateString('de-DE', { timeZone: 'UTC' })
const signed = (n: number) => (n > 0 ? '+' : '') + num(n, 2)

export default async function SeoPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  if (!(await getSession())?.isAdmin) redirect('/login')
  const [{ days, deployments, sync, tests }, connected, { google }, requestHeaders] = await Promise.all([
    getDashboard(), connectionDate(), searchParams, headers(),
  ])
  const base = new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000')
  const sameHost = base.host === requestHeaders.get('host')
  const latest = days.at(-1)
  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 md:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">SEO · Google Search Console</h1>
          <p className="mt-1 text-sm text-muted-foreground">www.synthszr.com
            {latest && ' · Daten bis ' + date(latest.day)}
            {latest?.source === 'export' && ' · CSV-Export'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {connected && <ImportStatus sync={sync} connected={connected} />}
          <a className={connected ? 'text-xs underline underline-offset-4' : 'rounded-lg bg-primary px-4 py-2 text-primary-foreground'}
            href={sameHost ? '/api/admin/seo/connect' : base.origin + '/admin/seo'}>
            {connected ? 'Neu verbinden' : 'Search Console verbinden'}
          </a>
        </div>
      </header>
      {connected && <p className="text-xs text-muted-foreground">
        Täglicher Abruf ab 08 Uhr UTC. Im Google-Testmodus läuft diese Freigabe nach sieben Tagen ab
        {' '}(voraussichtlich am {date(new Date(Date.parse(connected) + 7 * 86400000).toISOString())}).
        Über „Neu verbinden“ lässt sich der Zugriff erneuern.
      </p>}
      {google && Object.hasOwn(errors, google) && <p role="alert" className="text-sm text-red-600">{errors[google]}</p>}
      {(!connected || sync?.error || sync?.inspectionError) && <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        {!connected && <p>Für den täglichen Import bitte den lesenden Zugriff auf Google bestätigen.</p>}
        {sync?.error && <p>Import unterbrochen · {sync.error}</p>}
        {sync?.inspectionError && <p>URL-Prüfung unterbrochen · {sync.inspectionError}</p>}
      </div>}
      <Traffic days={days} deployments={deployments} />
      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">Titeltests im Lexikon</h2>
        <p className="text-sm text-muted-foreground">Seit 28. Dezember 2026 · Feste Seitenpaare je Sprache, alle Geräte. Die Filter oben gelten nur für den Traffic.</p>
        <div className="grid gap-4 xl:grid-cols-2">
          {tests.map(t => (
            <article key={t.lang} className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">{t.lang === 'de' ? 'Deutsch' : 'Englisch'} · {t.total} Paare</h3>
                <span className="text-xs text-muted-foreground">{t.recrawled} / {2 * t.total} Seiten erneut gecrawlt</span>
              </div>
              <div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-blue-600" style={{ width: (t.checked / t.total * 100) + '%' }} /></div>
                <p className="mt-2 text-xs text-muted-foreground">{t.checked} Paare beidseitig gecrawlt · {t.matched} Paare auswertbar</p>
              </div>
              <div className="text-sm">
                <p className="font-medium">{t.reason || (t.effect === 0 ? 'Gleiche CTR-Entwicklung'
                  : t.effect! > 0 ? 'Tendenz zum früheren Titel' : 'Tendenz zum aktuellen Titel')}</p>
                {t.effect !== null && t.rankEffect !== null && <p className="mt-1">
                  CTR-Differenz {signed(t.effect)} Prozentpunkte · Positionsdifferenz {signed(t.rankEffect)}
                </p>}
                <p className="mt-2 text-xs text-muted-foreground">
                  {t.lang === 'de' ? 'A „Was ist …?“ · B „… — einfach erklärt“' : 'A „What is …?“ · B „… — explained“'}
                </p>
              </div>
              {t.matched > 0 && t.first && t.latest && <div className="overflow-x-auto">
                <p className="mb-2 text-xs text-muted-foreground">{date(t.first)} – {date(t.latest)} gegenüber 14.–20.12.2026</p>
                <table className="w-full text-right text-xs tabular-nums">
                  <thead><tr className="text-muted-foreground"><th className="text-left">Gruppe</th><th>Klicks</th><th>Impr.</th><th>CTR</th><th>Pos.</th></tr></thead>
                  <tbody>{t.results.flatMap((arm, i) => [arm.before, arm.after].map((row, j) => (
                    <tr key={i + '-' + j} className="border-t"><td className="py-2 text-left">{i ? 'B' : 'A'} · {j ? '28 Tage' : 'Basis'}</td>
                      <td>{num(row.clicks)}</td><td>{num(row.impressions)}</td><td>{num(row.ctr, 2)} %</td><td>{num(row.position, 1)}</td>
                    </tr>
                  )))}</tbody>
                </table>
              </div>}
            </article>
          ))}
        </div>
        <details className="rounded-lg border bg-card p-4 text-sm">
          <summary className="cursor-pointer font-medium">Wie wird der Titeltest ausgewertet?</summary>
          <div className="mt-3 max-w-3xl space-y-2 leading-relaxed text-muted-foreground">
            <p>Für beide Seiten eines Paars muss Google nach dem Deployment einen erfolgreichen Crawl der kanonischen URL bestätigen. Ein Crawl belegt noch keine Übernahme des Titels im Suchergebnis.</p>
            <p>Beide URLs brauchen Impressionen in der Basiswoche vom 14. bis 20. Dezember und in den letzten 28 vollständigen Tagen nach dem Crawl. Für die Tendenz müssen mindestens 60 % der Paare und je Gruppe und Zeitraum 50 Klicks vorliegen. Verschiebt sich die relative Position um mehr als zwei Plätze, bleibt die Tendenz offen.</p>
            <p>Die CTR ergibt sich aus Klicks geteilt durch Impressionen. Die Position wird nach Impressionen gewichtet. Verglichen wird die Änderung von B abzüglich der Änderung von A. Ein positiver CTR-Wert spricht für B. Die Tendenz ist beschreibend. Feiertage und Änderungen der Suchergebnisse können sie beeinflussen. Titel bleiben unverändert.</p>
          </div>
        </details>
      </section>
    </div>
  )
}
