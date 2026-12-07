'use client'

import * as React from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type StatusBarLevel = 'operational' | 'degraded' | 'down' | 'unknown'

export interface StatusBarDay {
  date: string
  status: StatusBarLevel
  summary?: string
  details?: string[]
}

interface StatusBarsProps {
  label: string
  days: StatusBarDay[]
  className?: string
}

const LEVEL_STYLES: Record<StatusBarLevel, { bar: string; dot: string; label: string }> = {
  operational: {
    bar: 'bg-emerald-500/85 hover:bg-emerald-500 focus-visible:bg-emerald-500',
    dot: 'bg-emerald-500',
    label: 'Stabil',
  },
  degraded: {
    bar: 'bg-amber-500/85 hover:bg-amber-500 focus-visible:bg-amber-500',
    dot: 'bg-amber-500',
    label: 'Eingeschränkt',
  },
  down: {
    bar: 'bg-red-500/85 hover:bg-red-500 focus-visible:bg-red-500',
    dot: 'bg-red-500',
    label: 'Störung',
  },
  unknown: {
    bar: 'bg-muted-foreground/25 hover:bg-muted-foreground/45 focus-visible:bg-muted-foreground/45',
    dot: 'bg-muted-foreground/50',
    label: 'Keine Daten',
  },
}

function formatDateDe(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return dt.toLocaleDateString('de-DE', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

export function StatusBars({ label, days, className }: StatusBarsProps) {
  const buttonRefs = React.useRef<Array<HTMLButtonElement | null>>([])

  const observed = days.filter((d) => d.status !== 'unknown')
  const operationalCount = observed.filter((d) => d.status === 'operational').length
  const uptime = observed.length > 0
    ? `${(Math.round((operationalCount / observed.length) * 1000) / 10).toFixed(1).replace('.', ',')} %`
    : 'k. A.'

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const nextIdx =
      e.key === 'ArrowLeft'
        ? Math.max(0, idx - 1)
        : e.key === 'ArrowRight'
        ? Math.min(days.length - 1, idx + 1)
        : e.key === 'Home'
        ? 0
        : days.length - 1
    buttonRefs.current[nextIdx]?.focus()
  }

  return (
    <div data-slot="status-bars" className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground/90">{label}</span>
        <span className="font-mono tabular-nums text-muted-foreground">
          {uptime}
        </span>
      </div>

      <TooltipProvider delayDuration={60}>
        <div
          role="list"
          aria-label={label}
          className="flex h-6 items-stretch gap-[3px]"
        >
          {days.map((day, idx) => {
            const style = LEVEL_STYLES[day.status]
            const dateLabel = formatDateDe(day.date)
            return (
              <Tooltip key={day.date}>
                <TooltipTrigger asChild>
                  <button
                    ref={(el) => {
                      buttonRefs.current[idx] = el
                    }}
                    role="listitem"
                    type="button"
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    aria-label={`${dateLabel}: ${style.label}${day.summary ? `, ${day.summary}` : ''}`}
                    className={cn(
                      'flex-1 min-w-[4px] rounded-[2px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring hover:scale-y-110 focus-visible:scale-y-110',
                      style.bar,
                    )}
                  />
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6} className="max-w-xs space-y-1 px-2.5 py-2 text-left">
                  <div className="flex items-center gap-1.5 font-medium">
                    <span className={cn('inline-block h-1.5 w-1.5 rounded-full shrink-0', style.dot)} />
                    <span>{dateLabel}</span>
                    <span className="opacity-70">· {style.label}</span>
                  </div>
                  {day.summary && (
                    <div className="text-[11px] opacity-90">{day.summary}</div>
                  )}
                  {day.details && day.details.length > 0 && (
                    <ul className="space-y-0.5 border-t border-background/20 pt-1 text-[11px] opacity-80">
                      {day.details.map((line, i) => (
                        <li key={i} className="truncate">
                          {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </TooltipProvider>

      {days.length > 1 && (
        <div className="flex items-center justify-between text-[10px] text-muted-foreground/80">
          <span>vor {days.length} Tagen</span>
          <span>Heute</span>
        </div>
      )}
    </div>
  )
}
