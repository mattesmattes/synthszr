'use client'

import type { ReactNode } from 'react'
import { ArrowRight, BookOpen, BrainCircuit, Database, FileText, MessageSquare, TrendingUp } from 'lucide-react'
import { DEFAULT_PERSONALITY, PHASE_LABELS, calcPosition, formatDate, type PersonalityState } from './types'

export function PersonalityMap({ personality }: { personality: PersonalityState | null }) {
  const W = 800
  const H = 400
  const PAD_X = 70
  const PAD_Y = 40
  const innerW = W - PAD_X * 2
  const innerH = H - PAD_Y * 2

  const state = personality || (DEFAULT_PERSONALITY as PersonalityState)

  const hostPos = calcPosition(state, 'host')
  const guestPos = calcPosition(state, 'guest')
  const ghostHost = calcPosition(DEFAULT_PERSONALITY, 'host')
  const ghostGuest = calcPosition(DEFAULT_PERSONALITY, 'guest')

  const toSvgX = (v: number) => PAD_X + v * innerW
  const toSvgY = (v: number) => PAD_Y + (1 - v) * innerH

  const hx = toSvgX(hostPos.x)
  const hy = toSvgY(hostPos.y)
  const gx = toSvgX(guestPos.x)
  const gy = toSvgY(guestPos.y)
  const ghx = toSvgX(ghostHost.x)
  const ghy = toSvgY(ghostHost.y)
  const ggx = toSvgX(ghostGuest.x)
  const ggy = toSvgY(ghostGuest.y)

  const phase = state.relationship_phase || 'strangers'
  const isClose = phase === 'friends' || phase === 'close_friends'

  const mx = (hx + gx) / 2
  const my = (hy + gy) / 2

  const startDate = personality ? formatDate(personality.created_at) : null
  const lastDate = personality ? formatDate(personality.last_episode_at) : null
  const epCount = personality?.episode_count ?? 0

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ fontFamily: 'var(--font-mono, monospace)' }}>
      {/* Background */}
      <rect x={PAD_X} y={PAD_Y} width={innerW} height={innerH} fill="hsl(var(--muted))" rx={8} opacity={0.3} />

      {/* Grid lines */}
      {[0.25, 0.5, 0.75].map((v) => (
        <g key={v}>
          <line x1={toSvgX(v)} y1={PAD_Y} x2={toSvgX(v)} y2={H - PAD_Y} stroke="hsl(var(--border))" strokeWidth={0.5} strokeDasharray="4 4" />
          <line x1={PAD_X} y1={toSvgY(v)} x2={W - PAD_X} y2={toSvgY(v)} stroke="hsl(var(--border))" strokeWidth={0.5} strokeDasharray="4 4" />
        </g>
      ))}

      {/* Center axes */}
      <line x1={toSvgX(0.5)} y1={PAD_Y} x2={toSvgX(0.5)} y2={H - PAD_Y} stroke="hsl(var(--foreground))" strokeWidth={1} opacity={0.15} />
      <line x1={PAD_X} y1={toSvgY(0.5)} x2={W - PAD_X} y2={toSvgY(0.5)} stroke="hsl(var(--foreground))" strokeWidth={1} opacity={0.15} />

      {/* Axis labels */}
      <text x={PAD_X - 8} y={H / 2} textAnchor="end" fontSize={11} fill="hsl(var(--muted-foreground))" dominantBaseline="middle" style={{ letterSpacing: '0.05em' }}>
        Rational
      </text>
      <text x={W - PAD_X + 8} y={H / 2} textAnchor="start" fontSize={11} fill="hsl(var(--muted-foreground))" dominantBaseline="middle" style={{ letterSpacing: '0.05em' }}>
        Emotional
      </text>
      <text x={W / 2} y={PAD_Y - 14} textAnchor="middle" fontSize={11} fill="hsl(var(--muted-foreground))" style={{ letterSpacing: '0.05em' }}>
        Expressiv
      </text>
      <text x={W / 2} y={H - PAD_Y + 20} textAnchor="middle" fontSize={11} fill="hsl(var(--muted-foreground))" style={{ letterSpacing: '0.05em' }}>
        Reserviert
      </text>

      {/* Ghost trails (start → current) */}
      {personality && (
        <>
          <line x1={ghx} y1={ghy} x2={hx} y2={hy} stroke="#f59e0b" strokeWidth={1} opacity={0.2} strokeDasharray="3 3" />
          <line x1={ggx} y1={ggy} x2={gx} y2={gy} stroke="#06b6d4" strokeWidth={1} opacity={0.2} strokeDasharray="3 3" />
        </>
      )}

      {/* Ghost dots (starting positions) */}
      <g>
        <circle cx={ghx} cy={ghy} r={6} fill="none" stroke="#f59e0b" strokeWidth={1.5} opacity={0.25} />
        {startDate && <title>HOST Start — {startDate}</title>}
      </g>
      <g>
        <circle cx={ggx} cy={ggy} r={6} fill="none" stroke="#06b6d4" strokeWidth={1.5} opacity={0.25} />
        {startDate && <title>GUEST Start — {startDate}</title>}
      </g>

      {/* Connecting line between current positions */}
      <line
        x1={hx} y1={hy} x2={gx} y2={gy}
        stroke="hsl(var(--foreground))"
        strokeWidth={isClose ? 2 : 1}
        strokeDasharray={isClose ? 'none' : '6 4'}
        opacity={0.3}
      />

      {/* Phase label on connecting line */}
      <rect x={mx - 36} y={my - 9} width={72} height={18} rx={4} fill="hsl(var(--background))" stroke="hsl(var(--border))" strokeWidth={0.5} />
      <text x={mx} y={my + 1} textAnchor="middle" fontSize={9} fill="hsl(var(--muted-foreground))" dominantBaseline="middle">
        {PHASE_LABELS[phase] || phase}
      </text>

      {/* Current HOST dot */}
      <g className="cursor-default">
        <circle cx={hx} cy={hy} r={10} fill="#f59e0b" opacity={0.9} />
        <text x={hx} y={hy + 1} textAnchor="middle" dominantBaseline="middle" fontSize={7} fill="white" fontWeight="bold">H</text>
        <title>{`HOST — Episode #${epCount}${lastDate ? `\n${lastDate}` : ''}`}</title>
      </g>
      <text x={hx} y={hy - 16} textAnchor="middle" fontSize={9} fill="#f59e0b" fontWeight="600">HOST</text>

      {/* Current GUEST dot */}
      <g className="cursor-default">
        <circle cx={gx} cy={gy} r={10} fill="#06b6d4" opacity={0.9} />
        <text x={gx} y={gy + 1} textAnchor="middle" dominantBaseline="middle" fontSize={7} fill="white" fontWeight="bold">G</text>
        <title>{`GUEST — Episode #${epCount}${lastDate ? `\n${lastDate}` : ''}`}</title>
      </g>
      <text x={gx} y={gy - 16} textAnchor="middle" fontSize={9} fill="#06b6d4" fontWeight="600">GUEST</text>

      {/* No data overlay */}
      {!personality && (
        <text x={W / 2} y={H / 2 + 50} textAnchor="middle" fontSize={12} fill="hsl(var(--muted-foreground))" opacity={0.6}>
          Startpositionen — noch keine Episoden
        </text>
      )}
    </svg>
  )
}

function PipelineStep({ icon, title, description, active, detail }: {
  icon: ReactNode
  title: string
  description: string
  active?: boolean
  detail?: string
}) {
  return (
    <div className={`flex items-start gap-3 p-3 rounded-lg border ${active ? 'border-green-500/50 bg-green-500/5' : 'border-border'}`}>
      <div className={`shrink-0 mt-0.5 ${active ? 'text-green-500' : 'text-muted-foreground'}`}>
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{title}</span>
          {active && <span className="text-[10px] text-green-600 font-mono">AKTIV</span>}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
        {detail && (
          <p className="text-xs font-mono text-foreground/60 mt-1 bg-muted/50 px-2 py-1 rounded">{detail}</p>
        )}
      </div>
    </div>
  )
}

function PipelineArrow() {
  return (
    <div className="flex justify-center py-0.5">
      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/40 rotate-90" />
    </div>
  )
}

export function PersonalityPipeline({ personality }: { personality: PersonalityState | null }) {
  const ep = personality?.episode_count ?? 0
  const phase = personality?.relationship_phase ?? 'strangers'
  const hasMemories = (personality?.memorable_moments?.length ?? 0) > 0
  const comfort = personality?.mutual_comfort ?? 0.2

  const thresholds: Record<string, { next: string; threshold: number }> = {
    strangers: { next: 'Bekannte', threshold: 0.3 },
    acquaintances: { next: 'Kollegen', threshold: 0.5 },
    colleagues: { next: 'Freunde', threshold: 0.7 },
    friends: { next: 'Enge Freunde', threshold: 0.85 },
    close_friends: { next: '—', threshold: 1.0 },
  }
  const nextInfo = thresholds[phase] ?? thresholds.strangers

  const phaseOrder = ['strangers', 'acquaintances', 'colleagues', 'friends', 'close_friends']
  const currentIdx = phaseOrder.indexOf(phase)
  const currentThreshold = [0, 0.3, 0.5, 0.7, 0.85][currentIdx] ?? 0
  const nextThreshold = nextInfo.threshold
  const bracketProgress = phase === 'close_friends'
    ? 100
    : Math.min(100, Math.max(0, Math.round(((comfort - currentThreshold) / (nextThreshold - currentThreshold)) * 100)))

  return (
    <div className="space-y-1">
      <PipelineStep
        icon={<Database className="h-4 w-4" />}
        title="1. State laden"
        description="PersonalityState wird aus podcast_personality_state geladen (pro Locale)"
        active={ep > 0}
        detail={ep > 0 ? `Episode #${ep} · Phase: ${PHASE_LABELS[phase]} · Comfort: ${Math.round(comfort * 100)}%` : 'Noch keine Episoden — Defaults werden verwendet'}
      />
      <PipelineArrow />
      <PipelineStep
        icon={<MessageSquare className="h-4 w-4" />}
        title="2. Personality Brief generieren"
        description="buildPersonalityBrief() erzeugt HOST/GUEST-Traits, KI-Bewusstsein, Beziehungsdynamik als Prompt-Block"
        active={ep > 0}
        detail={ep > 0 ? `Traits: Warmth=${Math.round((personality?.host_warmth ?? 0.5) * 100)}%, Humor=${Math.round((personality?.host_humor ?? 0.4) * 100)}%, ...` : undefined}
      />
      <PipelineArrow />
      <PipelineStep
        icon={<BrainCircuit className="h-4 w-4" />}
        title="3. Prompt zusammenfügen"
        description="Standard-Script-Prompt + Personality Brief → fullPrompt an Claude/Gemini"
        active
        detail="fullPrompt = scriptPrompt + personalityBrief"
      />
      <PipelineArrow />
      <PipelineStep
        icon={<FileText className="h-4 w-4" />}
        title="4. Script generieren"
        description="AI generiert HOST/GUEST-Dialog mit eingewobenen Persönlichkeitsmomenten (max 2-3 pro Episode)"
        active
      />
      <PipelineArrow />
      <PipelineStep
        icon={<BookOpen className="h-4 w-4" />}
        title="5. Moments extrahieren"
        description="extractMemorableMoments() durchsucht das Script nach Witzen, Versprechern, KI-Momenten, persönlichen Momenten"
        active={hasMemories}
        detail={hasMemories ? `${personality!.memorable_moments.length} Momente gespeichert (FIFO, max 7)` : 'Noch keine Momente extrahiert'}
      />
      <PipelineArrow />
      <PipelineStep
        icon={<TrendingUp className="h-4 w-4" />}
        title="6. Personality evolvieren"
        description="advanceState() → Random Walk (drift=0.1, noise=0.03) in Richtung Phase-Targets. Prüft Phasenübergang."
        active={ep > 0}
        detail={phase !== 'close_friends'
          ? `Nächste Phase: ${nextInfo.next} bei Comfort ≥ ${Math.round(nextInfo.threshold * 100)}% (aktuell: ${Math.round(comfort * 100)}% — ${bracketProgress}% der Strecke)`
          : 'Maximale Phase erreicht'}
      />
      <PipelineArrow />
      <PipelineStep
        icon={<Database className="h-4 w-4" />}
        title="7. State speichern"
        description="Evolvierter State wird zurück in podcast_personality_state geschrieben → bereit für nächste Episode"
        active={ep > 0}
        detail={personality?.last_episode_at ? `Letztes Update: ${formatDate(personality.last_episode_at)}` : undefined}
      />
    </div>
  )
}

export function DimensionBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-xs font-mono text-muted-foreground">{(value * 100).toFixed(0)}%</span>
      </div>
      <div className="h-1.5 bg-muted rounded-full overflow-hidden">
        <div
          className="h-full bg-foreground/30 rounded-full transition-all duration-500"
          style={{ width: `${value * 100}%` }}
        />
      </div>
    </div>
  )
}
