'use client'

import { useEffect, useState } from 'react'
import { Mail, Clock, CheckCircle, XCircle, Loader2, Save, Sparkles, Play, RefreshCw, Settings2, AlertTriangle, ExternalLink, Cpu, Download, Palette, ThumbsUp } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { USE_CASE_DEFINITIONS, type UseCaseInfo } from '@/lib/ai/use-cases'
import {
  DEFAULT_SCHEDULE,
  DEFAULT_TIMEZONE,
  IMAGE_USE_CASES,
  USE_CASE_GROUPS,
  formatPricing,
  isFavoriteModel,
  type ApiKeyTestResults,
  type GmailStatus,
  type ModelInfo,
  type ScheduleConfig,
} from '@/components/admin/settings/types'
import { TimezoneRow, ScheduleRow } from '@/components/admin/settings/schedule-controls'
import { ConnectionsTab } from '@/components/admin/settings/connections-tab'
import { ExportSubscribers } from '@/components/admin/settings/export-subscribers'
import { CoverAnimationSettings } from '@/components/admin/settings/cover-animation-settings'

// --- Component ---

export default function SettingsPage() {
  const searchParams = useSearchParams()

  // Model config state
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([])
  const [modelConfig, setModelConfig] = useState<Record<string, string>>({})
  const [pricingLastUpdated, setPricingLastUpdated] = useState<string | null>(null)
  const [modelsLoading, setModelsLoading] = useState(true)
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [refreshSuccess, setRefreshSuccess] = useState(false)
  const [savingModels, setSavingModels] = useState(false)
  const [modelsSaved, setModelsSaved] = useState(false)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [testingKeys, setTestingKeys] = useState(false)
  const [keyTestResults, setKeyTestResults] = useState<ApiKeyTestResults | null>(null)

  // Gmail state
  const [gmailStatus, setGmailStatus] = useState<GmailStatus | null>(null)
  const [loading, setLoading] = useState(true)

  // Schedule state
  const [schedule, setSchedule] = useState<ScheduleConfig>(DEFAULT_SCHEDULE)
  const [scheduleLoading, setScheduleLoading] = useState(true)
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [scheduleSuccess, setScheduleSuccess] = useState(false)
  const [triggeringSchedule, setTriggeringSchedule] = useState(false)
  const [triggerResult, setTriggerResult] = useState<{ success: boolean; message: string; details?: Record<string, string> } | null>(null)

  const success = searchParams.get('success')
  const error = searchParams.get('error')

  useEffect(() => {
    fetchModelsAndConfig()
    fetchGmailStatus()
    fetchSchedule()
  }, [])

  // --- Fetchers ---

  async function fetchModelsAndConfig(refresh = false): Promise<boolean> {
    if (!refresh) setModelsLoading(true)
    setModelsError(null)
    try {
      const url = refresh ? '/api/admin/available-models?refresh=true' : '/api/admin/available-models'
      const res = await fetch(url)
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || `Laden fehlgeschlagen (HTTP ${res.status})`)
      }
      const data = await res.json()
      setAvailableModels(data.models || [])
      setModelConfig(data.config || {})
      setPricingLastUpdated(data.pricingLastUpdated || null)
      return true
    } catch (err) {
      console.error('Error fetching models:', err)
      setModelsError(err instanceof Error ? err.message : 'Laden der Modelle fehlgeschlagen')
      return false
    } finally {
      setModelsLoading(false)
    }
  }

  async function refreshModels() {
    setRefreshingModels(true)
    setRefreshSuccess(false)
    const ok = await fetchModelsAndConfig(true)
    setRefreshingModels(false)
    if (ok) {
      setRefreshSuccess(true)
      setTimeout(() => setRefreshSuccess(false), 3000)
    }
  }

  async function saveModelConfiguration() {
    setSavingModels(true)
    setModelsSaved(false)
    setModelsError(null)
    try {
      const res = await fetch('/api/admin/available-models', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(modelConfig),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || `Speichern fehlgeschlagen (HTTP ${res.status})`)
      }
      setModelsSaved(true)
      setTimeout(() => setModelsSaved(false), 3000)
    } catch (err) {
      console.error('Error saving model config:', err)
      setModelsError(err instanceof Error ? err.message : 'Speichern der Modell-Konfiguration fehlgeschlagen')
    } finally {
      setSavingModels(false)
    }
  }

  async function testApiKeys() {
    setTestingKeys(true)
    try {
      const res = await fetch('/api/admin/languages/test-keys', { method: 'POST' })
      const data = await res.json()
      setKeyTestResults(data)
    } catch (err) {
      console.error('Error testing API keys:', err)
    } finally {
      setTestingKeys(false)
    }
  }

  async function fetchGmailStatus() {
    try {
      const response = await fetch('/api/gmail/status')
      const data = await response.json()
      setGmailStatus(data)
    } catch {
      setGmailStatus({ connected: false, email: null })
    } finally {
      setLoading(false)
    }
  }

  async function fetchSchedule() {
    try {
      const response = await fetch('/api/admin/schedule')
      if (response.ok) {
        const data: ScheduleConfig = await response.json()
        const newsletterFetchHour = data.newsletterFetch.hour !== undefined
          ? data.newsletterFetch.hour
          : (data.newsletterFetch.hours?.[0] ?? 6)
        const newsletterFetchMinute = data.newsletterFetch.minute ?? 0

        setSchedule({
          timezone: data.timezone ?? DEFAULT_TIMEZONE,
          newsletterFetch: {
            enabled: data.newsletterFetch.enabled,
            hour: newsletterFetchHour,
            minute: newsletterFetchMinute,
          },
          webcrawlFetch: data.webcrawlFetch ? {
            ...data.webcrawlFetch,
          } : DEFAULT_SCHEDULE.webcrawlFetch,
          dailyAnalysis: {
            ...data.dailyAnalysis,
          },
          postGeneration: {
            ...data.postGeneration,
            maxItems: data.postGeneration?.maxItems ?? 3,
          },
          newsletterSend: data.newsletterSend ? {
            ...data.newsletterSend,
          } : DEFAULT_SCHEDULE.newsletterSend,
        })
      }
    } catch (err) {
      console.error('Failed to fetch schedule:', err)
    } finally {
      setScheduleLoading(false)
    }
  }

  async function saveSchedule() {
    setSavingSchedule(true)
    setScheduleSuccess(false)
    try {
      // Zeiten gelten in schedule.timezone (IANA, DST-sicher); die API prüft den Namen
      const response = await fetch('/api/admin/schedule', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(schedule),
      })
      if (response.ok) {
        setScheduleSuccess(true)
        setTimeout(() => setScheduleSuccess(false), 3000)
      }
    } catch (err) {
      console.error('Failed to save schedule:', err)
    } finally {
      setSavingSchedule(false)
    }
  }

  async function triggerScheduledTasks() {
    setTriggeringSchedule(true)
    setTriggerResult(null)
    try {
      const response = await fetch('/api/admin/trigger-schedule', { method: 'POST' })
      const data = await response.json()
      if (response.ok && data.success) {
        const results = data.results || {}
        const statusLabels: Record<string, string> = {
          'completed': '✓ Fertig',
          'triggered': '✓ Gestartet',
          'skipped': '⏭ Übersprungen',
          'already_ran': '⏭ Bereits gelaufen',
          'not_scheduled': '○ Nicht geplant',
          'error': '✗ Fehler',
          'no_post': '○ Kein Post',
        }
        const taskLabels: Record<string, string> = {
          'newsletterFetch': 'Newsletter Abruf',
          'webcrawlFetch': 'WebCrawl Abruf',
          'dailyAnalysis': 'News & Synthese',
          'postGeneration': 'Post Generierung',
          'newsletterSend': 'Newsletter Versand',
        }
        const details: Record<string, string> = {}
        for (const [task, status] of Object.entries(results)) {
          if (taskLabels[task]) {
            details[taskLabels[task]] = statusLabels[status as string] || String(status)
          }
        }
        setTriggerResult({
          success: true,
          message: data.currentTime ? `Ausgeführt um ${data.currentTime}` : 'Tasks ausgeführt',
          details,
        })
      } else {
        setTriggerResult({ success: false, message: data.error || 'Fehler beim Ausführen der Tasks' })
      }
    } catch {
      setTriggerResult({ success: false, message: 'Netzwerkfehler beim Triggern der Tasks' })
    } finally {
      setTriggeringSchedule(false)
      setTimeout(() => setTriggerResult(null), 15000)
    }
  }

  function handleConnectGmail() {
    window.location.href = '/api/gmail/authorize'
  }

  // Get models available for a specific use case
  function getModelsForUseCase(useCaseKey: string): ModelInfo[] {
    const info = (USE_CASE_DEFINITIONS as Record<string, UseCaseInfo>)[useCaseKey]
    if (!info) return []
    const wantsImage = IMAGE_USE_CASES.has(useCaseKey)
    return availableModels.filter(m => {
      if (!info.allowedProviders.includes(m.provider)) return false
      const cat = m.category ?? 'text'
      return wantsImage ? cat === 'image' : cat === 'text'
    })
  }

  // --- Render ---

  return (
    <div className="p-4 md:p-6 lg:p-8 mx-auto max-w-6xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Einstellungen</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Allgemeine Konfiguration der Newsletter-Aggregation
        </p>
      </div>

      {/* Success/Error Messages */}
      {success === 'gmail_connected' && (
        <Alert className="mb-6 border-green-500 bg-green-50 dark:bg-green-950">
          <CheckCircle className="h-4 w-4 text-green-600" />
          <AlertDescription className="text-green-700 dark:text-green-300">
            Gmail wurde erfolgreich verbunden!
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert className="mb-6 border-red-500 bg-red-50 dark:bg-red-950">
          <XCircle className="h-4 w-4 text-red-600" />
          <AlertDescription className="text-red-700 dark:text-red-300">
            {error === 'oauth_denied' && 'Die Gmail-Autorisierung wurde abgelehnt.'}
            {error === 'wrong_account' && 'Falsches Google-Konto ausgewählt. Bitte ausschließlich mit synthszrinbox@gmail.com verbinden.'}
            {error === 'invalid_state' && 'OAuth-Status abgelaufen oder ungültig. Bitte erneut verbinden.'}
            {error === 'no_code' && 'Kein Autorisierungscode erhalten.'}
            {error === 'no_refresh_token' && 'Kein Refresh-Token erhalten. Bitte erneut verbinden.'}
            {error === 'db_error' && 'Fehler beim Speichern der Verbindung.'}
            {error === 'token_exchange_failed' && 'Fehler beim Token-Austausch.'}
          </AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="models" className="space-y-6">
        <TabsList>
          <TabsTrigger value="models" className="gap-1.5">
            <Cpu className="h-4 w-4" />
            KI-Modelle
          </TabsTrigger>
          <TabsTrigger value="schedule" className="gap-1.5">
            <Clock className="h-4 w-4" />
            Zeitplan
          </TabsTrigger>
          <TabsTrigger value="connections" className="gap-1.5">
            <Settings2 className="h-4 w-4" />
            Verbindungen
          </TabsTrigger>
          <TabsTrigger value="export" className="gap-1.5">
            <Download className="h-4 w-4" />
            Export
          </TabsTrigger>
          <TabsTrigger value="cover" className="gap-1.5">
            <Palette className="h-4 w-4" />
            Cover Animation
          </TabsTrigger>
        </TabsList>

        {/* ========== KI-Modelle Tab ========== */}
        <TabsContent value="models">
          <div className="space-y-6">
            {/* API Key Status */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">API-Verbindungen</CardTitle>
                  <Button variant="outline" size="sm" onClick={testApiKeys} disabled={testingKeys}>
                    {testingKeys ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <RefreshCw className="h-4 w-4 mr-2" />}
                    Keys testen
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {keyTestResults && (
                  <div className="space-y-2">
                    {(['anthropic', 'google', 'openai'] as const).map(provider => {
                      const result = keyTestResults[provider]
                      const labels: Record<string, string> = {
                        anthropic: 'Anthropic (Claude)',
                        google: 'Google (Gemini)',
                        openai: 'OpenAI (GPT)',
                      }
                      return (
                        <div key={provider}>
                          <div className="flex items-center gap-2">
                            {result.valid ? (
                              <CheckCircle className="h-4 w-4 text-green-500" />
                            ) : result.error === 'API key not configured' ? (
                              <XCircle className="h-4 w-4 text-muted-foreground" />
                            ) : (
                              <AlertTriangle className="h-4 w-4 text-yellow-500" />
                            )}
                            <span className="text-sm">{labels[provider]}</span>
                            {result.valid ? (
                              <Badge variant="outline" className="text-green-600 border-green-300">OK</Badge>
                            ) : result.lastChars ? (
                              <Badge variant="destructive" className="text-xs">Fehler (Key ...{result.lastChars})</Badge>
                            ) : (
                              <Badge variant="secondary" className="text-xs">Nicht konfiguriert</Badge>
                            )}
                          </div>
                          {result.error && result.error !== 'API key not configured' && (
                            <p className="text-xs text-destructive ml-6">{result.error}</p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
                {!keyTestResults && (
                  <p className="text-sm text-muted-foreground">
                    Klicke &quot;Keys testen&quot; um den Status der API-Verbindungen zu prüfen.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Model Selection per Use Case */}
            {modelsLoading ? (
              <Card>
                <CardContent className="py-8">
                  <div className="flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span className="text-sm text-muted-foreground">Lade verfügbare Modelle...</span>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                {USE_CASE_GROUPS.map(group => (
                  <Card key={group.title}>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">{group.title}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {group.useCases.map(useCaseKey => {
                        const info = (USE_CASE_DEFINITIONS as Record<string, UseCaseInfo>)[useCaseKey]
                        if (!info) return null
                        const models = getModelsForUseCase(useCaseKey)
                        const currentModel = modelConfig[useCaseKey] || info.defaultModel

                        return (
                          <div key={useCaseKey} className="flex items-center justify-between gap-4 py-2 border-b last:border-0">
                            <div className="min-w-0">
                              <Label className="text-sm font-medium">{info.label}</Label>
                              <p className="text-xs text-muted-foreground">{info.description}</p>
                            </div>
                            <Select
                              value={currentModel}
                              onValueChange={(value) =>
                                setModelConfig(prev => ({ ...prev, [useCaseKey]: value }))
                              }
                            >
                              <SelectTrigger className="w-[320px] shrink-0">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {[...models].sort((a, b) => {
                                  const aFav = isFavoriteModel(a.id) ? 0 : 1
                                  const bFav = isFavoriteModel(b.id) ? 0 : 1
                                  if (aFav !== bFav) return aFav - bFav
                                  return a.name.localeCompare(b.name)
                                }).map(model => {
                                  const pricing = formatPricing(model)
                                  const isFavorite = isFavoriteModel(model.id)
                                  return (
                                    <SelectItem key={model.id} value={model.id}>
                                      <span className="flex items-center gap-2">
                                        {isFavorite && (
                                          <ThumbsUp className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                        )}
                                        {model.name}
                                        {pricing && (
                                          <span className="text-xs text-muted-foreground">
                                            {pricing}
                                          </span>
                                        )}
                                      </span>
                                    </SelectItem>
                                  )
                                })}
                                {models.length === 0 && (
                                  <SelectItem value={info.defaultModel} disabled>
                                    Keine Modelle verfügbar
                                  </SelectItem>
                                )}
                              </SelectContent>
                            </Select>
                          </div>
                        )
                      })}
                    </CardContent>
                  </Card>
                ))}

                {/* Translation — Link to Languages page */}
                <Card>
                  <CardContent className="py-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-sm font-medium">Übersetzung</Label>
                        <p className="text-xs text-muted-foreground">
                          Modell-Auswahl pro Sprache in der Sprachverwaltung
                        </p>
                      </div>
                      <Button variant="outline" size="sm" asChild>
                        <Link href="/admin/languages">
                          Sprachen verwalten
                          <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>

                {/* Save Button + Pricing Freshness */}
                <div className="space-y-2">
                  {modelsError && (
                    <div className="flex items-center gap-2 text-sm text-red-600">
                      <XCircle className="h-4 w-4 shrink-0" />
                      {modelsError}
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <Button onClick={saveModelConfiguration} disabled={savingModels}>
                        {savingModels ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        Modelle speichern
                      </Button>
                      {modelsSaved && (
                        <span className="text-sm text-green-600 flex items-center gap-1">
                          <CheckCircle className="h-4 w-4" />
                          Gespeichert
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      {pricingLastUpdated && (() => {
                        const daysSince = Math.floor((Date.now() - new Date(pricingLastUpdated).getTime()) / 86400000)
                        const isStale = daysSince > 30
                        return (
                          <span
                            className={`text-xs flex items-center gap-1 ${isStale ? 'text-orange-500' : 'text-muted-foreground'}`}
                            title="Preise werden manuell in lib/ai/model-pricing.ts gepflegt — die Anbieter bieten keine Preis-API an."
                          >
                            {isStale && <AlertTriangle className="h-3 w-3" />}
                            Preise manuell gepflegt: {new Date(pricingLastUpdated).toLocaleDateString('de-DE')}
                            {isStale && ` (${daysSince} Tage — lib/ai/model-pricing.ts prüfen)`}
                          </span>
                        )
                      })()}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={refreshModels}
                        disabled={refreshingModels}
                        title="Lädt die Modell-Liste der Anbieter neu. Aktualisiert keine Preise — die werden manuell in lib/ai/model-pricing.ts gepflegt."
                      >
                        <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshingModels ? 'animate-spin' : ''}`} />
                        Modell-Liste neu laden
                      </Button>
                      {refreshSuccess && (
                        <span className="text-xs text-green-600 flex items-center gap-1">
                          <CheckCircle className="h-3 w-3" />
                          Aktualisiert
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </TabsContent>

        {/* ========== Zeitplan Tab ========== */}
        <TabsContent value="schedule">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Clock className="h-5 w-5" />
                Zeitplan
              </CardTitle>
              <CardDescription>
                Wann sollen Newsletter abgerufen, analysiert und Blogposts generiert werden?
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {scheduleLoading ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-sm text-muted-foreground">Lade Zeitplan...</span>
                </div>
              ) : (
                <>
                  <TimezoneRow
                    value={schedule.timezone ?? DEFAULT_TIMEZONE}
                    onChange={(timezone) => setSchedule({ ...schedule, timezone })}
                  />
                  <ScheduleRow
                    label="Daily Repo Crawl"
                    description="Wann sollen Newsletter und WebCrawl-Artikel abgerufen werden?"
                    config={schedule.newsletterFetch}
                    onChange={(config) => setSchedule({ ...schedule, newsletterFetch: config })}
                  timezone={schedule.timezone ?? DEFAULT_TIMEZONE}
                  />
                  <ScheduleRow
                    label="WebCrawl Abruf"
                    description="Wann sollen WebCrawl-Artikel aus Gmail abgerufen werden?"
                    config={schedule.webcrawlFetch}
                    onChange={(config) => setSchedule({ ...schedule, webcrawlFetch: config })}
                  timezone={schedule.timezone ?? DEFAULT_TIMEZONE}
                  />
                  <ScheduleRow
                    label="News & Synthese Erstellung"
                    description="Wann soll der Digest generiert werden?"
                    config={schedule.dailyAnalysis}
                    onChange={(config) => setSchedule({ ...schedule, dailyAnalysis: config })}
                  timezone={schedule.timezone ?? DEFAULT_TIMEZONE}
                  />
                  <ScheduleRow
                    label={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4" /> AI Artikel erstellen</span>}
                    description="Wann soll aus dem Digest ein Blogpost mit Bildern generiert werden?"
                    config={schedule.postGeneration}
                    onChange={(config) => setSchedule({ ...schedule, postGeneration: config })}
                    timezone={schedule.timezone ?? DEFAULT_TIMEZONE}
                    maxItemsField={{ label: 'Anzahl News-Artikel', min: 1, max: 40 }}
                  />
                  <ScheduleRow
                    label={<span className="flex items-center gap-2"><Mail className="h-4 w-4" /> Newsletter-Versand</span>}
                    description="Wann soll der Newsletter an Subscriber versendet werden?"
                    config={schedule.newsletterSend}
                    onChange={(config) => setSchedule({ ...schedule, newsletterSend: config })}
                  timezone={schedule.timezone ?? DEFAULT_TIMEZONE}
                  />

                  {/* Save Button */}
                  <div className="flex items-center gap-4">
                    <Button onClick={saveSchedule} disabled={savingSchedule}>
                      {savingSchedule ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                      Zeitplan speichern
                    </Button>
                    {scheduleSuccess && (
                      <span className="text-sm text-green-600 flex items-center gap-1">
                        <CheckCircle className="h-4 w-4" />
                        Gespeichert
                      </span>
                    )}
                  </div>

                  {/* Manual Trigger */}
                  <div className="mt-6 pt-4 border-t">
                    <div className="flex items-center justify-between">
                      <div>
                        <Label className="text-base">Manuell ausführen</Label>
                        <p className="text-sm text-muted-foreground">
                          Alle aktivierten Tasks jetzt ausführen (überspringt Zeitplan)
                        </p>
                      </div>
                      <Button variant="outline" onClick={triggerScheduledTasks} disabled={triggeringSchedule}>
                        {triggeringSchedule ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
                        Jetzt ausführen
                      </Button>
                    </div>
                    {triggerResult && (
                      <div className="mt-3 space-y-2">
                        <div className={`flex items-center gap-2 text-sm ${triggerResult.success ? 'text-green-600' : 'text-red-600'}`}>
                          {triggerResult.success ? <CheckCircle className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                          {triggerResult.message}
                        </div>
                        {triggerResult.details && Object.keys(triggerResult.details).length > 0 && (
                          <div className="rounded-md bg-muted p-3 text-xs space-y-1">
                            {Object.entries(triggerResult.details).map(([task, status]) => (
                              <div key={task} className="flex justify-between">
                                <span className="text-muted-foreground">{task}</span>
                                <span>{status}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground mt-4">
                    Hinweis: Alle Zeiten gelten in der oben gewählten Zeitzone (Sommerzeit automatisch). Der Scheduler läuft alle 15 Minuten und startet jede Aufgabe beim ersten Tick nach der geplanten Zeit, einmal pro Tag.
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ========== Verbindungen Tab ========== */}
        <TabsContent value="connections">
          <ConnectionsTab loading={loading} gmailStatus={gmailStatus} onConnectGmail={handleConnectGmail} />
        </TabsContent>

        {/* ========== Export Tab ========== */}
        <TabsContent value="export">
          <div className="space-y-6">
            <ExportSubscribers />
          </div>
        </TabsContent>

        {/* ========== Cover Animation Tab ========== */}
        <TabsContent value="cover">
          <div className="space-y-6">
            <CoverAnimationSettings />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
