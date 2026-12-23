'use client'

import { Suspense, useEffect, useState, useRef, useCallback, useMemo } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams, useRouter } from 'next/navigation'
import { Volume2, Mic, CheckCircle, Loader2, Save, Play, AlertTriangle, Info, Pause, Sparkles, Clock, FileText, Headphones, Users, History, Radio, FlaskConical } from 'lucide-react'
import { useStudioProduction } from '@/components/admin/audio/use-studio-production'
import { StudioProgress } from '@/components/admin/audio/studio-progress'
import { StereoPodcastPlayer } from '@/components/stereo-podcast-player'
import { episodeWords } from '@/lib/tts/script-parser'
import type { SegmentMetadata } from '@/lib/audio/stereo-mixer'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { AudioFile } from '@/components/admin/audio-file-manager'
import type { GeminiCast } from '@/components/admin/gemini-voice-settings'
import {
  DEFAULT_GEMINI_TTS_MODEL,
  DEFAULT_GEMINI_VOICES,
  ttsLangOf,
  type GeminiTTSModel,
  type PodcastTTSLang,
  type PodcastTTSProvider,
} from '@/lib/tts/gemini-voices'
import { GEMINI_MODEL_LABELS } from '@/lib/tts/podcast-voices'
import type { AudioEnvelope } from '@/lib/audio/envelope'
import {
  DEFAULT_MIXING,
  EXAMPLE_PODCAST_SCRIPT,
  PODCAST_LOCALES,
  describeRun,
  describeScriptError,
  readScriptResponse,
  readTranslatedMetadata,
  translationErrorText,
  type MixingSettings,
  type PersonalityState,
  type PodcastLocale,
  type ScriptRunInfo,
  type TTSModel,
  type TTSSettings,
  type TTSVoice,
} from '@/components/admin/audio/types'

const RecordingTab = dynamic(
  () => import('@/components/admin/audio/recording-tab').then((m) => m.RecordingTab),
  { ssr: false },
)
const CharacterTab = dynamic(
  () => import('@/components/admin/audio/character-tab').then((m) => m.CharacterTab),
  { ssr: false },
)
const PodigeeTab = dynamic(
  () => import('@/components/admin/audio/podigee-tab').then((m) => m.PodigeeTab),
  { ssr: false },
)
const PodcastTimeMachine = dynamic(
  () => import('@/components/admin/podcast-time-machine').then((m) => m.PodcastTimeMachine),
  { ssr: false },
)
const PodcastRegiePanel = dynamic(
  () => import('@/components/admin/podcast-regie-panel').then((m) => m.PodcastRegiePanel),
  { ssr: false },
)
const PodcastVoiceLab = dynamic(
  () => import('@/components/admin/podcast-voice-lab').then((m) => m.PodcastVoiceLab),
  { ssr: false },
)

export default function AudioPageWrapper() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
      <AudioPage />
    </Suspense>
  )
}

function AudioPage() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const [ttsSettings, setTtsSettings] = useState<TTSSettings | null>(null)
  const [ttsLoading, setTtsLoading] = useState(true)
  const [ttsSaving, setTtsSaving] = useState(false)
  const [ttsSuccess, setTtsSuccess] = useState(false)

  // Sync active tab with URL ?tab= param
  const validTabs = useMemo(() => new Set(['episode', 'recording', 'voicelab', 'character', 'timemachine', 'podigee']), [])
  const tabFromUrl = searchParams.get('tab')
  const activeTab = validTabs.has(tabFromUrl ?? '') ? tabFromUrl! : 'episode'
  const setActiveTab = useCallback((tab: string) => {
    const params = new URLSearchParams(searchParams.toString())
    if (tab === 'episode') {
      params.delete('tab')
    } else {
      params.set('tab', tab)
    }
    const qs = params.toString()
    router.replace(`/admin/audio${qs ? `?${qs}` : ''}`, { scroll: false })
  }, [searchParams, router])

  // Podcast-specific state
  const [podcastDuration, setPodcastDuration] = useState(15)
  const [podcastScript, setPodcastScript] = useState(EXAMPLE_PODCAST_SCRIPT)
  const [podcastGenerating, setPodcastGenerating] = useState(false)
  const [podcastAudioUrl, setPodcastAudioUrl] = useState<string | null>(null)
  const [podcastError, setPodcastError] = useState<string | null>(null)
  const [podcastDurationSeconds, setPodcastDurationSeconds] = useState<number | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  // Voice state
  const [openaiHostVoice, setOpenaiHostVoice] = useState<TTSVoice>('shimmer')
  const [openaiGuestVoice, setOpenaiGuestVoice] = useState<TTSVoice>('fable')
  const [openaiModel, setOpenaiModel] = useState<TTSModel>('gpt-4o-mini-tts')
  // Anbieter der Podcast-Jobs und Gemini-Besetzung (seit 2026-11-16)
  const [ttsProvider, setTtsProvider] = useState<PodcastTTSProvider>('openai')
  const [geminiCast, setGeminiCast] = useState<GeminiCast>({ model: DEFAULT_GEMINI_TTS_MODEL, voices: DEFAULT_GEMINI_VOICES })
  // Testlauf: Audio nicht mit dem Post verknüpfen (keine Live-Folge, kein Gedächtnis)
  const [testRun, setTestRun] = useState(false)

  // Stereo mixing data
  const [segmentUrls, setSegmentUrls] = useState<string[]>([])
  const [segmentMetadata, setSegmentMetadata] = useState<SegmentMetadata[]>([])

  // Post selection for script generation
  const [recentPosts, setRecentPosts] = useState<Array<{ id: string; title: string; slug: string; created_at: string; excerpt?: string }>>([])
  const [selectedPostId, setSelectedPostId] = useState<string>('')
  const [selectedLocale, setSelectedLocale] = useState<PodcastLocale>('en')
  const [scriptGenerating, setScriptGenerating] = useState(false)
  const [smalltalkTopic, setSmalltalkTopic] = useState('')
  const smalltalkEdited = useRef(false)
  const [dialogueRules, setDialogueRules] = useState('')
  const [dialogueRulesDefault, setDialogueRulesDefault] = useState('')
  const [scriptGenerated, setScriptGenerated] = useState(false)
  const [scriptRunInfo, setScriptRunInfo] = useState<ScriptRunInfo | null>(null)
  // Zählt Skript-Erzeugungen, damit die Karte „Tagesregie“ danach neu lädt.
  const [regieRefresh, setRegieRefresh] = useState(0)
  // Solange ein Script oder Audio entsteht, ist kein zweiter Start möglich
  // (Betreiber 2026-11-10: „Podcast generieren" war während der
  // Script-Erzeugung klickbar). Der State sperrt die Buttons, der Ref fängt
  // einen Doppelklick ab, bevor React neu gerendert hat.
  const podcastBusyRef = useRef(false)
  const [scriptModified, setScriptModified] = useState(false)

  // Mixing state
  const [mixing, setMixing] = useState<MixingSettings>({ ...DEFAULT_MIXING })
  const [mixingSaving, setMixingSaving] = useState(false)
  const [mixingSuccess, setMixingSuccess] = useState(false)

  // Personality state (per locale)
  const [personalityMap, setPersonalityMap] = useState<Record<string, PersonalityState>>({})
  const [personalityLocale, setPersonalityLocale] = useState<string>('en')
  const [personalityLoading, setPersonalityLoading] = useState(false)
  const personality = personalityMap[personalityLocale] ?? null

  // Audio files state
  const [audioFiles, setAudioFiles] = useState<AudioFile[]>([])

  // Podigee publishing state
  const [podigeeTitle, setPodigeeTitle] = useState('')
  const [podigeeSubtitle, setPodigeeSubtitle] = useState('')
  const [podigeeDescription, setPodigeeDescription] = useState('')
  const [podigeePublishing, setPodigeePublishing] = useState(false)
  const [podigeeEpisodeUrl, setPodigeeEpisodeUrl] = useState<string | null>(null)
  const [podigeeError, setPodigeeError] = useState<string | null>(null)
  const [podigeeTranslating, setPodigeeTranslating] = useState(false)
  const [podigeePublishDate, setPodigeePublishDate] = useState('')
  const [coverModalOpen, setCoverModalOpen] = useState(false)
  // Latest recording from history (used when no recording was generated in this session)
  // Die letzten Aufnahmen als AUSWAHL statt nur der jüngsten.
  //
  // Vorher hielt der Tab genau eine Episode — `episodes[0]` — und nahm damit
  // blind die zuletzt erzeugte Aufnahme, egal zu welchem Artikel sie gehörte.
  // Am 2026-08-07 lag die jüngste Aufnahme (06:05) bei einem inzwischen
  // ARCHIVIERTEN Artikel ohne Cover, die eigentlich zu veröffentlichende (05:51)
  // eine Position dahinter. Ergebnis: kaputtes Cover-Vorschaubild und die
  // falsche Episode im Publish-Formular, ohne jede Möglichkeit, das zu ändern.
  const [podigeeEpisodes, setPodigeeEpisodes] = useState<Array<{
    id: string
    post_id: string
    audio_url: string
    title: string | null
    script: string | null
    created_at: string
  }>>([])
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('')
  const [latestEpisodeLoading, setLatestEpisodeLoading] = useState(false)

  // Die gewählte Episode — Default ist die zuletzt erzeugte (Index 0), das
  // bisherige Verhalten. Der Fallback auf [0] greift, solange noch nichts
  // gewählt ist.
  const latestEpisode = podigeeEpisodes.find((e) => e.id === selectedEpisodeId) ?? podigeeEpisodes[0] ?? null

  // Effective values: prefer current session recording, fall back to latest history
  const effectiveAudioUrl = podcastAudioUrl || latestEpisode?.audio_url || null

  // Der Artikel MUSS zu der Aufnahme gehören, die hier veröffentlicht wird —
  // sonst laufen Cover und Audio auseinander.
  //
  // Vorher hatte `selectedPostId` Vorrang. Der wird beim Laden der Seite
  // automatisch auf den NEUESTEN Artikel gesetzt (fetchRecentPosts, inkl.
  // Entwürfe), hat mit der abgespielten Aufnahme aber nichts zu tun. Am
  // 2026-08-07 war der neueste Artikel ein archivierter ohne Cover, während
  // Titel, Shownotes und MP3 aus der History-Episode eines anderen Artikels
  // kamen: das Publish-Formular zeigte korrekte Metadaten und ein kaputtes
  // Cover-Vorschaubild, weil die Cover-Route für den falschen Artikel suchte
  // und 404 lieferte.
  //
  // Läuft eine Session-Aufnahme, gilt weiterhin selectedPostId — für DEN
  // Artikel wurde ja gerade aufgenommen.
  const effectivePostId = podcastAudioUrl
    ? selectedPostId
    : (latestEpisode?.post_id || selectedPostId || '')

  // Job-based podcast generation state
  const [podcastProgress, setPodcastProgress] = useState(0)
  const [podcastPhase, setPodcastPhase] = useState<string | null>(null)
  const [podcastCurrentLine, setPodcastCurrentLine] = useState(0)
  const [podcastTotalLines, setPodcastTotalLines] = useState(0)

  const restoredStudioPost = useRef(false)
  const studioAudioUrl = useRef<string | null>(null)
  const studio = useStudioProduction(job => {
    const request = job.script_request
    restoredStudioPost.current = true
    smalltalkEdited.current = true
    setSelectedPostId(request.postId)
    setSelectedLocale(request.locale as PodcastLocale)
    setSmalltalkTopic(request.smalltalkTopic || '')
    setTestRun(request.testRun)
    setPodcastAudioUrl(null)
    setPodcastError(null)
    setPodcastScript('')
    setScriptGenerated(false)
    setScriptRunInfo(null)
    setScriptModified(false)
    setSegmentUrls([])
    setSegmentMetadata([])
  }, (job, details) => {
    if (details.script) {
      setPodcastScript(details.script)
      setScriptRunInfo(job.script_request.runInfo ?? null)
      setScriptGenerated(true)
      setRegieRefresh(n => n + 1)
    }
    if (details.audioUrl) {
      studioAudioUrl.current = details.audioUrl
      const metadata = job.script_request.metadata
      setPodigeeEpisodeUrl(null)
      setPodigeeError(!metadata && !job.script_request.testRun ? 'Englischer Titel und Shownotes fehlen.' : null)
      setPodigeeTitle(metadata?.title ?? '')
      setPodigeeSubtitle(metadata?.subtitle ?? '')
      setPodigeeDescription(metadata?.description ?? '')
      setPodcastAudioUrl(details.audioUrl)
      setPodcastDurationSeconds(details.durationSeconds ?? null)
      setSegmentUrls(details.segmentUrls ?? [])
      setSegmentMetadata(details.segmentMetadata ?? [])
    }
  })
  const podcastBusy = scriptGenerating || podcastGenerating || studio.busy

  // Estimated word count
  const estimatedWordCount = episodeWords(podcastDuration)

  // Script line count
  const scriptLineCount = podcastScript.split('\n').filter(line =>
    line.trim().match(/^(HOST|GUEST):/i)
  ).length

  // ---------------------------------------------------------------------------
  // Data Fetching
  // ---------------------------------------------------------------------------

  const mountedRef = useRef(true)
  const audioFilesLoadedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    fetchTTSSettings()
    fetchRecentPosts()
    fetchSmalltalkTopic()
    fetchPersonality()
  }, [])

  useEffect(() => {
    if (activeTab === 'recording' && !audioFilesLoadedRef.current) {
      audioFilesLoadedRef.current = true
      fetchAudioFiles()
    }
  }, [activeTab])

  // Fetch personality when Character tab becomes active
  useEffect(() => {
    if (activeTab === 'character' && Object.keys(personalityMap).length === 0 && !personalityLoading) {
      fetchPersonality()
    }
  }, [activeTab])

  // Die letzten 10 Aufnahmen laden, wenn der Podigee-Tab aktiv wird (einmalig).
  // Zehn statt einer, damit eine verwaiste jüngste Aufnahme nicht mehr die
  // einzige Wahl ist (s. Kommentar an podigeeEpisodes).
  useEffect(() => {
    if (activeTab !== 'podigee') return
    if (podigeeEpisodes.length > 0 || latestEpisodeLoading) return
    setLatestEpisodeLoading(true)
    fetch('/api/admin/podcast-history')
      .then(res => res.json())
      .then(data => {
        const eps = (data.episodes ?? []).slice(0, 10)
        setPodigeeEpisodes(eps)
        // Default: die zuletzt erzeugte Audio-Datei.
        setSelectedEpisodeId(eps[0]?.id ?? '')
      })
      .catch(() => {})
      .finally(() => setLatestEpisodeLoading(false))
  }, [activeTab])

  // Set default Podigee publish date from selected post's created_at
  useEffect(() => {
    const post = recentPosts.find(p => p.id === selectedPostId) || recentPosts[0]
    if (post?.created_at) {
      setPodigeePublishDate(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(post.created_at))
      )
    }
  }, [selectedPostId, recentPosts])

  // Auto-translate when a new session recording is ready
  useEffect(() => {
    if (!podcastAudioUrl || !selectedPostId || podcastAudioUrl === studioAudioUrl.current) return
    const post = recentPosts.find(p => p.id === selectedPostId)
    if (!post) return
    setPodigeeEpisodeUrl(null)
    setPodigeeError(null)
    setPodigeeTranslating(true)
    fetch('/api/podcast/translate-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: post.title, excerpt: post.excerpt || '', script: podcastScript }),
    })
      .then(readTranslatedMetadata)
      .then(data => {
        setPodigeeTitle(data.title)
        setPodigeeSubtitle(data.subtitle)
        setPodigeeDescription(data.description)
      })
      .catch((err: unknown) => {
        // Deutsche Werte nur noch als sichtbar markierter Notbehelf.
        setPodigeeTitle(post.title)
        setPodigeeSubtitle('')
        setPodigeeDescription(post.excerpt || '')
        setPodigeeError(translationErrorText(err))
      })
      .finally(() => setPodigeeTranslating(false))
  }, [podcastAudioUrl])

  // Auto-translate from latest history episode (when no session recording exists)
  useEffect(() => {
    if (!latestEpisode || podcastAudioUrl || podigeeTitle) return
    const title = latestEpisode.title || ''
    if (!title) return
    setPodigeeEpisodeUrl(null)
    setPodigeeError(null)
    setPodigeeTranslating(true)
    fetch('/api/podcast/translate-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, excerpt: '', script: latestEpisode.script }),
    })
      .then(readTranslatedMetadata)
      .then(data => {
        setPodigeeTitle(data.title)
        setPodigeeSubtitle(data.subtitle)
        setPodigeeDescription(data.description)
      })
      .catch((err: unknown) => {
        setPodigeeTitle(title)
        setPodigeeSubtitle('')
        setPodigeeError(translationErrorText(err))
      })
      .finally(() => setPodigeeTranslating(false))
  }, [latestEpisode])

  const fetchPersonality = useCallback(async () => {
    setPersonalityLoading(true)
    try {
      const res = await fetch('/api/admin/podcast-personality?locale=all')
      if (res.ok) {
        const data = await res.json()
        const map: Record<string, PersonalityState> = {}
        for (const p of (data.personalities || [])) {
          map[p.locale] = p
        }
        setPersonalityMap(map)
        // Auto-select first locale with data
        const locales = Object.keys(map)
        if (locales.length > 0 && !map[personalityLocale]) {
          setPersonalityLocale(locales[0])
        }
      }
    } catch (err) {
      console.error('Error fetching personality:', err)
    } finally {
      setPersonalityLoading(false)
    }
  }, [personalityLocale])

  const updateRelationship = useCallback(async (updates: Record<string, unknown>) => {
    if (!personality) return
    // Optimistic update
    setPersonalityMap(prev => ({
      ...prev,
      [personalityLocale]: { ...prev[personalityLocale], ...updates },
    }))
    try {
      const res = await fetch('/api/admin/podcast-personality', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: personalityLocale, updates }),
      })
      if (res.ok) {
        const data = await res.json()
        setPersonalityMap(prev => ({ ...prev, [personalityLocale]: data.personality }))
      } else {
        fetchPersonality() // Revert on error
      }
    } catch {
      fetchPersonality() // Revert on error
    }
  }, [personality, personalityLocale, fetchPersonality])

  async function fetchAudioFiles() {
    try {
      const res = await fetch('/api/admin/audio-files')
      if (res.ok) {
        const data = await res.json()
        setAudioFiles(data.files || [])
      }
    } catch (error) {
      console.error('Error fetching audio files:', error)
    }
  }

  async function fetchRecentPosts() {
    try {
      // Nur VERÖFFENTLICHTE Posts (Betreiber-Vorgabe 2026-08-16). `published=false`
      // schaltete den Statusfilter ganz ab — dadurch standen auch Entwürfe und
      // vor allem ARCHIVIERTE Artikel in der Auswahl, für die kein Podcast mehr
      // gebraucht wird. Der Standard der Route ist bereits „nur published",
      // deshalb genügt es, den Parameter wegzulassen.
      const res = await fetch('/api/admin/posts?limit=20')
      if (res.ok) {
        const data = await res.json()
        const posts = data.posts || []
        setRecentPosts(posts)
        if (posts.length > 0 && !selectedPostId && !restoredStudioPost.current) {
          setSelectedPostId(posts[0].id)
        }
      }
    } catch (error) {
      console.error('Error fetching posts:', error)
    }
  }

  async function fetchSmalltalkTopic() {
    try {
      const res = await fetch('/api/admin/smalltalk-topic')
      if (res.ok) {
        const data = await res.json()
        if (data.topic && !smalltalkEdited.current && !podcastBusyRef.current) {
          setSmalltalkTopic(data.topic)
        }
      }
    } catch (error) {
      console.error('Error fetching smalltalk topic:', error)
    }
  }

  async function publishToPodigee() {
    if (!effectiveAudioUrl || !effectivePostId || !podigeeTitle) return
    setPodigeePublishing(true)
    setPodigeeError(null)
    try {
      const res = await fetch('/api/podcast/publish-podigee', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId: effectivePostId,
          audioUrl: effectiveAudioUrl,
          title: podigeeTitle,
          subtitle: podigeeSubtitle,
          description: podigeeDescription,
          ...(podigeePublishDate ? { publishedAt: `${podigeePublishDate}T07:00:00.000+01:00` } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setPodigeeError(data.error || 'Unbekannter Fehler')
      } else {
        setPodigeeEpisodeUrl(data.episodeUrl)
      }
    } catch (error) {
      setPodigeeError(error instanceof Error ? error.message : 'Netzwerkfehler')
    } finally {
      setPodigeePublishing(false)
    }
  }

  async function fetchTTSSettings() {
    try {
      const res = await fetch('/api/admin/tts-settings')
      if (res.ok) {
        const data = await res.json()
        setTtsSettings(data)
        if (data.podcast_duration_minutes) {
          setPodcastDuration(data.podcast_duration_minutes)
        }
        if (typeof data.podcast_dialogue_rules_default_en === 'string') {
          setDialogueRulesDefault(data.podcast_dialogue_rules_default_en)
          setDialogueRules(data.podcast_dialogue_rules_en || data.podcast_dialogue_rules_default_en)
        }
        if (data.mixing_settings) {
          setMixing({ ...DEFAULT_MIXING, ...data.mixing_settings })
        }
        if (data.tts_model) {
          setOpenaiModel(data.tts_model as TTSModel)
        }
        if (data.podcast_host_voice_en) {
          setOpenaiHostVoice(data.podcast_host_voice_en as TTSVoice)
        }
        if (data.podcast_guest_voice_en) {
          setOpenaiGuestVoice(data.podcast_guest_voice_en as TTSVoice)
        }
        setTtsProvider(data.podcast_tts_provider === 'gemini' ? 'gemini' : 'openai')
        setGeminiCast({
          model: data.gemini_tts_model || DEFAULT_GEMINI_TTS_MODEL,
          voices: {
            de: { host: data.gemini_host_voice_de || DEFAULT_GEMINI_VOICES.de.host, guest: data.gemini_guest_voice_de || DEFAULT_GEMINI_VOICES.de.guest },
            en: { host: data.gemini_host_voice_en || DEFAULT_GEMINI_VOICES.en.host, guest: data.gemini_guest_voice_en || DEFAULT_GEMINI_VOICES.en.guest },
          },
        })
      }
    } catch (error) {
      console.error('Error fetching TTS settings:', error)
    } finally {
      setTtsLoading(false)
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function saveTTSSettings() {
    if (!ttsSettings) return
    setTtsSaving(true)
    setTtsSuccess(false)
    try {
      const res = await fetch('/api/admin/tts-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...ttsSettings,
          tts_model: openaiModel,
          podcast_host_voice_en: openaiHostVoice,
          podcast_guest_voice_en: openaiGuestVoice,
          podcast_duration_minutes: podcastDuration,
          podcast_dialogue_rules_en: dialogueRules.trim() && dialogueRules.trim() !== dialogueRulesDefault.trim() ? dialogueRules : null,
          podcast_tts_provider: ttsProvider,
          gemini_tts_model: geminiCast.model,
          gemini_host_voice_de: geminiCast.voices.de.host,
          gemini_guest_voice_de: geminiCast.voices.de.guest,
          gemini_host_voice_en: geminiCast.voices.en.host,
          gemini_guest_voice_en: geminiCast.voices.en.guest,
        }),
      })
      if (res.ok) {
        setTtsSuccess(true)
        setTimeout(() => setTtsSuccess(false), 3000)
      }
    } catch (error) {
      console.error('Error saving TTS settings:', error)
    } finally {
      setTtsSaving(false)
    }
  }

  // Stimmtest: Gemini-Besetzung eines Kits für eine Sprache speichern
  async function adoptGeminiCast(lang: PodcastTTSLang, model: GeminiTTSModel, host: string, guest: string) {
    const res = await fetch('/api/admin/tts-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gemini_tts_model: model,
        [`gemini_host_voice_${lang}`]: host,
        [`gemini_guest_voice_${lang}`]: guest,
      }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || 'Speichern fehlgeschlagen')
    }
    setGeminiCast((prev) => ({ model, voices: { ...prev.voices, [lang]: { host, guest } } }))
  }

  function updateMixing(key: keyof MixingSettings, value: number | boolean | string | AudioEnvelope) {
    setMixing(prev => ({ ...prev, [key]: value }))
  }

  async function saveMixingSettings() {
    setMixingSaving(true)
    setMixingSuccess(false)
    try {
      const res = await fetch('/api/admin/tts-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...ttsSettings,
          mixing_settings: JSON.stringify(mixing),
        }),
      })
      if (res.ok) {
        setMixingSuccess(true)
        setTimeout(() => setMixingSuccess(false), 3000)
      }
    } catch (error) {
      console.error('Error saving mixing settings:', error)
    } finally {
      setMixingSaving(false)
    }
  }

  async function requestStudioScript() {
    const res = await fetch('/api/podcast/generate-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postId: selectedPostId,
        locale: selectedLocale,
        durationMinutes: podcastDuration,
        smalltalkTopic: smalltalkTopic.trim() || undefined,
      }),
    })
    const data = await readScriptResponse(res)
    setPodcastScript(data.script)
    setScriptRunInfo(data)
    setRegieRefresh((n) => n + 1)
    setScriptGenerated(true)
    setScriptModified(false)
    setPodcastAudioUrl(null)
  }

  async function generateScriptFromPost() {
    if (podcastBusyRef.current) return
    if (!selectedPostId) {
      setPodcastError('Bitte wähle einen Post aus')
      return
    }
    podcastBusyRef.current = true
    setScriptGenerating(true)
    setPodcastError(null)
    try {
      await requestStudioScript()
    } catch (error) {
      console.error('Script generation error:', error)
      setPodcastError(describeScriptError(error))
    } finally {
      setScriptGenerating(false)
      podcastBusyRef.current = false
    }
  }

  function recordingOptions() {
    // Anbieter aus Admin → Audio → Recording; Gemini mit der Besetzung der Skriptsprache.
    const useGemini = ttsProvider === 'gemini'
    const geminiVoices = geminiCast.voices[ttsLangOf(selectedLocale)]
    const linkToPost = !!selectedPostId && !testRun
    return {
      hostVoiceId: useGemini ? geminiVoices.host : openaiHostVoice,
      guestVoiceId: useGemini ? geminiVoices.guest : openaiGuestVoice,
      provider: useGemini ? ('gemini' as const) : ('openai' as const),
      model: useGemini ? geminiCast.model : openaiModel,
      title: linkToPost ? `podcast-${selectedPostId}` : `test-${useGemini ? 'gemini' : 'openai'}-${Date.now()}`,
      postId: linkToPost ? selectedPostId : undefined,
      sourceLocale: selectedLocale,
    }
  }

  async function generateScriptAndPodcast() {
    if (podcastBusyRef.current || podcastBusy || !selectedPostId) return
    podcastBusyRef.current = true
    setPodcastError(null)
    try {
      await studio.start({
        postId: selectedPostId, locale: selectedLocale, durationMinutes: podcastDuration,
        smalltalkTopic: smalltalkTopic.trim().slice(0, 500) || undefined, testRun,
      }, recordingOptions())
    } catch (error) {
      setPodcastError(describeScriptError(error))
    } finally {
      podcastBusyRef.current = false
    }
  }

  async function generatePodcast() {
    if (podcastBusyRef.current || podcastBusy) return
    const script = podcastScript
    if (!script.trim()) {
      setPodcastError('Bitte gib ein Script ein')
      podcastBusyRef.current = false
      return
    }
    podcastBusyRef.current = true
    setPodcastGenerating(true)
    setPodcastError(null)
    setPodcastAudioUrl(null)
    setPodcastProgress(0)
    setPodcastPhase(null)
    setPodcastCurrentLine(0)

    try {
      const requestBody = { ...recordingOptions(), script }
      const createRes = await fetch('/api/podcast/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      })
      const createData = await createRes.json()
      if (!createRes.ok) throw new Error(createData.error || 'Job-Erstellung fehlgeschlagen')

      const jobId = createData.jobId
      setPodcastTotalLines(createData.totalLines)

      // Each invocation can run up to 800s. Long episodes checkpoint cleanly
      // and return { needsContinuation: true } so the next step gets a fresh budget.
      let processError = ''
      let processErrorAt = 0
      const runProcessSteps = async () => {
        for (let step = 0; step < 10 && mountedRef.current; step++) {
          const response = await fetch('/api/podcast/jobs/process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ jobId }),
          })
          if (!response.ok) {
            const problem = await response.json().catch(() => null)
            processError = problem?.error || 'Verarbeitung fehlgeschlagen (HTTP ' + response.status + ')'
            processErrorAt = Date.now()
            return
          }
          const payload = await response.json().catch(() => null)
          if (!payload?.needsContinuation) return
        }
      }
      runProcessSteps().catch(() => {
        processError = 'Verbindung zum Aufnahme-Worker unterbrochen'
        processErrorAt = Date.now()
      })

      let lastProgress = -1
      let lastProgressAt = Date.now()
      let completed = false
      while (!completed && mountedRef.current) {
        await new Promise(resolve => setTimeout(resolve, 2000))
        if (!mountedRef.current) break
        const statusRes = await fetch(`/api/podcast/jobs/${jobId}`, { credentials: 'include' })
        const status = await statusRes.json()
        if (!mountedRef.current) break
        if (!statusRes.ok) throw new Error(status.error || 'Status-Abfrage fehlgeschlagen')

        const nextProgress = status.progress || 0
        if (nextProgress !== lastProgress) {
          lastProgress = nextProgress
          lastProgressAt = Date.now()
        }

        setPodcastProgress(nextProgress)
        setPodcastPhase(status.studioPhase || null)
        setPodcastCurrentLine(status.currentLine || 0)
        setPodcastTotalLines(status.totalLines || 0)

        if (status.status === 'completed') {
          completed = true
          setPodcastAudioUrl(status.audioUrl)
          setPodcastDurationSeconds(status.durationSeconds)
          if (status.segmentUrls && status.segmentMetadata) {
            setSegmentUrls(status.segmentUrls)
            setSegmentMetadata(status.segmentMetadata)
          } else {
            setSegmentUrls([])
            setSegmentMetadata([])
          }
        } else if (status.status === 'failed') {
          throw new Error(status.errorMessage || 'Podcast-Generierung fehlgeschlagen')
        } else if (processError && (status.status === 'pending' || Date.now() - Math.max(processErrorAt, lastProgressAt) > 30_000)) {
          throw new Error(processError)
        }
      }
    } catch (error) {
      console.error('Podcast generation error:', error)
      setPodcastError(error instanceof Error ? error.message : 'Unbekannter Fehler')
    } finally {
      setPodcastGenerating(false)
      podcastBusyRef.current = false
    }
  }

  function togglePlayback() {
    if (!audioRef.current) return
    if (isPlaying) {
      audioRef.current.pause()
    } else {
      audioRef.current.play()
    }
    setIsPlaying(!isPlaying)
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-full overflow-x-clip">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
          <Volume2 className="h-6 w-6" />
          Audio
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Podcast-Episoden, Aufnahme-Einstellungen und Charakter-Entwicklung
        </p>
      </div>

      <StudioProgress studio={studio} disabled={scriptGenerating || podcastGenerating}
        title={recentPosts.find(post => post.id === studio.job?.script_request.postId)?.title} />
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full max-w-3xl grid-cols-6">
          <TabsTrigger value="episode" className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            Episode
          </TabsTrigger>
          <TabsTrigger value="recording" className="flex items-center gap-2">
            <Mic className="h-4 w-4" />
            Recording
          </TabsTrigger>
          <TabsTrigger value="voicelab" className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4" />
            Stimmtest
          </TabsTrigger>
          <TabsTrigger value="character" className="flex items-center gap-2">
            <Users className="h-4 w-4" />
            Character
          </TabsTrigger>
          <TabsTrigger value="timemachine" className="flex items-center gap-2">
            <History className="h-4 w-4" />
            Time Machine
          </TabsTrigger>
          <TabsTrigger value="podigee" className="flex items-center gap-2">
            <Radio className="h-4 w-4" />
            Podigee
          </TabsTrigger>
        </TabsList>

        {/* ================================================================ */}
        {/* EPISODE TAB                                                      */}
        {/* ================================================================ */}
        <TabsContent value="episode" className="space-y-6">
          {/* Episode Script */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Sparkles className="h-5 w-5" />
                Episode Script
              </CardTitle>
              <CardDescription>
                Generiere ein Podcast-Script aus einem Blog-Post oder teste mit einem eigenen Script
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Post Selection */}
              <div className="space-y-3 p-4 bg-muted/30 rounded-lg border">
                <Label className="text-sm font-medium">Script aus Post generieren</Label>
                <div className="grid gap-3 sm:grid-cols-[1fr_120px_auto]">
                  <Select value={selectedPostId} disabled={podcastBusy} onValueChange={setSelectedPostId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Post auswählen..." />
                    </SelectTrigger>
                    <SelectContent>
                      {recentPosts.map((post) => (
                        <SelectItem key={post.id} value={post.id}>
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="text-xs text-muted-foreground shrink-0 tabular-nums">
                              {new Date(post.created_at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                            </span>
                            <span className="truncate">{post.title}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select value={selectedLocale} disabled={podcastBusy} onValueChange={(v) => setSelectedLocale(v as PodcastLocale)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PODCAST_LOCALES.map((loc) => (
                        <SelectItem key={loc.code} value={loc.code}>{loc.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button onClick={generateScriptAndPodcast} disabled={podcastBusy || !selectedPostId || ttsLoading}>
                    {studio.starting || (studio.job && studio.busy) ? (
                      <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Produktion läuft …</>
                    ) : scriptGenerating ? (
                      <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Script wird generiert...</>
                    ) : podcastGenerating ? (
                      <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Audio wird generiert...</>
                    ) : (
                      <><Sparkles className="mr-2 h-4 w-4" />Script + Audio generieren</>
                    )}
                  </Button>
                  <Button onClick={generateScriptFromPost} disabled={podcastBusy || !selectedPostId} variant="outline" size="sm">
                    Nur Script
                  </Button>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="smalltalk-topic" className="text-xs font-medium text-muted-foreground">Smalltalk <span className="font-normal">(optional)</span></Label>
                  <Textarea
                    id="smalltalk-topic"
                    value={smalltalkTopic}
                    onChange={(e) => {
                      smalltalkEdited.current = true
                      setSmalltalkTopic(e.target.value)
                    }}
                    disabled={podcastBusy}
                    placeholder="z.B. KI-generierte Musik, Deepseek-Überraschung, ..."
                    className="text-sm h-[80px] resize-y"
                  />
                  <p className="text-xs text-muted-foreground">
                    Die ersten 500 Zeichen aus deiner Eingabe oder der „+smalltalk“-Mail geben das Thema für den Einstieg vor.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-muted-foreground">Mood</Label>
                  <Select
                    value={personalityMap[selectedLocale]?.current_mood || 'optimistic'}
                    onValueChange={async (value) => {
                      setPersonalityMap(prev => ({
                        ...prev,
                        [selectedLocale]: { ...prev[selectedLocale], current_mood: value },
                      }))
                      await fetch('/api/admin/podcast-personality', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ locale: selectedLocale, updates: { current_mood: value } }),
                      })
                    }}
                  >
                    <SelectTrigger className="h-8 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="euphoric">Euphorisch</SelectItem>
                      <SelectItem value="optimistic">Optimistisch</SelectItem>
                      <SelectItem value="neutral">Neutral</SelectItem>
                      <SelectItem value="negative">Negativ</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">Wird nach jeder Episode automatisch neu gewürfelt</p>
                </div>
                <p className="text-xs text-muted-foreground">
                  Claude generiert ein Podcast-Script basierend auf dem Post-Content (~{podcastDuration} Min)
                </p>
              </div>

              {/* Script Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm font-medium">Script</Label>
                    {scriptGenerated && scriptModified && (
                      <Badge variant="outline" className="text-xs text-yellow-700 border-yellow-400">bearbeitet</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <FileText className="h-3 w-3" />
                    {scriptLineCount} Zeilen
                  </div>
                </div>
                <Textarea
                  value={podcastScript}
                  readOnly={studio.busy}
                  onChange={(e) => {
                    setPodcastScript(e.target.value)
                    if (scriptGenerated) setScriptModified(true)
                  }}
                  placeholder="HOST: [cheerful and warm, slightly faster pacing] Welcome to the show!&#10;GUEST: [contemplative, measured pacing] Thanks for having me..."
                  className="font-mono text-sm h-[300px]"
                />
                <p className="text-xs text-muted-foreground">
                  Format: <code className="bg-muted px-1 rounded">HOST:</code> oder <code className="bg-muted px-1 rounded">GUEST:</code> gefolgt von Voice-Directions wie <code className="bg-muted px-1 rounded">[indignant, emphatic, fast]</code>.
                </p>
                {scriptGenerated && !scriptModified && scriptRunInfo?.editorial && (
                  <details className="text-sm" open={!!scriptRunInfo.editorial.issues.length}>
                    <summary>Gesamtlektüre · {scriptRunInfo.editorial.words} Wörter · ca. {Math.floor(scriptRunInfo.editorial.seconds / 60)}:{String(scriptRunInfo.editorial.seconds % 60).padStart(2, '0')} min</summary>
                    {scriptRunInfo.editorial.issues.map((issue, i) => <p className="text-destructive" key={i}>{issue}</p>)}
                    {scriptRunInfo.editorial.scenes.map((scene, i) => <p key={i}>{scene.name} · {scene.seconds} s · {scene.words} Wörter</p>)}
                  </details>
                )}
                {scriptGenerated && describeRun(scriptRunInfo) && (
                  <p className="text-xs text-muted-foreground">{describeRun(scriptRunInfo)}</p>
                )}
              </div>

              {/* Stimmen und Testlauf */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
                <span className="text-muted-foreground">
                  Stimmen:{' '}
                  {ttsProvider === 'gemini'
                    ? `${GEMINI_MODEL_LABELS[geminiCast.model] ?? geminiCast.model} · ${geminiCast.voices[ttsLangOf(selectedLocale)].host} / ${geminiCast.voices[ttsLangOf(selectedLocale)].guest}`
                    : `OpenAI ${openaiModel} · ${openaiHostVoice} / ${openaiGuestVoice}`}
                  {' '}(ändern unter Recording, vergleichen unter Stimmtest)
                </span>
                <div className="flex items-center gap-2">
                  <Switch id="podcast-test-run" checked={testRun} onCheckedChange={setTestRun} disabled={podcastBusy || !selectedPostId} />
                  <Label htmlFor="podcast-test-run" className="text-sm">
                    Testlauf: Audio nicht mit dem Post verknüpfen
                  </Label>
                </div>
              </div>

              {/* Generate Button & Status */}
              <div className="flex items-center gap-4">
                <Button onClick={() => generatePodcast()} disabled={podcastBusy || !podcastScript.trim()} className="min-w-[180px]">
                  {podcastGenerating ? (
                    <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Generiere...</>
                  ) : scriptGenerating ? (
                    <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Script entsteht...</>
                  ) : (
                    <><Sparkles className="mr-2 h-4 w-4" />Podcast generieren</>
                  )}
                </Button>

                {podcastGenerating && podcastTotalLines > 0 && (
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">
                        {podcastPhase === 'saving' || podcastProgress >= 98
                          ? 'Fertige MP3 speichern & mit Beitrag verknüpfen…'
                          : podcastPhase === 'mixing' || podcastPhase === 'mix_pending' || (podcastProgress >= 90 && podcastCurrentLine >= podcastTotalLines)
                            ? 'Intro, Outro & MP3 mischen…'
                            : `Stimmen aufnehmen & prüfen: Zeile ${podcastCurrentLine} / ${podcastTotalLines}`
                        }
                      </span>
                      <span className="font-medium">{podcastProgress}%</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div className="h-full bg-primary transition-all duration-300" style={{ width: `${podcastProgress}%` }} />
                    </div>
                  </div>
                )}
                {podcastGenerating && podcastTotalLines === 0 && (
                  <span className="text-sm text-muted-foreground">Starte Job...</span>
                )}
              </div>

              {/* Error */}
              {podcastError && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertDescription>{podcastError}</AlertDescription>
                </Alert>
              )}

              {/* Audio Player */}
              {podcastAudioUrl && (
                <div className="space-y-4">
                  {segmentUrls.length > 0 && segmentMetadata.length > 0 ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <Headphones className="h-4 w-4 text-green-500" />
                        <span className="font-medium text-green-600">Stereo Player</span>
                        <span className="text-muted-foreground">(HOST 65% links, GUEST 65% rechts)</span>
                      </div>
                      <StereoPodcastPlayer
                        segmentUrls={segmentUrls}
                        segmentMetadata={segmentMetadata}
                        title="test-podcast"
                        overlapSettings={{
                          reaction_ms: mixing.overlap_reaction_ms,
                          interrupt_ms: mixing.overlap_interrupt_ms,
                          question_ms: mixing.overlap_question_ms,
                          speaker_ms: mixing.overlap_speaker_ms,
                          overlapping_ms: mixing.overlap_overlapping_ms,
                        }}
                      />
                    </div>
                  ) : (
                    <div className="space-y-3 p-4 bg-muted/50 rounded-lg">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <Button variant="outline" size="icon" onClick={togglePlayback} className="h-10 w-10">
                            {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                          </Button>
                          <div>
                            <p className="text-sm font-medium">Podcast Preview (Mono)</p>
                            <p className="text-xs text-muted-foreground flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {podcastDurationSeconds ? `~${Math.floor(podcastDurationSeconds / 60)}:${String(podcastDurationSeconds % 60).padStart(2, '0')}` : 'Unbekannt'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <a
                            href={podcastAudioUrl}
                            download="synthszr-podcast.mp3"
                            className="text-xs text-blue-500 hover:underline"
                          >
                            MP3 ↓
                          </a>
                          {selectedPostId && (
                            <a
                              href={`/api/podcast/cover-image?postId=${selectedPostId}`}
                              download="synthszr-podcast-cover.png"
                              className="text-xs text-green-500 hover:underline"
                            >
                              Cover ↓
                            </a>
                          )}
                        </div>
                      </div>
                      <audio
                        ref={audioRef}
                        src={podcastAudioUrl}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onEnded={() => setIsPlaying(false)}
                        controls
                        className="w-full h-10"
                      />
                    </div>
                  )}


                </div>
              )}
            </CardContent>
          </Card>

          {/* Tagesregie: was sich je Folge ändert (Historie, Vorschau, Katalog) */}
          <PodcastRegiePanel postId={selectedPostId || undefined} locale={selectedLocale} refreshKey={regieRefresh} />

          {/* Dialogregeln (EN) — Setting podcast_dialogue_rules_en, leer = Code-Default */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Info className="h-5 w-5" />
                Dialogregeln (englisches Skript)
              </CardTitle>
              <CardDescription>
                Nur dieser Block ist editierbar und wird zur Laufzeit in den eingebauten Prompt eingesetzt. Format, Sprechanweisungen, Intermezzo, Artikel-Marker und Länge bleiben im Code. Leer gespeichert heißt: Code-Default.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Textarea
                value={dialogueRules}
                onChange={(e) => setDialogueRules(e.target.value)}
                className="font-mono text-xs h-[400px]"
              />
              <div className="mt-4 flex items-center justify-between gap-4">
                <p className="text-xs text-muted-foreground">
                  {dialogueRules.trim() && dialogueRules.trim() !== dialogueRulesDefault.trim()
                    ? 'Eigene Fassung aktiv (weicht vom Code-Default ab).'
                    : 'Code-Default aktiv (lib/podcast/dialogue-style.ts).'}
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setDialogueRules(dialogueRulesDefault)} disabled={dialogueRules === dialogueRulesDefault}>
                    Zurücksetzen
                  </Button>
                  <Button size="sm" onClick={saveTTSSettings} disabled={ttsSaving}>
                    {ttsSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Regeln speichern
                  </Button>
                </div>
              </div>
              {ttsSuccess && (
                <span className="mt-2 text-sm text-green-600 flex items-center gap-1">
                  <CheckCircle className="h-4 w-4" />
                  Gespeichert
                </span>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================================================================ */}
        {/* RECORDING TAB                                                    */}
        {/* ================================================================ */}
        <TabsContent value="recording" className="space-y-6">
          <RecordingTab
            mixing={mixing}
            updateMixing={updateMixing}
            resetMixing={() => setMixing({ ...DEFAULT_MIXING })}
            audioFiles={audioFiles}
            fetchAudioFiles={fetchAudioFiles}
            saveMixingSettings={saveMixingSettings}
            mixingSaving={mixingSaving}
            mixingSuccess={mixingSuccess}
            ttsLoading={ttsLoading}
            ttsSettings={ttsSettings}
            ttsProvider={ttsProvider}
            setTtsProvider={setTtsProvider}
            openaiModel={openaiModel}
            setOpenaiModel={setOpenaiModel}
            openaiHostVoice={openaiHostVoice}
            setOpenaiHostVoice={setOpenaiHostVoice}
            openaiGuestVoice={openaiGuestVoice}
            setOpenaiGuestVoice={setOpenaiGuestVoice}
            geminiCast={geminiCast}
            setGeminiCast={setGeminiCast}
            podcastDuration={podcastDuration}
            setPodcastDuration={setPodcastDuration}
            estimatedWordCount={estimatedWordCount}
            saveTTSSettings={saveTTSSettings}
            ttsSaving={ttsSaving}
            ttsSuccess={ttsSuccess}
          />
        </TabsContent>

        {/* ================================================================ */}
        {/* VOICE LAB TAB (Stimmtest)                                        */}
        {/* ================================================================ */}
        <TabsContent value="voicelab" className="space-y-6">
          {ttsLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Lade Einstellungen...</div>
          ) : (
            <PodcastVoiceLab
              currentScript={podcastScript}
              settings={{
                provider: ttsProvider,
                openaiModel,
                openaiHost: openaiHostVoice,
                openaiGuest: openaiGuestVoice,
                geminiModel: geminiCast.model,
                geminiVoices: geminiCast.voices,
              }}
              onAdoptGemini={adoptGeminiCast}
            />
          )}
        </TabsContent>

        {/* ================================================================ */}
        {/* CHARACTER TAB                                                    */}
        {/* ================================================================ */}
        <TabsContent value="character" className="space-y-6">
          <CharacterTab
            personalityLoading={personalityLoading}
            personality={personality}
            personalityMap={personalityMap}
            personalityLocale={personalityLocale}
            setPersonalityLocale={setPersonalityLocale}
            setPersonalityMap={setPersonalityMap}
            fetchPersonality={fetchPersonality}
            updateRelationship={updateRelationship}
          />
        </TabsContent>

        {/* ================================================================ */}
        {/* TIME MACHINE TAB                                                 */}
        {/* ================================================================ */}
        <TabsContent value="timemachine" className="space-y-6">
          <PodcastTimeMachine />
        </TabsContent>

        {/* ================================================================ */}
        {/* PODIGEE TAB                                                      */}
        {/* ================================================================ */}
        <TabsContent value="podigee" className="space-y-6">
          <PodigeeTab
            latestEpisodeLoading={latestEpisodeLoading}
            effectiveAudioUrl={effectiveAudioUrl}
            podcastAudioUrl={podcastAudioUrl}
            podigeeEpisodes={podigeeEpisodes}
            selectedEpisodeId={selectedEpisodeId}
            onSelectEpisode={(id) => {
              setSelectedEpisodeId(id)
              setPodigeeTitle('')
              setPodigeeSubtitle('')
              setPodigeeDescription('')
              setPodigeeEpisodeUrl(null)
              setPodigeeError(null)
            }}
            podigeeTranslating={podigeeTranslating}
            effectivePostId={effectivePostId}
            coverModalOpen={coverModalOpen}
            setCoverModalOpen={setCoverModalOpen}
            podigeeTitle={podigeeTitle}
            setPodigeeTitle={setPodigeeTitle}
            podigeeSubtitle={podigeeSubtitle}
            setPodigeeSubtitle={setPodigeeSubtitle}
            podigeeDescription={podigeeDescription}
            setPodigeeDescription={setPodigeeDescription}
            podigeePublishDate={podigeePublishDate}
            setPodigeePublishDate={setPodigeePublishDate}
            publishToPodigee={publishToPodigee}
            podigeePublishing={podigeePublishing}
            podigeeEpisodeUrl={podigeeEpisodeUrl}
            podigeeError={podigeeError}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
