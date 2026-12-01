'use client'

import type { RefObject } from 'react'
import { Calendar, Database, Link as LinkIcon, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { truncateTitle, type BalancedSelection, type SynthesisCandidateItem } from './types'

export function BalancedSelectionDialog({
  open,
  onOpenChange,
  balancedSelection,
  onSuccess,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  balancedSelection: BalancedSelection[]
  onSuccess: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">Balancierte Auswahl (Top 10)</DialogTitle>
          <DialogDescription className="text-xs">
            Automatisch ausgewählt unter Beachtung des 30%-Limits
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 max-h-[50vh] overflow-y-auto">
          {balancedSelection.map((item, idx) => (
            <div key={item.id} className="flex items-center gap-2 p-2 bg-muted/50 rounded text-sm">
              <span className="font-mono text-muted-foreground w-5">{idx + 1}.</span>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">{truncateTitle(item.title)}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {item.source_display_name || item.source_identifier}
                </div>
              </div>
              <Badge variant="outline" className="text-[10px] font-mono shrink-0">
                {item.total_score.toFixed(1)}
              </Badge>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button
            size="sm"
            onClick={async () => {
              const itemIds = balancedSelection.map(i => i.id)
              const res = await fetch('/api/admin/news-queue', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'select', itemIds }),
              })
              if (res.ok) {
                onOpenChange(false)
                onSuccess()
              } else {
                const data = await res.json()
                toast.error(data.error || 'Fehler bei Auswahl')
              }
            }}
          >
            Alle auswählen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ManualAddDialog({
  open,
  onOpenChange,
  manualAddedCount,
  manualError,
  manualUrlRef,
  manualUrl,
  setManualUrl,
  manualTitle,
  setManualTitle,
  manualText,
  setManualText,
  actionLoading,
  onResetSession,
  onManualAdd,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  manualAddedCount: number
  manualError: string | null
  manualUrlRef: RefObject<HTMLInputElement | null>
  manualUrl: string
  setManualUrl: (v: string) => void
  manualTitle: string
  setManualTitle: (v: string) => void
  manualText: string
  setManualText: (v: string) => void
  actionLoading: string | null
  onResetSession: () => void
  onManualAdd: () => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen)
        if (!nextOpen) onResetSession()
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2">
            <LinkIcon className="h-4 w-4" />
            Artikel hinzufügen
          </DialogTitle>
          <DialogDescription className="text-xs">
            Artikel direkt per URL und Text zur Queue hinzufügen. Das Fenster
            bleibt nach dem Speichern offen — der nächste Artikel kann sofort
            eingefügt werden.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {manualAddedCount > 0 && !manualError && (
            <p className="rounded border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              {manualAddedCount === 1
                ? '1 Artikel hinzugefügt.'
                : `${manualAddedCount} Artikel hinzugefügt.`}{' '}
              Bereit für den nächsten.
            </p>
          )}
          {manualError && (
            <p className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {manualError}
            </p>
          )}
          <div>
            <label className="text-xs font-medium mb-1 block">URL</label>
            <input
              ref={manualUrlRef}
              type="url"
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded border px-3 py-2 text-sm bg-background"
            />
          </div>
          <div>
            <label className="text-xs font-medium mb-1 block">Titel</label>
            <input
              type="text"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Artikeltitel"
              className="w-full rounded border px-3 py-2 text-sm bg-background"
            />
          </div>
          <div>
            <label className="text-xs font-medium mb-1 block">Text</label>
            <textarea
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Artikelinhalt einfügen..."
              rows={6}
              className="w-full rounded border px-3 py-2 text-sm bg-background resize-y"
            />
          </div>
        </div>
        <DialogFooter className="pt-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onOpenChange(false)
              onResetSession()
            }}
          >
            {manualAddedCount > 0 ? 'Fertig' : 'Abbrechen'}
          </Button>
          <Button
            size="sm"
            onClick={onManualAdd}
            disabled={!manualUrl || !manualTitle || !manualText || actionLoading === 'manual-add'}
          >
            {actionLoading === 'manual-add' ? (
              <Loader2 className="h-3 w-3 mr-2 animate-spin" />
            ) : (
              <Plus className="h-3 w-3 mr-2" />
            )}
            Hinzufügen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ImportCandidatesDialog({
  open,
  onOpenChange,
  importDate,
  setImportDate,
  onFetchCandidates,
  loadingCandidates,
  candidateItems,
  selectedCandidates,
  onSelectAllCandidates,
  onToggleCandidateSelect,
  actionLoading,
  onImportToQueue,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  importDate: string
  setImportDate: (d: string) => void
  onFetchCandidates: (d: string) => void
  loadingCandidates: boolean
  candidateItems: SynthesisCandidateItem[]
  selectedCandidates: Set<string>
  onSelectAllCandidates: () => void
  onToggleCandidateSelect: (id: string) => void
  actionLoading: string | null
  onImportToQueue: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2">
            <Database className="h-4 w-4" />
            Manuell nachimportieren
          </DialogTitle>
          <DialogDescription className="text-xs">
            Items werden automatisch durch die Synthese-Pipeline zur Queue hinzugefügt.
            Hier kannst du ältere Synthesen nachträglich importieren.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 py-2">
          <Calendar className="h-4 w-4 text-muted-foreground" />
          <input
            type="date"
            value={importDate}
            onChange={(e) => {
              setImportDate(e.target.value)
              onFetchCandidates(e.target.value)
            }}
            className="rounded border px-2 py-1 text-xs"
          />
          <span className="text-xs text-muted-foreground">
            {candidateItems.length} Kandidaten gefunden
          </span>
        </div>

        <div className="flex-1 overflow-y-auto border rounded">
          {loadingCandidates ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : candidateItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Database className="h-8 w-8 mb-2 opacity-50" />
              <p className="text-xs">Keine Synthese-Kandidaten für dieses Datum</p>
              <p className="text-[10px] mt-1">Wurde die Synthese-Pipeline für diesen Tag ausgeführt?</p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 px-3 py-2 border-b bg-muted/30 sticky top-0">
                <input
                  type="checkbox"
                  checked={selectedCandidates.size === candidateItems.length && candidateItems.length > 0}
                  onChange={onSelectAllCandidates}
                  className="rounded"
                />
                <span className="text-xs text-muted-foreground">
                  Alle auswählen ({selectedCandidates.size}/{candidateItems.length})
                </span>
              </div>
              <div className="divide-y">
                {candidateItems.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 px-3 py-2 hover:bg-muted/50 transition-colors text-xs ${
                      selectedCandidates.has(item.id) ? 'bg-primary/5' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedCandidates.has(item.id)}
                      onChange={() => onToggleCandidateSelect(item.id)}
                      className="rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{truncateTitle(item.title)}</div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="truncate max-w-[180px]">
                          {item.source_email || item.source_url || 'Unbekannte Quelle'}
                        </span>
                        <Badge variant="outline" className="text-[10px] px-1 py-0 h-[18px]">
                          {item.synthesis_type}
                        </Badge>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Badge variant="secondary" className="text-[10px] px-1 py-0 h-[18px] font-mono" title="Originalität">
                        O:{item.originality_score}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px] px-1 py-0 h-[18px] font-mono" title="Relevanz">
                        R:{item.relevance_score}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <DialogFooter className="pt-2">
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button
            size="sm"
            onClick={onImportToQueue}
            disabled={selectedCandidates.size === 0 || actionLoading === 'import'}
          >
            {actionLoading === 'import' ? (
              <Loader2 className="h-3 w-3 mr-2 animate-spin" />
            ) : (
              <Plus className="h-3 w-3 mr-2" />
            )}
            {selectedCandidates.size} Items importieren
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AddFilterTagDialog({
  open,
  onOpenChange,
  newTagLabel,
  setNewTagLabel,
  tagSaving,
  onAddTag,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  newTagLabel: string
  setNewTagLabel: (v: string) => void
  tagSaving: boolean
  onAddTag: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { onOpenChange(nextOpen); if (!nextOpen) setNewTagLabel('') }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Filter-Tag hinzufügen</DialogTitle>
          <DialogDescription>
            Suchbegriff eingeben — filtert Artikel, deren Titel oder Excerpt diesen Begriff enthält.
          </DialogDescription>
        </DialogHeader>
        <input
          type="text"
          value={newTagLabel}
          onChange={(e) => setNewTagLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && newTagLabel.trim()) onAddTag() }}
          placeholder="z.B. KI, OpenAI, Anthropic ..."
          className="w-full px-3 py-2 text-sm border rounded-md bg-background"
          autoFocus
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button onClick={onAddTag} disabled={tagSaving || !newTagLabel.trim()}>
            {tagSaving ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Plus className="h-3 w-3 mr-1" />}
            Hinzufügen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DeselectConfirmDialog({
  open,
  onOpenChange,
  selectedCount,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedCount: number
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Alle selektierten Items zurücksetzen?</DialogTitle>
          <DialogDescription>
            {selectedCount} Items werden von &quot;selected&quot; zurück auf &quot;pending&quot; gesetzt. Diese Aktion kann nicht rückgängig gemacht werden.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Abbrechen
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Ja, alle deselectieren
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
