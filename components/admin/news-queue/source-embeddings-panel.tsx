'use client'

import { AlertTriangle, CheckCircle2, Database, Loader2, PieChart, RefreshCw, XCircle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { CollapsibleContent } from '@/components/ui/collapsible'
import type { BackfillResult, EmbeddingStatus, SourceDistribution } from './types'

interface SourceEmbeddingsPanelProps {
  distribution: SourceDistribution[]
  embeddingLoading: boolean
  embeddingStatus: EmbeddingStatus | null
  backfillRunning: boolean
  backfillResult: BackfillResult | null
  onRunBackfill: () => void
}

export function SourceEmbeddingsPanel({
  distribution,
  embeddingLoading,
  embeddingStatus,
  backfillRunning,
  backfillResult,
  onRunBackfill,
}: SourceEmbeddingsPanelProps) {
  return (
    <CollapsibleContent className="mb-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Source Distribution */}
        <Card>
          <CardHeader className="p-3 pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <PieChart className="h-4 w-4" />
              Quellen-Verteilung
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            {distribution.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">
                Keine Daten
              </p>
            ) : (
              <div className="space-y-3">
                {distribution.map((source) => (
                  <div key={source.source_identifier}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="truncate max-w-[200px]">
                        {source.source_display_name || source.source_identifier}
                      </span>
                      <span className={`font-mono ${source.percentage_of_total > 30 ? 'text-red-500 font-bold' : ''}`}>
                        {source.percentage_of_total}%
                      </span>
                    </div>
                    <Progress
                      value={source.percentage_of_total}
                      className={`h-2 ${source.percentage_of_total > 30 ? '[&>div]:bg-red-500' : ''}`}
                    />
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground mt-0.5">
                      <span>{source.pending_count} pending</span>
                      <span className="text-blue-500">{source.selected_count} selected</span>
                      <span className="text-green-500">{source.used_count} used</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {distribution.some(d => d.percentage_of_total > 30) && (
              <div className="mt-4 p-2 bg-red-500/10 rounded text-xs text-red-600 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Eine oder mehrere Quellen überschreiten das 30%-Limit</span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Synthese-Embeddings */}
        <Card>
          <CardHeader className="p-3 pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Database className="h-4 w-4" />
              Synthese-Embeddings
            </CardTitle>
            <p className="text-[10px] text-muted-foreground">
              Für Synthese-Pipeline benötigt
            </p>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            {embeddingLoading ? (
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="text-xs text-muted-foreground">Lade Status...</span>
              </div>
            ) : embeddingStatus ? (
              <div className="space-y-3">
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Embeddings vorhanden</span>
                    <span className="font-medium">{embeddingStatus.withEmbeddings} / {embeddingStatus.total}</span>
                  </div>
                  <Progress value={embeddingStatus.percentComplete} className="h-2" />
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>{embeddingStatus.percentComplete}% vollständig</span>
                    <span>{embeddingStatus.missingEmbeddings} fehlend</span>
                  </div>
                </div>

                {embeddingStatus.missingEmbeddings > 0 && (
                  <div className="flex items-center justify-between pt-2 border-t">
                    <p className="text-xs text-muted-foreground">
                      {embeddingStatus.missingEmbeddings} fehlend
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-7"
                      onClick={onRunBackfill}
                      disabled={backfillRunning}
                    >
                      {backfillRunning ? (
                        <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3 mr-1" />
                      )}
                      Backfill
                    </Button>
                  </div>
                )}

                {backfillResult && (
                  <div className={`flex items-center gap-2 text-xs ${backfillResult.success ? 'text-green-600' : 'text-red-600'}`}>
                    {backfillResult.success ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                    {backfillResult.message}
                  </div>
                )}

                {embeddingStatus.missingEmbeddings === 0 && (
                  <div className="flex items-center gap-2 text-xs text-green-600">
                    <CheckCircle2 className="h-3 w-3" />
                    Alle Items haben Embeddings
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Status nicht verfügbar</p>
            )}
          </CardContent>
        </Card>
      </div>
    </CollapsibleContent>
  )
}
