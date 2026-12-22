'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  Globe,
  Play,
  Plus,
  Trash2,
  Edit2,
  Loader2,
  Copy,
  Check,
  Terminal,
  Radar,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Clock,
  Monitor,
  ExternalLink,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type {
  ExaRadarConfig,
  WebcrawlCapabilities,
  WebcrawlCategory,
  WebcrawlRunReport,
  WebcrawlSource,
  WebcrawlTier,
} from '@/lib/webcrawl/types'

const CATEGORY_LABELS: Record<WebcrawlCategory, string> = {
  primary_lab: 'AI Lab',
  research: 'Research',
  publication: 'Publication',
  dashboard: 'Dashboard',
  design: 'Design',
}

const TIER_LABELS: Record<WebcrawlTier, { label: string; className: string }> = {
  auto: { label: 'Auto (Stufe 1→2)', className: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200' },
  rss_sitemap: { label: 'Stufe 1: RSS/Sitemap', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
  firecrawl: { label: 'Stufe 2: Firecrawl', className: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  browser_agent: { label: 'Stufe 3: Playwright/Vision', className: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200' },
}

const EMPTY_FORM = {
  id: '',
  name: '',
  url: '',
  feedUrl: '',
  sitemapUrl: '',
  category: 'primary_lab' as WebcrawlCategory,
  tier: 'auto' as WebcrawlTier,
  topicHint: '',
  maxItemsPerRun: 4,
  enabled: true,
}

export default function AdminWebcrawlPage() {
  const [sources, setSources] = useState<WebcrawlSource[]>([])
  const [lastRun, setLastRun] = useState<WebcrawlRunReport | null>(null)
  const [exaConfig, setExaConfig] = useState<ExaRadarConfig | null>(null)
  const [capabilities, setCapabilities] = useState<WebcrawlCapabilities | null>(null)
  const [loading, setLoading] = useState(true)

  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [runningAll, setRunningAll] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [runningExa, setRunningExa] = useState(false)
  const [savingExa, setSavingExa] = useState(false)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [savingSource, setSavingSource] = useState(false)

  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/webcrawl/sources', { credentials: 'include' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setSources(data.sources || [])
      setLastRun(data.lastRun || null)
      setExaConfig(data.exaConfig || null)
      setCapabilities(data.capabilities || null)
    } catch (err) {
      toast.error(`Konnte WebCrawl-Daten nicht laden: ${err instanceof Error ? err.message : 'Fehler'}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const filteredSources = useMemo(() => {
    if (categoryFilter === 'all') return sources
    return sources.filter((s) => s.category === categoryFilter || s.tier === categoryFilter)
  }, [sources, categoryFilter])

  const browserSources = useMemo(
    () => sources.filter((s) => s.tier === 'browser_agent'),
    [sources],
  )

  const enabledServerCount = useMemo(
    () => sources.filter((s) => s.enabled && s.tier !== 'browser_agent').length,
    [sources],
  )

  async function copyCommand(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 1800)
    } catch {
      toast.error('Kopieren fehlgeschlagen')
    }
  }

  async function handleToggleSource(source: WebcrawlSource) {
    const nextEnabled = !source.enabled
    setSources((prev) => prev.map((s) => (s.id === source.id ? { ...s, enabled: nextEnabled } : s)))
    try {
      const res = await fetch('/api/admin/webcrawl/sources', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: source.id, enabled: nextEnabled }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setSources(data.sources)
    } catch (err) {
      setSources((prev) => prev.map((s) => (s.id === source.id ? { ...s, enabled: source.enabled } : s)))
      toast.error(err instanceof Error ? err.message : 'Update fehlgeschlagen')
    }
  }

  function openNewDialog() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  function openEditDialog(source: WebcrawlSource) {
    setEditingId(source.id)
    setForm({
      id: source.id,
      name: source.name,
      url: source.url,
      feedUrl: source.feedUrl || '',
      sitemapUrl: source.sitemapUrl || '',
      category: source.category,
      tier: source.tier,
      topicHint: source.topicHint || '',
      maxItemsPerRun: source.maxItemsPerRun ?? 4,
      enabled: source.enabled,
    })
    setDialogOpen(true)
  }

  async function handleSaveSource() {
    if (!form.name.trim() || !form.url.trim()) {
      toast.error('Name und URL sind erforderlich')
      return
    }
    setSavingSource(true)
    try {
      const res = await fetch('/api/admin/webcrawl/sources', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          name: form.name.trim(),
          url: form.url.trim(),
          feedUrl: form.feedUrl.trim() || null,
          sitemapUrl: form.sitemapUrl.trim() || null,
          category: form.category,
          tier: form.tier,
          topicHint: form.topicHint.trim() || null,
          maxItemsPerRun: form.maxItemsPerRun,
          enabled: form.enabled,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setSources(data.sources)
      setDialogOpen(false)
      toast.success(editingId ? 'Quelle aktualisiert' : 'Quelle hinzugefügt')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Speichern fehlgeschlagen')
    } finally {
      setSavingSource(false)
    }
  }

  async function handleDeleteSource(source: WebcrawlSource) {
    if (!window.confirm(`Quelle „${source.name}“ wirklich löschen?`)) return
    try {
      const res = await fetch(`/api/admin/webcrawl/sources?id=${encodeURIComponent(source.id)}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setSources(data.sources)
      toast.success(`„${source.name}“ gelöscht`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Löschen fehlgeschlagen')
    }
  }

  async function handleRunAll() {
    setRunningAll(true)
    const toastId = toast.loading(`Crawle ${enabledServerCount} aktive Server-Quellen…`)
    try {
      const res = await fetch('/api/admin/webcrawl/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ dryRun: false }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.report) throw new Error(data.error || `HTTP ${res.status}`)
      setLastRun(data.report)
      toast.success(
        `Fertig: ${data.report.totalSaved} gespeichert, ${data.report.totalQueued} in News Queue (${data.report.totalErrors} Fehler)`,
        { id: toastId },
      )
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'WebCrawl-Lauf fehlgeschlagen', { id: toastId })
    } finally {
      setRunningAll(false)
    }
  }

  async function handleTestSource(source: WebcrawlSource) {
    if (source.tier === 'browser_agent') {
      void copyCommand(source.id, `npm run webcrawl:worker -- --source ${source.id} --dry-run`)
      toast.info(`Stufe-3-Befehl für „${source.name}“ in die Zwischenablage kopiert.`)
      return
    }
    setTestingId(source.id)
    const toastId = toast.loading(`Teste „${source.name}“ (Dry-Run)…`)
    try {
      const res = await fetch('/api/admin/webcrawl/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sourceId: source.id, dryRun: true, maxAgeHours: 168 }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.report) throw new Error(data.error || `HTTP ${res.status}`)
      const r = data.report.results?.[0]
      if (!r) throw new Error('Kein Ergebnis erhalten')
      toast.success(
        `${source.name} (${r.discoveredVia || '—'}): ${r.candidatesFound} gefunden, ${r.extracted} extrahiert, ${r.triagedKept} nach Triage behalten`,
        { id: toastId },
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Test fehlgeschlagen', { id: toastId })
    } finally {
      setTestingId(null)
    }
  }

  async function handleSaveExa() {
    if (!exaConfig) return
    setSavingExa(true)
    try {
      const res = await fetch('/api/admin/webcrawl/exa', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(exaConfig),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setExaConfig(data.config)
      toast.success('Exa-Radar gespeichert')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Speichern fehlgeschlagen')
    } finally {
      setSavingExa(false)
    }
  }

  async function handleRunExa() {
    setRunningExa(true)
    const toastId = toast.loading('Exa Semantic Radar läuft…')
    try {
      const res = await fetch('/api/admin/webcrawl/exa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      toast.success(`Exa Radar: ${data.found} gefunden, ${data.saved} neu gespeichert`, { id: toastId })
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Exa Radar fehlgeschlagen', { id: toastId })
    } finally {
      setRunningExa(false)
    }
  }

  return (
    <div className="container mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Globe className="h-6 w-6" />
            WebCrawl v2
          </h1>
          <p className="text-sm text-muted-foreground">
            3-stufige Quellen-Watchlist: RSS/Sitemap & Jina → Firecrawl → lokaler Mac Playwright + Vision-Agent & Exa Radar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aktualisieren
          </Button>
          <Button variant="outline" size="sm" onClick={openNewDialog}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Quelle hinzufügen
          </Button>
          <Button size="sm" onClick={() => void handleRunAll()} disabled={runningAll || enabledServerCount === 0}>
            {runningAll ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
            Server-Quellen crawlen ({enabledServerCount})
          </Button>
        </div>
      </div>

      {capabilities && (
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className="gap-1.5 text-xs">
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            Stufe 1: RSS / Sitemap / Readability
          </Badge>
          <Badge variant="outline" className="gap-1.5 text-xs">
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            Jina Reader {capabilities.jinaKey ? '(API-Key aktiv)' : '(Free-Tier)'}
          </Badge>
          <Badge variant="outline" className="gap-1.5 text-xs">
            {capabilities.firecrawl ? (
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            ) : (
              <AlertCircle className="h-3 w-3 text-amber-500" />
            )}
            Stufe 2: Firecrawl {capabilities.firecrawl ? 'aktiv' : 'optional (FIRECRAWL_API_KEY fehlt)'}
          </Badge>
          <Badge variant="outline" className="gap-1.5 text-xs">
            {capabilities.anthropic ? (
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            ) : (
              <AlertCircle className="h-3 w-3 text-red-500" />
            )}
            Claude AI-Triage {capabilities.anthropic ? 'aktiv' : 'fehlt'}
          </Badge>
          <Badge variant="outline" className="gap-1.5 text-xs">
            {capabilities.exa ? (
              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
            ) : (
              <Clock className="h-3 w-3 text-muted-foreground" />
            )}
            Exa Radar {capabilities.exa ? 'aktiv' : 'optional (EXA_API_KEY fehlt)'}
          </Badge>
        </div>
      )}

      <Tabs defaultValue="watchlist" className="space-y-4">
        <TabsList>
          <TabsTrigger value="watchlist">Watchlist ({sources.length})</TabsTrigger>
          <TabsTrigger value="browser-worker">Mac Browser-Worker ({browserSources.length})</TabsTrigger>
          <TabsTrigger value="exa">Exa Radar</TabsTrigger>
        </TabsList>

        <TabsContent value="watchlist" className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: `Alle (${sources.length})` },
              { id: 'primary_lab', label: 'AI Labs' },
              { id: 'research', label: 'Research' },
              { id: 'publication', label: 'Publications' },
              { id: 'dashboard', label: 'Dashboards' },
              { id: 'browser_agent', label: 'Stufe 3 (Mac)' },
            ].map((f) => (
              <Button
                key={f.id}
                size="sm"
                variant={categoryFilter === f.id ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => setCategoryFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>

          {lastRun && (
            <Card className="bg-muted/30">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">
                  Letzter Gesamtlauf ({new Date(lastRun.finishedAt).toLocaleString('de-DE')})
                </CardTitle>
                <CardDescription className="text-xs">
                  {lastRun.sourcesProcessed}/{lastRun.totalSources} Server-Quellen verarbeitet ·{' '}
                  {lastRun.totalCandidates} Kandidaten · {lastRun.totalExtracted} extrahiert ·{' '}
                  <strong>{lastRun.totalSaved} gespeichert</strong> · {lastRun.totalQueued} in News Queue ·{' '}
                  {lastRun.totalSkippedDuplicate} Duplikate · {lastRun.totalErrors} Fehler
                </CardDescription>
              </CardHeader>
            </Card>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Lade Quellen…
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filteredSources.map((source) => {
                const tierInfo = TIER_LABELS[source.tier]
                return (
                  <Card key={source.id} className={source.enabled ? '' : 'opacity-65'}>
                    <CardContent className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-sm">{source.name}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {CATEGORY_LABELS[source.category]}
                            </Badge>
                            <Badge className={`text-[10px] border-0 ${tierInfo.className}`}>
                              {tierInfo.label}
                            </Badge>
                            {source.historicalCount ? (
                              <Badge variant="secondary" className="text-[10px]">
                                Alt-DB: {source.historicalCount}×
                              </Badge>
                            ) : null}
                          </div>
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 truncate text-xs text-muted-foreground hover:text-foreground"
                          >
                            {source.url}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        </div>
                        <Switch
                          checked={source.enabled}
                          onCheckedChange={() => void handleToggleSource(source)}
                          aria-label={`${source.name} aktivieren`}
                        />
                      </div>

                      {source.topicHint && (
                        <p className="text-xs text-muted-foreground line-clamp-2">{source.topicHint}</p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
                        <div className="flex items-center gap-2 text-muted-foreground">
                          {source.lastCheckedAt ? (
                            <>
                              <span
                                className={
                                  source.lastStatus === 'ok'
                                    ? 'text-emerald-600'
                                    : source.lastStatus === 'error'
                                      ? 'text-red-600'
                                      : 'text-muted-foreground'
                                }
                              >
                                {source.lastStatus === 'ok'
                                  ? `✓ ${source.lastArticlesKept ?? 0}/${source.lastArticlesFound ?? 0} behalten`
                                  : source.lastStatus === 'error'
                                    ? 'Fehler'
                                    : 'Keine neuen'}
                              </span>
                              <span>·</span>
                              <span>{new Date(source.lastCheckedAt).toLocaleDateString('de-DE')}</span>
                            </>
                          ) : (
                            <span>Noch nicht geprüft</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            disabled={testingId === source.id}
                            onClick={() => void handleTestSource(source)}
                          >
                            {testingId === source.id ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : source.tier === 'browser_agent' ? (
                              <Copy className="mr-1 h-3 w-3" />
                            ) : (
                              <Play className="mr-1 h-3 w-3" />
                            )}
                            {source.tier === 'browser_agent' ? 'Befehl' : 'Testen'}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => openEditDialog(source)}
                            title="Bearbeiten"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-red-600 hover:text-red-700"
                            onClick={() => void handleDeleteSource(source)}
                            title="Löschen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="browser-worker" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Monitor className="h-4 w-4" />
                Stufe 3: Lokaler Mac Playwright + Claude Vision Worker
              </CardTitle>
              <CardDescription className="text-xs">
                Für interaktive Leaderboards, Infinite Scroll und Seiten mit starkem Bot-Schutz. Läuft headless auf deinem MacBook oder Mac Studio und schickt die Ergebnisse direkt durch AI-Triage & Dedup in Synthszr.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { key: 'all', label: 'Alle aktiven Stufe-3-Quellen (direkt in Supabase)', cmd: 'npm run webcrawl:worker -- --direct' },
                { key: 'headed', label: 'Debug-Lauf mit sichtbarem Browser (Dry-Run)', cmd: 'npm run webcrawl:worker -- --headed --dry-run' },
                { key: 'failed', label: 'Zusätzlich fehlgeschlagene Server-Quellen lokal nachholen', cmd: 'npm run webcrawl:worker -- --all-failed --direct' },
              ].map((entry) => (
                <div key={entry.key} className="space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">{entry.label}</div>
                  <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 font-mono text-xs">
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <code className="flex-1 truncate">{entry.cmd}</code>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 shrink-0"
                      onClick={() => void copyCommand(entry.key, entry.cmd)}
                    >
                      {copiedKey === entry.key ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
              <p className="pt-1 text-xs text-muted-foreground">
                Automatisierung per macOS <code>launchd</code>: Vorlage liegt unter{' '}
                <code>scripts/com.synthszr.webcrawl-worker.plist.example</code>.
              </p>
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            {browserSources.map((source) => (
              <Card key={source.id}>
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">{source.name}</span>
                    <Badge className={`text-[10px] border-0 ${TIER_LABELS.browser_agent.className}`}>
                      Stufe 3
                    </Badge>
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{source.url}</div>
                  {source.topicHint && <p className="text-xs text-muted-foreground">{source.topicHint}</p>}
                  <div className="flex items-center justify-between pt-2">
                    <code className="truncate text-[11px] text-muted-foreground">
                      npm run webcrawl:worker -- --source {source.id}
                    </code>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => void copyCommand(source.id, `npm run webcrawl:worker -- --source ${source.id}`)}
                    >
                      <Copy className="mr-1 h-3 w-3" />
                      Copy
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="exa" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Radar className="h-4 w-4" />
                Exa Semantic Radar (Phase 2 — optional)
              </CardTitle>
              <CardDescription className="text-xs">
                Findet relevante KI-Releases und Studien im gesamten Web, auch ohne feste URL in der Watchlist.
                Benötigt <code>EXA_API_KEY</code> für manuelle Suchen. Exa Monitors Webhooks laufen über{' '}
                <code>/api/webhook/exa</code> mit <code>Exa-Signature</code> (HMAC-SHA256) und{' '}
                <code>EXA_MONITOR_WEBHOOK_SECRETS</code> (JSON-Map je <code>monitorId</code>) bzw. optional{' '}
                <code>EXA_WEBHOOK_SECRET</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {exaConfig && (
                <>
                  <div className="flex items-center justify-between rounded-md border p-3">
                    <div>
                      <div className="text-sm font-medium">Exa Radar aktivieren</div>
                      <div className="text-xs text-muted-foreground">
                        {exaConfig.lastRunAt
                          ? `Zuletzt: ${new Date(exaConfig.lastRunAt).toLocaleString('de-DE')} (${exaConfig.lastKeptCount ?? 0} übernommen)`
                          : 'Noch nicht ausgeführt'}
                      </div>
                    </div>
                    <Switch
                      checked={exaConfig.enabled}
                      onCheckedChange={(checked) => setExaConfig({ ...exaConfig, enabled: checked })}
                    />
                  </div>

                  <div className="space-y-2">
                    {exaConfig.queries.map((q, idx) => (
                      <div key={q.id} className="space-y-2 rounded-md border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <Input
                            value={q.label}
                            onChange={(e) => {
                              const next = [...exaConfig.queries]
                              next[idx] = { ...q, label: e.target.value }
                              setExaConfig({ ...exaConfig, queries: next })
                            }}
                            className="h-8 text-xs font-medium"
                          />
                          <Switch
                            checked={q.enabled}
                            onCheckedChange={(checked) => {
                              const next = [...exaConfig.queries]
                              next[idx] = { ...q, enabled: checked }
                              setExaConfig({ ...exaConfig, queries: next })
                            }}
                          />
                        </div>
                        <Input
                          value={q.query}
                          onChange={(e) => {
                            const next = [...exaConfig.queries]
                            next[idx] = { ...q, query: e.target.value }
                            setExaConfig({ ...exaConfig, queries: next })
                          }}
                          className="h-8 text-xs"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setExaConfig({
                          ...exaConfig,
                          queries: [
                            ...exaConfig.queries,
                            { id: `query-${Date.now()}`, label: 'Neue Query', query: '', enabled: true },
                          ],
                        })
                      }
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      Query hinzufügen
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void handleSaveExa()} disabled={savingExa}>
                      {savingExa && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      Speichern
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void handleRunExa()}
                      disabled={runningExa || !capabilities?.exa}
                    >
                      {runningExa ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
                      Jetzt ausführen
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Quelle bearbeiten' : 'Neue WebCrawl-Quelle'}</DialogTitle>
            <DialogDescription className="text-xs">
              Stufe 1 (RSS/Sitemap) ist kostenlos; Stufe 2 nutzt Firecrawl; Stufe 3 läuft lokal über Playwright + Claude Vision.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">Name</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="z. B. OpenAI News"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Kategorie</Label>
                <Select
                  value={form.category}
                  onValueChange={(v) => setForm({ ...form, category: v as WebcrawlCategory })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Website-URL</Label>
              <Input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="https://..."
                className="h-8 text-xs"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">RSS/Atom-Feed (optional)</Label>
                <Input
                  value={form.feedUrl}
                  onChange={(e) => setForm({ ...form, feedUrl: e.target.value })}
                  placeholder="https://.../feed.xml"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Sitemap-URL (optional)</Label>
                <Input
                  value={form.sitemapUrl}
                  onChange={(e) => setForm({ ...form, sitemapUrl: e.target.value })}
                  placeholder="https://.../sitemap.xml"
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">Crawl-Stufe</Label>
                <Select
                  value={form.tier}
                  onValueChange={(v) => setForm({ ...form, tier: v as WebcrawlTier })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TIER_LABELS).map(([k, info]) => (
                      <SelectItem key={k} value={k}>
                        {info.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Max. Artikel / Lauf</Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={form.maxItemsPerRun}
                  onChange={(e) => setForm({ ...form, maxItemsPerRun: Number(e.target.value) || 4 })}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Themen-Hinweis für AI-Triage (optional)</Label>
              <Textarea
                value={form.topicHint}
                onChange={(e) => setForm({ ...form, topicHint: e.target.value })}
                placeholder="z. B. Nur Modell-Releases und Preise, keine Jobposts."
                className="text-xs"
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
              Abbrechen
            </Button>
            <Button size="sm" onClick={() => void handleSaveSource()} disabled={savingSource}>
              {savingSource && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Speichern
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
