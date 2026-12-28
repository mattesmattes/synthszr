import type { ReactNode } from 'react'

const bar = 'block rounded-full bg-foreground/10'
const card = 'rounded-lg border border-border bg-background p-4 shadow-sm'

/** Textzeilen in der Zeilenhöhe des echten Texts (text-sm leading-relaxed). */
function Lines({ widths }: { widths: string[] }) {
  return widths.map((width, i) => (
    <span key={i} className="flex h-[23px] items-center">
      <span className={`${bar} h-2.5`} style={{ width }} />
    </span>
  ))
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <span className={`${bar} mb-3 h-4`} style={{ width: title }} />
      {children}
    </section>
  )
}

/**
 * Übergabe vom Platzhalter an die Analyse in den Synthszr-Fenstern.
 *
 * Solange geladen wird, stehen graue Flächen im Aufbau der Analyse da; ist sie
 * fertig, blenden beide übereinander. Der Platzhalter liegt absolut, damit er die
 * Höhe des fertigen Inhalts nie mitbestimmt. `grid-cols-1` hält die Spalte auf
 * Fensterbreite; ohne sie wächst sie mit der längsten Zeile über den Rand.
 *
 * `lead` ist der oberste Block: börsennotierte Firmen beginnen mit der
 * Zusammenfassung und enden mit dem Vote, Premarket beginnt mit dem Vote.
 */
export function SynthesisHandoff({ loading, lead, children }: {
  loading: boolean
  lead: 'summary' | 'vote'
  children: ReactNode
}) {
  const vote = (
    <Section title="6.5rem">
      <div className={card}>
        <span className={`${bar} mb-2 h-6 w-32`} />
        <Lines widths={['97%', '92%', '54%']} />
      </div>
    </Section>
  )

  return (
    <div className="relative grid min-h-full grid-cols-1">
      <div
        aria-hidden
        className={`absolute inset-0 overflow-hidden transition-[opacity,visibility] duration-200 ${loading ? '' : 'invisible opacity-0'}`}
      >
        <div className="flex animate-pulse flex-col gap-6">
          {lead === 'vote' ? vote : (
            <Section title="9.5rem">
              <div className={card}>
                <Lines widths={['98%', '94%', '97%', '91%', '62%']} />
              </div>
            </Section>
          )}
          <Section title="7.5rem">
            <div className="space-y-2 pl-5">
              <Lines widths={['88%', '94%', '79%', '91%', '84%']} />
            </div>
          </Section>
          <Section title="6.5rem">
            <div className="grid gap-4 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className={card}>
                  <Lines widths={['40%', '96%', '90%', '94%', '70%']} />
                </div>
              ))}
            </div>
          </Section>
          {lead === 'summary' && vote}
        </div>
      </div>
      {!loading && <div className="animate-in fade-in-0 duration-200">{children}</div>}
    </div>
  )
}
