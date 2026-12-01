'use client'

import type { ReactNode } from 'react'
import { utcOffsetLabel } from '@/lib/scheduler/clock'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HOURS, MINUTES } from './types'

const FALLBACK_TIMEZONES = [
  'Europe/Berlin', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Denver',
  'America/Los_Angeles', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Dubai', 'Australia/Sydney',
  'Pacific/Auckland', 'UTC',
]

function timezoneGroups(): Array<{ region: string; zones: string[] }> {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
  const all = typeof supported === 'function' ? supported.call(Intl, 'timeZone') : FALLBACK_TIMEZONES
  // Etc/GMT±N raus: das POSIX-Vorzeichen ist invertiert (Etc/GMT-9 = UTC+9) und lädt zu Fehlgriffen ein;
  // Städte-Zonen tragen zudem die Sommerzeit. UTC bleibt als einzige Offset-Zone.
  const zones = [...all.filter((z) => !z.startsWith('Etc/')), ...(all.includes('UTC') ? [] : ['UTC'])]
  const groups = new Map<string, string[]>()
  for (const zone of zones) {
    const region = zone.includes('/') ? zone.split('/')[0] : 'Sonstige'
    groups.set(region, [...(groups.get(region) ?? []), zone])
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([region, list]) => ({ region, zones: list }))
}

function timeIn(zone: string): string {
  try {
    return new Date().toLocaleTimeString('de-DE', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
  } catch {
    return '–'
  }
}

export function TimezoneRow({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const groups = timezoneGroups()
  const known = groups.some((g) => g.zones.includes(value))
  return (
    <div className="space-y-3 pb-4 border-b">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Label className="text-base">Zeitzone des Zeitplans</Label>
          <p className="text-sm text-muted-foreground">
            Alle Uhrzeiten unten gelten in dieser Zone. Jetzt dort: {timeIn(value)} Uhr ({utcOffsetLabel(value) || 'Offset unbekannt'}).
            Auf Reisen umstellen, damit die Queue vor dem lokalen Morgen gefüllt ist.
          </p>
        </div>
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger className="w-[260px]">
            <SelectValue placeholder="Zeitzone wählen" />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            {!known && (
              <SelectGroup>
                <SelectLabel>Gespeichert</SelectLabel>
                <SelectItem value={value}>{value} ({utcOffsetLabel(value) || '?'})</SelectItem>
              </SelectGroup>
            )}
            {groups.map((group) => (
              <SelectGroup key={group.region}>
                <SelectLabel>{group.region}</SelectLabel>
                {group.zones.map((zone) => (
                  <SelectItem key={zone} value={zone}>{zone.replace(/_/g, ' ')} ({utcOffsetLabel(zone)})</SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

export function ScheduleRow({
  label,
  description,
  config,
  onChange,
  maxItemsField,
  timezone,
}: {
  label: ReactNode
  description: string
  config: { enabled: boolean; hour: number; minute: number; maxItems?: number }
  onChange: (config: { enabled: boolean; hour: number; minute: number; maxItems?: number }) => void
  maxItemsField?: { label: string; min: number; max: number }
  timezone: string
}) {
  return (
    <div className="space-y-3 pb-4 border-b">
      <div className="flex items-center justify-between">
        <div>
          <Label className="text-base">{label}</Label>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <Switch
          checked={config.enabled}
          onCheckedChange={(enabled) => onChange({ ...config, enabled })}
        />
      </div>
      {config.enabled && (
        <div className="flex items-center gap-2">
          <Select
            value={config.hour.toString()}
            onValueChange={(value) => onChange({ ...config, hour: parseInt(value) })}
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOURS.map((hour) => (
                <SelectItem key={hour} value={hour.toString()}>
                  {hour.toString().padStart(2, '0')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">:</span>
          <Select
            value={config.minute.toString()}
            onValueChange={(value) => onChange({ ...config, minute: parseInt(value) })}
          >
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MINUTES.map((minute) => (
                <SelectItem key={minute} value={minute.toString()}>
                  {minute.toString().padStart(2, '0')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-sm text-muted-foreground">Uhr ({timezone})</span>
        </div>
      )}
      {config.enabled && maxItemsField && (
        <div className="flex items-center gap-2">
          <Label className="text-sm text-muted-foreground">{maxItemsField.label}</Label>
          <Input
            type="number"
            min={maxItemsField.min}
            max={maxItemsField.max}
            value={config.maxItems ?? maxItemsField.min}
            onChange={(e) => {
              const n = parseInt(e.target.value)
              onChange({
                ...config,
                maxItems: Number.isFinite(n)
                  ? Math.max(maxItemsField.min, Math.min(maxItemsField.max, n))
                  : maxItemsField.min,
              })
            }}
            className="w-20"
          />
        </div>
      )}
    </div>
  )
}
