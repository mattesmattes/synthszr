'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Download, Loader2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

export function ExportSubscribers() {
  const [exporting, setExporting] = useState(false)
  const [stats, setStats] = useState<{ active: number; total: number } | null>(null)
  const [loadingStats, setLoadingStats] = useState(true)

  useEffect(() => {
    Promise.all([
      fetch('/api/admin/subscribers?status=active&limit=1').then(r => r.json()),
      fetch('/api/admin/subscribers?status=all&limit=1').then(r => r.json()),
    ])
      .then(([activeData, allData]) => {
        setStats({
          active: activeData.total ?? 0,
          total: allData.total ?? 0,
        })
      })
      .catch(() => {})
      .finally(() => setLoadingStats(false))
  }, [])

  async function handleExport() {
    setExporting(true)
    try {
      const res = await fetch('/api/admin/export/subscribers')
      if (!res.ok) throw new Error('Export fehlgeschlagen')
      const data = await res.json()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `subscribers-active-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Export fehlgeschlagen')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Newsletter-Abonnenten</CardTitle>
        <CardDescription>
          Aktive Abonnenten mit E-Mail-Adresse und Registrierungsdatum als JSON exportieren.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between">
          <div className="text-sm text-muted-foreground">
            {loadingStats ? (
              <Loader2 className="h-4 w-4 animate-spin inline" />
            ) : stats ? (
              <span>{stats.active} aktive Abonnenten (von {stats.total} gesamt)</span>
            ) : (
              <span>Statistiken nicht verfügbar</span>
            )}
          </div>
          <Button onClick={handleExport} disabled={exporting}>
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              <Download className="h-4 w-4 mr-2" />
            )}
            JSON exportieren
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
