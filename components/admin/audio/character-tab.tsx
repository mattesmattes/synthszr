'use client'

import type { Dispatch, SetStateAction } from 'react'
import { useConfirm } from '@/components/admin/admin-feedback'
import { Info, Loader2, RotateCcw, Sparkles, Users } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { DimensionBar, PersonalityMap, PersonalityPipeline } from './personality-visuals'
import {
  DEFAULT_MOMENT_STYLE,
  MOMENT_TYPE_STYLES,
  PHASE_LABELS,
  PODCAST_LOCALES,
  type PersonalityState,
} from './types'

interface CharacterTabProps {
  personalityLoading: boolean
  personality: PersonalityState | null
  personalityMap: Record<string, PersonalityState>
  personalityLocale: string
  setPersonalityLocale: (loc: string) => void
  setPersonalityMap: Dispatch<SetStateAction<Record<string, PersonalityState>>>
  fetchPersonality: () => void
  updateRelationship: (updates: Record<string, unknown>) => Promise<void>
}

export function CharacterTab({
  personalityLoading,
  personality,
  personalityMap,
  personalityLocale,
  setPersonalityLocale,
  setPersonalityMap,
  fetchPersonality,
  updateRelationship,
}: CharacterTabProps) {
  const confirmDialog = useConfirm()

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Podcast-Persönlichkeiten
          </CardTitle>
          <CardDescription>
            HOST und GUEST entwickeln sich von Episode zu Episode weiter. Persönlichkeitsdimensionen driften per Random Walk zu phasenbasierten Zielen.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {personalityLoading ? (
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm text-muted-foreground">Lade Persönlichkeitsdaten...</span>
            </div>
          ) : (
            <>
              {/* Locale Switcher + Status Bar */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 mr-2">
                  {PODCAST_LOCALES.map((loc) => {
                    const hasData = !!personalityMap[loc.code]
                    return (
                      <Button
                        key={loc.code}
                        variant={personalityLocale === loc.code ? 'default' : 'outline'}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setPersonalityLocale(loc.code)}
                      >
                        {loc.code.toUpperCase()}
                        {hasData && <span className="ml-1 text-[9px] opacity-60">({personalityMap[loc.code].episode_count})</span>}
                      </Button>
                    )
                  })}
                </div>
                <Badge variant="default" className="text-sm">
                  Episode #{personality ? personality.episode_count : 0}
                </Badge>
                {personality?.host_name && (
                  <Badge variant="outline" className="text-sm border-blue-500/50 text-blue-600">
                    Host: {personality.host_name}
                  </Badge>
                )}
                <Badge variant="secondary" className="text-sm">
                  {PHASE_LABELS[personality?.relationship_phase || 'strangers']}
                </Badge>
                {personality?.current_mood && (() => {
                  const moodConfig: Record<string, { label: string; className: string }> = {
                    euphoric: { label: 'Euphorisch', className: 'border-yellow-400 text-yellow-600 bg-yellow-50 dark:bg-yellow-950/30' },
                    optimistic: { label: 'Optimistisch', className: 'border-green-400 text-green-600 bg-green-50 dark:bg-green-950/30' },
                    neutral: { label: 'Neutral', className: 'border-gray-400 text-gray-600 bg-gray-50 dark:bg-gray-800/30' },
                    negative: { label: 'Negativ', className: 'border-red-400 text-red-600 bg-red-50 dark:bg-red-950/30' },
                  }
                  const cfg = moodConfig[personality.current_mood] || moodConfig.optimistic
                  return (
                    <Badge variant="outline" className={`text-sm ${cfg.className}`}>
                      Mood: {cfg.label}
                    </Badge>
                  )
                })()}
                {personality && personality.inside_joke_count > 0 && (
                  <Badge variant="outline" className="text-sm">
                    {personality.inside_joke_count} Inside Jokes
                  </Badge>
                )}
                <Button variant="ghost" size="sm" onClick={fetchPersonality} className="ml-auto">
                  <Loader2 className={`h-3 w-3 mr-1 ${personalityLoading ? 'animate-spin' : ''}`} />
                  Aktualisieren
                </Button>
              </div>

              {/* Personality Map */}
              <div className="border rounded-lg p-4 bg-background">
                <PersonalityMap personality={personality} />
              </div>

              {/* Stats Grid */}
              <div className="grid gap-4 sm:grid-cols-2">
                {/* Comfort Meter */}
                <div className={`space-y-2 p-4 rounded-lg border ${personality?.relationship_paused ? 'opacity-50' : ''}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm font-medium">Komfort-Level</Label>
                      {personality?.relationship_paused && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-amber-600 border-amber-300">pausiert</Badge>
                      )}
                    </div>
                    <span className="text-sm font-mono text-muted-foreground">
                      {Math.round((personality?.mutual_comfort ?? 0.2) * 100)}%
                    </span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-green-500 transition-all duration-500"
                      style={{ width: `${(personality?.mutual_comfort ?? 0.2) * 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Bestimmt den Phasenübergang (Fremde → Bekannte → Kollegen → ...)
                  </p>
                </div>

                {/* Flirtation Meter — editable */}
                <div className={`space-y-2 p-4 rounded-lg border ${personality?.relationship_paused ? 'opacity-50' : ''}`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Label className="text-sm font-medium">Flirt-Tendenz</Label>
                      {personality?.relationship_paused && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-amber-600 border-amber-300">pausiert</Badge>
                      )}
                    </div>
                    <span className="text-sm font-mono text-muted-foreground">
                      {Math.round((personality?.flirtation_tendency ?? 0) * 100)}%
                    </span>
                  </div>
                  <Slider
                    value={[Math.round((personality?.flirtation_tendency ?? 0) * 100)]}
                    min={0}
                    max={100}
                    step={5}
                    disabled={!personality || personality.relationship_paused}
                    onValueChange={(value) => {
                      if (personality) {
                        setPersonalityMap(prev => ({ ...prev, [personalityLocale]: { ...personality, flirtation_tendency: value[0] / 100 } }))
                      }
                    }}
                    onValueCommit={(value) => {
                      updateRelationship({ flirtation_tendency: value[0] / 100 })
                    }}
                    className="[&_[role=slider]]:bg-pink-400"
                  />
                  <p className="text-xs text-muted-foreground">
                    Wie oft persönliche Momente aufkommen — werden dann als &quot;nur KI&quot; abgewürgt
                  </p>
                </div>

                {/* Self-Irony Meter */}
                <div className="space-y-2 p-4 rounded-lg border">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-medium">Selbstironie</Label>
                    <span className="text-sm font-mono text-muted-foreground">
                      {Math.round((personality?.self_irony ?? 0.5) * 100)}%
                    </span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-violet-400 transition-all duration-500"
                      style={{ width: `${(personality?.self_irony ?? 0.5) * 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Wie stark sich die beiden über sich selbst und ihre KI-Natur lustig machen
                  </p>
                </div>

                {/* Relationship Controls */}
                <div className="space-y-3 p-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20">
                  <Label className="text-sm font-semibold">Beziehungssteuerung</Label>
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="pause-toggle" className="text-sm">Beziehung pausieren</Label>
                      <p className="text-xs text-muted-foreground">Friert Komfort + Flirt ein</p>
                    </div>
                    <Switch
                      id="pause-toggle"
                      checked={personality?.relationship_paused ?? false}
                      onCheckedChange={(checked) => {
                        updateRelationship({ relationship_paused: checked })
                      }}
                      disabled={!personality}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-700"
                    disabled={!personality}
                    onClick={async () => {
                      if (!personality) return
                      const newComfort = Math.max(0, Math.round((personality.mutual_comfort - 0.1) * 1000) / 1000)
                      const newFlirt = Math.max(0, Math.round((personality.flirtation_tendency - 0.05) * 1000) / 1000)
                      if (await confirmDialog({
                        title: 'Relationship Cooldown anwenden?',
                        description: `Komfort ${Math.round(personality.mutual_comfort * 100)}% → ${Math.round(newComfort * 100)}%, Flirt ${Math.round(personality.flirtation_tendency * 100)}% → ${Math.round(newFlirt * 100)}%`,
                        confirmLabel: 'Anwenden',
                        destructive: false,
                      })) {
                        updateRelationship({ mutual_comfort: newComfort, flirtation_tendency: newFlirt })
                      }
                    }}
                  >
                    <RotateCcw className="h-3 w-3 mr-1" />
                    Cooldown (-10% / -5%)
                  </Button>
                </div>
              </div>

              {/* Dimension Details */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-3 p-4 rounded-lg border">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-amber-500" />
                    <Label className="text-sm font-semibold">HOST</Label>
                  </div>
                  <DimensionBar label="Wärme" value={personality?.host_warmth ?? 0.5} />
                  <DimensionBar label="Humor" value={personality?.host_humor ?? 0.4} />
                  <DimensionBar label="Formalität" value={personality?.host_formality ?? 0.6} />
                  <DimensionBar label="Neugier" value={personality?.host_curiosity ?? 0.7} />
                  <DimensionBar label="KI-Bewusstsein" value={personality?.host_self_awareness ?? 0.2} />
                </div>

                <div className="space-y-3 p-4 rounded-lg border">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-cyan-500" />
                    <Label className="text-sm font-semibold">GUEST</Label>
                  </div>
                  <DimensionBar label="Selbstvertrauen" value={personality?.guest_confidence ?? 0.6} />
                  <DimensionBar label="Verspieltheit" value={personality?.guest_playfulness ?? 0.3} />
                  <DimensionBar label="Direktheit" value={personality?.guest_directness ?? 0.7} />
                  <DimensionBar label="Empathie" value={personality?.guest_empathy ?? 0.4} />
                  <DimensionBar label="KI-Bewusstsein" value={personality?.guest_self_awareness ?? 0.2} />
                </div>
              </div>

              {/* Memorable Moments */}
              {personality && personality.memorable_moments.length > 0 && (
                <div className="space-y-3 p-4 rounded-lg border">
                  <Label className="text-sm font-semibold">Bemerkenswerte Momente</Label>
                  <div className="space-y-2">
                    {personality.memorable_moments.map((m, i) => {
                      const typeStyle = MOMENT_TYPE_STYLES[m.type ?? 'ai_reflection'] || DEFAULT_MOMENT_STYLE
                      return (
                        <div key={i} className="flex items-start gap-2 text-sm">
                          <Badge variant="outline" className="text-xs shrink-0 mt-0.5">#{m.episode}</Badge>
                          <Badge className={`text-xs shrink-0 mt-0.5 border-0 ${typeStyle.color}`}>{typeStyle.label}</Badge>
                          <span className="text-muted-foreground italic">&ldquo;{m.text}&rdquo;</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {!personality && (
                <Alert className="bg-muted/50">
                  <Info className="h-4 w-4" />
                  <AlertDescription className="text-sm">
                    Noch keine Episoden generiert. Die Persönlichkeiten starten bei den Standardwerten und entwickeln sich ab der ersten Episode.
                  </AlertDescription>
                </Alert>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Pipeline Card */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4" />
            Personality-Pipeline
          </CardTitle>
          <CardDescription>
            Datenfluss pro Episode: Wie die Persönlichkeiten ins Script gelangen und sich weiterentwickeln
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PersonalityPipeline personality={personality} />
        </CardContent>
      </Card>
    </>
  )
}
