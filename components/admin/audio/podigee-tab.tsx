'use client'

import { Loader2, Radio } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import type { PodigeeEpisode } from './types'

interface PodigeeTabProps {
  latestEpisodeLoading: boolean
  effectiveAudioUrl: string | null
  podcastAudioUrl: string | null
  podigeeEpisodes: PodigeeEpisode[]
  selectedEpisodeId: string
  onSelectEpisode: (id: string) => void
  podigeeTranslating: boolean
  effectivePostId: string
  coverModalOpen: boolean
  setCoverModalOpen: (open: boolean) => void
  podigeeTitle: string
  setPodigeeTitle: (v: string) => void
  podigeeSubtitle: string
  setPodigeeSubtitle: (v: string) => void
  podigeeDescription: string
  setPodigeeDescription: (v: string) => void
  podigeePublishDate: string
  setPodigeePublishDate: (v: string) => void
  publishToPodigee: () => void
  podigeePublishing: boolean
  podigeeEpisodeUrl: string | null
  podigeeError: string | null
}

export function PodigeeTab({
  latestEpisodeLoading,
  effectiveAudioUrl,
  podcastAudioUrl,
  podigeeEpisodes,
  selectedEpisodeId,
  onSelectEpisode,
  podigeeTranslating,
  effectivePostId,
  coverModalOpen,
  setCoverModalOpen,
  podigeeTitle,
  setPodigeeTitle,
  podigeeSubtitle,
  setPodigeeSubtitle,
  podigeeDescription,
  setPodigeeDescription,
  podigeePublishDate,
  setPodigeePublishDate,
  publishToPodigee,
  podigeePublishing,
  podigeeEpisodeUrl,
  podigeeError,
}: PodigeeTabProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Radio className="h-5 w-5" />
          Auf Podigee veröffentlichen
        </CardTitle>
        <CardDescription>
          Episode mit Cover, MP3 und Metadaten auf Podigee publizieren.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {latestEpisodeLoading && !effectiveAudioUrl ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Lade letztes Recording…
          </p>
        ) : !effectiveAudioUrl ? (
          <p className="text-sm text-muted-foreground">
            Noch kein Recording vorhanden. Erstelle ein Recording im Tab &quot;Episode&quot;.
          </p>
        ) : (
          <div className="space-y-4 max-w-lg">
            {/* Episodenauswahl. Ohne sie gewann immer die zuletzt erzeugte
                Aufnahme — auch wenn deren Artikel längst archiviert war
                und kein Cover hatte (s. podigeeEpisodes). Beim Wechsel
                werden die übersetzten Metadaten geleert, damit der
                Auto-Translate-Effekt sie für die neue Episode neu holt;
                sonst bliebe der Titel der vorigen stehen. */}
            {podigeeEpisodes.length > 1 && !podcastAudioUrl && (
              <div>
                <label className="text-xs font-medium mb-1 block">Episode</label>
                <Select value={selectedEpisodeId} onValueChange={onSelectEpisode}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Episode wählen" />
                  </SelectTrigger>
                  <SelectContent>
                    {podigeeEpisodes.map((ep, i) => (
                      <SelectItem key={ep.id} value={ep.id}>
                        {new Intl.DateTimeFormat('de-DE', {
                          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
                          timeZone: 'Europe/Berlin',
                        }).format(new Date(ep.created_at))}
                        {' — '}
                        {(ep.title ?? 'Ohne Titel').slice(0, 60)}
                        {i === 0 ? ' (neueste)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {(podigeeTranslating || latestEpisodeLoading) ? (
              <p className="text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                {latestEpisodeLoading ? 'Lade letztes Recording…' : 'Übersetze Metadaten…'}
              </p>
            ) : (
              <>
                {/* Cover preview + Downloads */}
                <div className="flex items-start gap-4">
                  {effectivePostId && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCoverModalOpen(true)}
                        className="shrink-0 rounded overflow-hidden border border-border hover:opacity-80 transition-opacity"
                        title="Cover 1:1 anzeigen"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/podcast/cover-image?postId=${effectivePostId}`}
                          alt="Podcast Cover Preview"
                          width={80}
                          height={80}
                          className="block"
                        />
                      </button>
                      <Dialog open={coverModalOpen} onOpenChange={setCoverModalOpen}>
                        <DialogContent className="max-w-fit p-2 bg-background">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/podcast/cover-image?postId=${effectivePostId}`}
                            alt="Podcast Cover 1400×1400"
                            className="max-h-[90vh] max-w-[90vw] block"
                          />
                        </DialogContent>
                      </Dialog>
                    </>
                  )}
                  <div className="flex flex-col gap-2 text-sm">
                    <a
                      href={effectiveAudioUrl}
                      download="synthszr-podcast.mp3"
                      className="text-blue-500 hover:underline"
                    >
                      MP3 herunterladen ↓
                    </a>
                    {effectivePostId && (
                      <a
                        href={`/api/podcast/cover-image?postId=${effectivePostId}`}
                        download="synthszr-podcast-cover.png"
                        className="text-green-500 hover:underline"
                      >
                        Cover herunterladen ↓
                      </a>
                    )}
                  </div>
                </div>

                {/* Metadata */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Episoden-Titel (EN)</Label>
                    <Input
                      value={podigeeTitle}
                      onChange={(e) => setPodigeeTitle(e.target.value)}
                      placeholder="Episoden-Titel (EN)"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Subheadline (EN)</Label>
                    <Input
                      value={podigeeSubtitle}
                      onChange={(e) => setPodigeeSubtitle(e.target.value)}
                      placeholder="Subheadline (EN)"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Show Notes / Description (EN)</Label>
                    <Textarea
                      value={podigeeDescription}
                      onChange={(e) => setPodigeeDescription(e.target.value)}
                      placeholder="Episode description / show notes (EN)"
                      className="min-h-[120px]"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Veröffentlichungsdatum</Label>
                    <Input
                      type="date"
                      value={podigeePublishDate}
                      onChange={(e) => setPodigeePublishDate(e.target.value)}
                      className="text-sm"
                    />
                  </div>
                </div>

                <Button
                  onClick={publishToPodigee}
                  disabled={podigeePublishing || !podigeeTitle}
                  className="w-full"
                >
                  {podigeePublishing ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Veröffentliche auf Podigee…
                    </>
                  ) : (
                    <>
                      <Radio className="mr-2 h-4 w-4" />
                      Auf Podigee veröffentlichen
                    </>
                  )}
                </Button>

                {podigeeEpisodeUrl && (
                  <a
                    href="https://app.podigee.com/podcasts/87972"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-sm text-green-500 hover:underline text-center"
                  >
                    ✓ Episode live auf Podigee ↗
                  </a>
                )}
                {podigeeError && (
                  <p className="text-sm text-red-500">{podigeeError}</p>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
