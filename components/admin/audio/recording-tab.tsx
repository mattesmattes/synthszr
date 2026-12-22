'use client'

import { AlertTriangle, CheckCircle, Loader2, Mic, RotateCcw, Save, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { AudioFileManager, type AudioFile } from '@/components/admin/audio-file-manager'
import { GeminiVoiceSettings, type GeminiCast } from '@/components/admin/gemini-voice-settings'
import { EnvelopeEditor } from '@/components/admin/envelope-editor'
import type { AudioEnvelope } from '@/lib/audio/envelope'
import { legacyIntroToEnvelopes, legacyOutroToEnvelopes, legacyIntermezzoToEnvelopes } from '@/lib/audio/envelope'
import type { PodcastTTSProvider } from '@/lib/tts/gemini-voices'
import {
  OPENAI_MODEL_LABELS,
  OPENAI_TTS_MODELS,
  fallbackRealtimeVoice,
  isOpenAIRealtimeModel,
  openaiVoicesForModel,
} from '@/lib/tts/podcast-voices'
import type { MixingSettings, TTSModel, TTSSettings, TTSVoice } from './types'

interface RecordingTabProps {
  mixing: MixingSettings
  updateMixing: (key: keyof MixingSettings, value: number | boolean | string | AudioEnvelope) => void
  resetMixing: () => void
  audioFiles: AudioFile[]
  fetchAudioFiles: () => void
  saveMixingSettings: () => void
  mixingSaving: boolean
  mixingSuccess: boolean
  ttsLoading: boolean
  ttsSettings: TTSSettings | null
  ttsProvider: PodcastTTSProvider
  setTtsProvider: (v: PodcastTTSProvider) => void
  openaiModel: TTSModel
  setOpenaiModel: (v: TTSModel) => void
  openaiHostVoice: TTSVoice
  setOpenaiHostVoice: (v: TTSVoice) => void
  openaiGuestVoice: TTSVoice
  setOpenaiGuestVoice: (v: TTSVoice) => void
  geminiCast: GeminiCast
  setGeminiCast: (v: GeminiCast) => void
  podcastDuration: number
  setPodcastDuration: (v: number) => void
  estimatedWordCount: number
  saveTTSSettings: () => void
  ttsSaving: boolean
  ttsSuccess: boolean
}

export function RecordingTab({
  mixing,
  updateMixing,
  resetMixing,
  audioFiles,
  fetchAudioFiles,
  saveMixingSettings,
  mixingSaving,
  mixingSuccess,
  ttsLoading,
  ttsSettings,
  ttsProvider,
  setTtsProvider,
  openaiModel,
  setOpenaiModel,
  openaiHostVoice,
  setOpenaiHostVoice,
  openaiGuestVoice,
  setOpenaiGuestVoice,
  geminiCast,
  setGeminiCast,
  podcastDuration,
  setPodcastDuration,
  estimatedWordCount,
  saveTTSSettings,
  ttsSaving,
  ttsSuccess,
}: RecordingTabProps) {
  return (
    <>
      {/* Audio Mixer */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal className="h-5 w-5" />
                Audio Mixer
              </CardTitle>
              <CardDescription>
                Intro, Dialog und Outro — Lautstärke, Timing und Stereo-Positionierung
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={resetMixing}>
                <RotateCcw className="h-3 w-3 mr-1" />
                Reset
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-8">
          {/* Intro Channel */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-1 h-8 rounded-full bg-emerald-500" />
                <div>
                  <h3 className="font-semibold text-sm">INTRO</h3>
                  <p className="text-xs text-muted-foreground">Jingle vor dem Dialog</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="intro-enabled" className="text-xs text-muted-foreground">Aktiv</Label>
                <Switch id="intro-enabled" checked={mixing.intro_enabled} onCheckedChange={(v) => updateMixing('intro_enabled', v)} />
              </div>
            </div>

            {mixing.intro_enabled && (
              <>
                <AudioFileManager
                  type="intro"
                  files={audioFiles.filter(f => f.type === 'intro')}
                  onRefresh={fetchAudioFiles}
                />

                <div className="px-2 space-y-0">
                  <EnvelopeEditor
                    envelope={mixing.intro_music_envelope ?? legacyIntroToEnvelopes(mixing).music}
                    onChange={(env) => updateMixing('intro_music_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.intro_full_sec + mixing.intro_bed_sec + mixing.intro_fadeout_sec}
                    color="#10b981"
                    label="Intro"
                    height={40}
                  />
                  <EnvelopeEditor
                    envelope={mixing.intro_dialog_envelope ?? legacyIntroToEnvelopes(mixing).dialog}
                    onChange={(env) => updateMixing('intro_dialog_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.intro_full_sec + mixing.intro_bed_sec + mixing.intro_fadeout_sec}
                    color="#3b82f6"
                    label="Dialog"
                    height={40}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <MixerSlider label="Intro voll" value={mixing.intro_full_sec} min={0} max={10} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intro_full_sec', v)} />
                  <MixerSlider label="Bed-Dauer" value={mixing.intro_bed_sec} min={0} max={20} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intro_bed_sec', v)} />
                  <MixerSlider label="Bed-Volume" value={mixing.intro_bed_volume} min={0} max={50} step={1} unit="%"
                    onChange={(v) => updateMixing('intro_bed_volume', v)} />
                  <MixerSlider label="Fadeout" value={mixing.intro_fadeout_sec} min={0} max={10} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intro_fadeout_sec', v)} />
                  <MixerSlider label="Dialog Fade-In" value={mixing.intro_dialog_fadein_sec} min={0} max={5} step={0.1} unit="s"
                    onChange={(v) => updateMixing('intro_dialog_fadein_sec', v)} />
                </div>
              </>
            )}
          </div>

          <div className="border-t" />

          {/* Dialog Channel */}
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-1 h-8 rounded-full bg-blue-500" />
              <div>
                <h3 className="font-semibold text-sm">DIALOG</h3>
                <p className="text-xs text-muted-foreground">Stereo-Positionierung und Sprecherwechsel-Overlaps</p>
              </div>
            </div>

            <div className="p-4 bg-muted/30 rounded-lg border space-y-3">
              <Label className="text-xs font-medium">Stereo-Positionierung</Label>
              <StereoSlider label="HOST" value={mixing.stereo_host} color="#f59e0b"
                onChange={(v) => updateMixing('stereo_host', v)} />
              <StereoSlider label="GUEST" value={mixing.stereo_guest} color="#06b6d4"
                onChange={(v) => updateMixing('stereo_guest', v)} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <MixerSlider label="Kurze Reaktion" value={mixing.overlap_reaction_ms} min={0} max={500} step={10} unit="ms"
                description="Abstand nach Sprachende · 80–180 ms"
                onChange={(v) => updateMixing('overlap_reaction_ms', v)} />
              <MixerSlider label="Unterbrechung" value={mixing.overlap_interrupt_ms} min={0} max={500} step={10} unit="ms"
                description="Einwurf · maximal 250 ms gleichzeitig"
                onChange={(v) => updateMixing('overlap_interrupt_ms', v)} />
              <MixerSlider label="Nach Frage" value={mixing.overlap_question_ms} min={0} max={500} step={10} unit="ms"
                description="Antwort nach 80–180 ms"
                onChange={(v) => updateMixing('overlap_question_ms', v)} />
              <MixerSlider label="Sprecherwechsel" value={mixing.overlap_speaker_ms} min={0} max={500} step={10} unit="ms"
                description="Abstand nach Sprachende · 180–320 ms"
                onChange={(v) => updateMixing('overlap_speaker_ms', v)} />
              <MixerSlider label="Überlappung" value={mixing.overlap_overlapping_ms ?? 500} min={100} max={1000} step={25} unit="ms"
                description="Einwurf · maximal 250 ms gleichzeitig"
                onChange={(v) => updateMixing('overlap_overlapping_ms', v)} />
            </div>
          </div>

          <div className="border-t" />

          {/* Intermezzo Channel */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-1 h-8 rounded-full bg-amber-500" />
                <div>
                  <h3 className="font-semibold text-sm">INTERMEZZO</h3>
                  <p className="text-xs text-muted-foreground">Hintergrundmusik parallel zum Dialog zwischen zwei Artikeln</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="intermezzo-enabled" className="text-xs text-muted-foreground">Aktiv</Label>
                <Switch id="intermezzo-enabled" checked={mixing.intermezzo_enabled} onCheckedChange={(v) => updateMixing('intermezzo_enabled', v)} />
              </div>
            </div>

            {mixing.intermezzo_enabled && (
              <>
                <AudioFileManager
                  type="intermezzo"
                  files={audioFiles.filter(f => f.type === 'intermezzo')}
                  onRefresh={fetchAudioFiles}
                />

                <div className="p-4 bg-muted/30 rounded-lg border space-y-2">
                  <Label className="text-xs font-medium">Position im Podcast</Label>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">Ab Artikel</span>
                    <Select
                      value={String(mixing.intermezzo_after_article)}
                      onValueChange={(v) => updateMixing('intermezzo_after_article', Number(v))}
                    >
                      <SelectTrigger className="h-8 w-24 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[2, 3, 4, 5, 6].map(n => (
                          <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="text-xs text-muted-foreground">— Bg-Musik blendet beim Übergang in diesen Artikel ein und läuft unter den Voice-Takes weiter.</span>
                  </div>
                </div>

                <div className="px-2 space-y-0">
                  <EnvelopeEditor
                    envelope={mixing.intermezzo_music_envelope ?? legacyIntermezzoToEnvelopes(mixing).music}
                    onChange={(env) => updateMixing('intermezzo_music_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.intermezzo_fadein_sec + mixing.intermezzo_bed_sec + mixing.intermezzo_fadeout_sec}
                    color="#f59e0b"
                    label="Intermezzo"
                    height={40}
                  />
                  <EnvelopeEditor
                    envelope={mixing.intermezzo_dialog_envelope ?? legacyIntermezzoToEnvelopes(mixing).dialog}
                    onChange={(env) => updateMixing('intermezzo_dialog_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.intermezzo_fadein_sec + mixing.intermezzo_bed_sec + mixing.intermezzo_fadeout_sec}
                    color="#3b82f6"
                    label="Dialog"
                    height={40}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <MixerSlider label="Fade-In" value={mixing.intermezzo_fadein_sec} min={0} max={10} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intermezzo_fadein_sec', v)} />
                  <MixerSlider label="Bed-Dauer" value={mixing.intermezzo_bed_sec} min={0} max={30} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intermezzo_bed_sec', v)} />
                  <MixerSlider label="Bed-Volume" value={mixing.intermezzo_bed_volume} min={0} max={50} step={1} unit="%"
                    onChange={(v) => updateMixing('intermezzo_bed_volume', v)} />
                  <MixerSlider label="Fade-Out" value={mixing.intermezzo_fadeout_sec} min={0} max={10} step={0.5} unit="s"
                    onChange={(v) => updateMixing('intermezzo_fadeout_sec', v)} />
                </div>
              </>
            )}
          </div>

          <div className="border-t" />

          {/* Outro Channel */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-1 h-8 rounded-full bg-purple-500" />
                <div>
                  <h3 className="font-semibold text-sm">OUTRO</h3>
                  <p className="text-xs text-muted-foreground">Jingle nach dem Dialog</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="outro-enabled" className="text-xs text-muted-foreground">Aktiv</Label>
                <Switch id="outro-enabled" checked={mixing.outro_enabled} onCheckedChange={(v) => updateMixing('outro_enabled', v)} />
              </div>
            </div>

            {mixing.outro_enabled && (
              <>
                <AudioFileManager
                  type="outro"
                  files={audioFiles.filter(f => f.type === 'outro')}
                  onRefresh={fetchAudioFiles}
                />

                <div className="px-2 space-y-0">
                  <EnvelopeEditor
                    envelope={mixing.outro_music_envelope ?? legacyOutroToEnvelopes(mixing).music}
                    onChange={(env) => updateMixing('outro_music_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.outro_crossfade_sec}
                    color="#a855f7"
                    label="Outro"
                    height={40}
                  />
                  <EnvelopeEditor
                    envelope={mixing.outro_dialog_envelope ?? legacyOutroToEnvelopes(mixing).dialog}
                    onChange={(env) => updateMixing('outro_dialog_envelope' as keyof MixingSettings, env as unknown as number)}
                    timeRange={mixing.outro_crossfade_sec}
                    color="#3b82f6"
                    label="Dialog"
                    height={40}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <MixerSlider label="Crossfade gesamt" value={mixing.outro_crossfade_sec} min={3} max={20} step={0.5} unit="s"
                    onChange={(v) => updateMixing('outro_crossfade_sec', v)} />
                  <MixerSlider label="Anstieg" value={mixing.outro_rise_sec} min={0} max={10} step={0.5} unit="s"
                    description="Outro-Musik blendet ein"
                    onChange={(v) => updateMixing('outro_rise_sec', v)} />
                  <MixerSlider label="Bed-Volume" value={mixing.outro_bed_volume} min={0} max={50} step={1} unit="%"
                    onChange={(v) => updateMixing('outro_bed_volume', v)} />
                  <MixerSlider label="Finale ab" value={mixing.outro_final_start_sec} min={1} max={15} step={0.5} unit="s"
                    description="Crossfade auf 100%"
                    onChange={(v) => updateMixing('outro_final_start_sec', v)} />
                </div>
              </>
            )}
          </div>

          {/* Save Button */}
          <div className="flex items-center gap-4 pt-2 border-t">
            <Button onClick={saveMixingSettings} disabled={mixingSaving}>
              {mixingSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Mixer speichern
            </Button>
            {mixingSuccess && (
              <span className="text-sm text-green-600 flex items-center gap-1">
                <CheckCircle className="h-4 w-4" />
                Gespeichert
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* TTS Voice Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mic className="h-5 w-5" />
            Podcast-Einstellungen
          </CardTitle>
          <CardDescription>
            Sprachsynthese der Podcast-Jobs (OpenAI oder Gemini) und Stimmen für Emma und Synthesizer
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {ttsLoading ? (
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm text-muted-foreground">Lade Einstellungen...</span>
            </div>
          ) : ttsSettings ? (
            <>
              {/* Anbieter der Podcast-Jobs */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b">
                <div>
                  <Label className="text-base font-semibold">Anbieter der Podcast-Jobs</Label>
                  <p className="text-sm text-muted-foreground">
                    Gilt für „Podcast generieren“ im Episode-Tab. OpenAI schaltet tts-1, tts-1-hd und gpt-4o-mini-tts am 6. Januar 2027 ab.
                  </p>
                </div>
                <Select value={ttsProvider} onValueChange={(v) => setTtsProvider(v as PodcastTTSProvider)}>
                  <SelectTrigger className="w-40" aria-label="Anbieter der Podcast-Jobs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">OpenAI</SelectItem>
                    <SelectItem value="gemini">Gemini</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Model Selection */}
              <div className="space-y-3 p-4 bg-primary/5 rounded-lg border-2 border-primary/20">
                <div className="flex items-center justify-between">
                  <div>
                    <Label className="text-base font-semibold flex items-center gap-2">
                      OpenAI Model
                      <Badge variant={ttsProvider === 'openai' ? 'default' : 'outline'}>{ttsProvider === 'openai' ? 'aktiv' : 'nicht aktiv'}</Badge>
                    </Label>
                    <p className="text-sm text-muted-foreground">
                      {isOpenAIRealtimeModel(openaiModel)
                        ? '~$0.48/Podcast (WebSocket, 24 kHz WAV)'
                        : '~$0.20/Podcast'}
                    </p>
                  </div>
                  <Select
                    value={openaiModel}
                    onValueChange={(v) => {
                      const nextModel = v as TTSModel
                      setOpenaiModel(nextModel)
                      if (isOpenAIRealtimeModel(nextModel)) {
                        const nextHost = fallbackRealtimeVoice(openaiHostVoice, 'host') as TTSVoice
                        const nextGuest = fallbackRealtimeVoice(openaiGuestVoice, 'guest') as TTSVoice
                        if (nextHost !== openaiHostVoice) setOpenaiHostVoice(nextHost)
                        if (nextGuest !== openaiGuestVoice) setOpenaiGuestVoice(nextGuest)
                      }
                    }}
                  >
                    <SelectTrigger className="w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {OPENAI_TTS_MODELS.map((m) => (
                        <SelectItem key={m} value={m}>{OPENAI_MODEL_LABELS[m]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {openaiModel !== 'gpt-4o-mini-tts' && !isOpenAIRealtimeModel(openaiModel) && (
                  <Alert className="bg-yellow-500/10 border-yellow-500/30">
                    <AlertTriangle className="h-4 w-4 text-yellow-600" />
                    <AlertDescription className="text-sm">
                      Alle Voice-Directions werden automatisch entfernt (tts-1/tts-1-hd unterstützen keine Anweisungen).
                    </AlertDescription>
                  </Alert>
                )}
                {(openaiModel === 'gpt-4o-mini-tts' || isOpenAIRealtimeModel(openaiModel)) && (
                  <Alert className="bg-green-500/10 border-green-500/30">
                    <Sparkles className="h-4 w-4 text-green-600" />
                    <AlertDescription className="text-sm">
                      <strong>Sprechanweisungen aktiv!</strong> Voice-Directions wie <code className="bg-muted px-1 rounded">[cheerful and warm, faster pacing]</code> werden direkt an {openaiModel} weitergegeben.
                      {isOpenAIRealtimeModel(openaiModel) && ' Läuft per WebSocket (24 kHz PCM16 → WAV) mit strikter Verbatim-Instruktion; unterstützt 10 Realtime-Stimmen (ohne nova/fable/onyx).'}
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              {/* Voice Selection */}
              <div className="space-y-4 pb-4 border-b">
                <Label className="text-base">Stimmen</Label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="text-sm">Host (News)</Label>
                    <Select value={openaiHostVoice} onValueChange={(v) => setOpenaiHostVoice(v as TTSVoice)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {openaiVoicesForModel(openaiModel).map((voice) => (
                          <SelectItem key={voice.id} value={voice.id}>{voice.name} - {voice.description}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm">Guest (Synthszr)</Label>
                    <Select value={openaiGuestVoice} onValueChange={(v) => setOpenaiGuestVoice(v as TTSVoice)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {openaiVoicesForModel(openaiModel).map((voice) => (
                          <SelectItem key={voice.id} value={voice.id}>{voice.name} - {voice.description}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Gemini-Besetzung */}
              <div className="space-y-4 pb-4 border-b">
                <GeminiVoiceSettings value={geminiCast} onChange={setGeminiCast} active={ttsProvider === 'gemini'} />
              </div>

              {/* Duration Slider */}
              <div className="space-y-4 pb-4 border-b">
                <div>
                  <Label className="text-base">Podcast-Länge</Label>
                  <p className="text-sm text-muted-foreground">Ziel-Dauer des generierten Podcasts</p>
                </div>
                <div className="space-y-3">
                  <Slider
                    value={[podcastDuration]}
                    onValueChange={(value) => setPodcastDuration(value[0])}
                    min={5}
                    max={35}
                    step={1}
                    className="w-full max-w-md"
                  />
                  <div className="flex items-center justify-between max-w-md">
                    <span className="text-sm text-muted-foreground">5 Min</span>
                    <Badge variant="secondary" className="text-sm">{podcastDuration} Minuten</Badge>
                    <span className="text-sm text-muted-foreground">35 Min</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Geschätzte Wortanzahl: ~{estimatedWordCount.toLocaleString()} Wörter
                  </p>
                </div>
              </div>

              {/* Save Button */}
              <div className="flex items-center gap-4">
                <Button onClick={saveTTSSettings} disabled={ttsSaving}>
                  {ttsSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Einstellungen speichern
                </Button>
                {ttsSuccess && (
                  <span className="text-sm text-green-600 flex items-center gap-1">
                    <CheckCircle className="h-4 w-4" />
                    Gespeichert
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Einstellungen konnten nicht geladen werden.</p>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function MixerSlider({ label, value, min, max, step, unit, description, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  description?: string
  onChange: (v: number) => void
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-medium">{label}</span>
          {description && <p className="text-[10px] text-muted-foreground">{description}</p>}
        </div>
        <span className="text-xs font-mono tabular-nums text-muted-foreground">{value}{unit}</span>
      </div>
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={(v) => onChange(v[0])} className="w-full" />
    </div>
  )
}

function StereoSlider({ label, value, color, onChange }: {
  label: string
  value: number
  color: string
  onChange: (v: number) => void
}) {
  const leftPct = 100 - value
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">L {leftPct}%</span>
        <span className="font-medium" style={{ color }}>{label}</span>
        <span className="text-muted-foreground">R {value}%</span>
      </div>
      <div className="relative">
        <Slider value={[value]} min={0} max={100} step={1} onValueChange={(v) => onChange(v[0])} className="w-full" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-px h-3 bg-muted-foreground/30 pointer-events-none" />
      </div>
    </div>
  )
}
