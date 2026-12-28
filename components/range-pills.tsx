'use client'

/** Abstand zwischen den Pillen (gap-1), geht in die Rechnung unten ein. */
const GAP = '4px'

/** clip-path, der von `count` gleich breiten Spalten nur Spalte `index` zeigt. */
export function pillWindow(index: number, count: number): string {
  const columns = (n: number) => `calc(${n} * (100% + ${GAP}) / ${count})`
  return `inset(0 ${columns(count - 1 - index)} 0 ${columns(index)} round 999px)`
}

/**
 * Zeitraum-Auswahl der Charts. Die Markierung gleitet zur neuen Auswahl.
 *
 * Über den Pillen liegt eine zweite, dunkel eingefärbte Fassung; sichtbar ist
 * davon nur das Fenster über der aktiven Spalte. So wechselt auch der Text seine
 * Farbe genau an der wandernden Kante. Gleich breite Spalten machen die Position
 * berechenbar, ohne im Browser zu messen.
 */
export function RangePills<T extends number>({ options, value, onChange }: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  const grid = 'grid grid-flow-col auto-cols-fr gap-1'
  const pill = 'px-2 py-0.5 rounded-full border text-center text-[11px] whitespace-nowrap'
  const active = options.findIndex((option) => option.value === value)

  return (
    <div role="group" className="relative shrink-0">
      <div className={grid}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={`${pill} border-border text-foreground/80 transition-colors hover:border-foreground`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div
        aria-hidden
        className={`${grid} pointer-events-none absolute inset-0 bg-foreground text-background transition-[clip-path] duration-250 ease-glide motion-reduce:transition-none`}
        style={{ clipPath: pillWindow(active, options.length) }}
      >
        {options.map((option) => (
          <span key={option.value} className={`${pill} border-transparent`}>{option.label}</span>
        ))}
      </div>
    </div>
  )
}
