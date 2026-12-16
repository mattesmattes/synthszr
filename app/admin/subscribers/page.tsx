'use client'

import { escapeCsvCell } from '@/lib/utils/csv'

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '@/components/admin/admin-feedback'
import { useSearchParams } from 'next/navigation'
import { Users, Mail, CheckCircle, XCircle, Clock, Trash2, Loader2, Download, Search, UserCheck, UserMinus, Pencil, Check, X, TrendingUp, TrendingDown, Languages } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  useMultiSelect,
  MultiSelectBar,
  MultiSelectCheckbox,
  MULTI_SELECT_ROW_CLASS,
} from '@/components/admin/multi-select'
import { runBatched } from '@/lib/admin/run-batched'

interface Subscriber {
  id: string
  email: string
  name: string | null
  status: 'pending' | 'active' | 'unsubscribed' | 'bounced'
  confirmed_at: string | null
  created_at: string
  unsubscribed_at: string | null
}

interface GrowthPeriod {
  new: number
  churned: number
  net: number
  percent: number
}

interface SubscribersResponse {
  subscribers: Subscriber[]
  total: number
  page: number
  limit: number
  counts: {
    all: number
    pending: number
    active: number
    unsubscribed: number
    bounced: number
  }
  growth?: {
    day: GrowthPeriod
    week: GrowthPeriod
    month: GrowthPeriod
  }
}

type StatusFilter = 'all' | 'pending' | 'active' | 'unsubscribed' | 'bounced' | 'lang-changes'

interface LanguageChange {
  id: string
  subscriber_id: string
  email: string | null
  old_language: string
  new_language: string
  changed_at: string
}

export default function SubscribersPage() {
  const confirmDialog = useConfirm()
  const [data, setData] = useState<SubscribersResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [activatingId, setActivatingId] = useState<string | null>(null)
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editEmail, setEditEmail] = useState('')
  const [savingEmail, setSavingEmail] = useState(false)
  const searchParams = useSearchParams()
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('search') ?? '')
  const [langChanges, setLangChanges] = useState<LanguageChange[]>([])
  const [langChangesLoading, setLangChangesLoading] = useState(false)
  const [bulkBusy, setBulkBusy] = useState<string | null>(null)

  const subscribers = useMemo(() => data?.subscribers ?? [], [data?.subscribers])
  const visibleIds = useMemo(
    () => (statusFilter === 'lang-changes' ? [] : subscribers.map((s) => s.id)),
    [statusFilter, subscribers],
  )
  const selection = useMultiSelect(visibleIds, {
    resetKey: `${statusFilter}|${searchQuery}`,
    disableEscape: editingId !== null,
  })
  const selectedSubscribers = useMemo(() => {
    const byId = new Map(subscribers.map((s) => [s.id, s]))
    return selection.visibleSelectedIds
      .map((id) => byId.get(id))
      .filter((s): s is Subscriber => Boolean(s))
  }, [subscribers, selection.visibleSelectedIds])
  const pendingSelectedIds = useMemo(
    () => selectedSubscribers.filter((s) => s.status === 'pending').map((s) => s.id),
    [selectedSubscribers],
  )
  const activeSelectedIds = useMemo(
    () => selectedSubscribers.filter((s) => s.status === 'active').map((s) => s.id),
    [selectedSubscribers],
  )

  // Sync state when URL search param changes (e.g. from another tab's chart click)
  useEffect(() => {
    const urlSearch = searchParams.get('search') ?? ''
    setSearchQuery(prev => prev === urlSearch ? prev : urlSearch)
  }, [searchParams])

  useEffect(() => {
    if (statusFilter === 'lang-changes') {
      void fetchLangChanges()
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void fetchSubscribers(controller.signal)
    }, searchQuery ? 300 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [statusFilter, searchQuery])

  async function fetchLangChanges() {
    setLangChangesLoading(true)
    try {
      const res = await fetch('/api/admin/subscribers/language-changes')
      if (res.ok) {
        const json = await res.json()
        setLangChanges(json.changes || [])
      }
    } catch (error) {
      console.error('Fetch language changes error:', error)
    } finally {
      setLangChangesLoading(false)
    }
  }

  async function fetchSubscribers(signal?: AbortSignal) {
    setLoading(true)
    try {
      const params = new URLSearchParams({ status: statusFilter })
      if (searchQuery) params.set('search', searchQuery)
      const res = await fetch(`/api/admin/subscribers?${params}`, { signal })
      if (res.ok) {
        const json = await res.json()
        setData(json)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.error('Fetch error:', error)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  async function deleteSubscriber(id: string) {
    if (!(await confirmDialog({ title: 'Subscriber wirklich löschen?', confirmLabel: 'Löschen', destructive: true }))) return

    setDeletingId(id)
    try {
      const res = await fetch(`/api/admin/subscribers?id=${id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        fetchSubscribers()
      }
    } catch (error) {
      console.error('Delete error:', error)
    } finally {
      setDeletingId(null)
    }
  }

  async function activateSubscriber(id: string) {
    setActivatingId(id)
    try {
      const res = await fetch('/api/admin/subscribers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: 'active' }),
      })
      if (res.ok) {
        fetchSubscribers()
      } else {
        const error = await res.json()
        toast.error(error.error || 'Aktivierung fehlgeschlagen')
      }
    } catch (error) {
      console.error('Activate error:', error)
    } finally {
      setActivatingId(null)
    }
  }

  async function deactivateSubscriber(id: string) {
    setDeactivatingId(id)
    try {
      const res = await fetch('/api/admin/subscribers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: 'pending' }),
      })
      if (res.ok) {
        fetchSubscribers()
      } else {
        const error = await res.json()
        toast.error(error.error || 'Deaktivierung fehlgeschlagen')
      }
    } catch (error) {
      console.error('Deactivate error:', error)
    } finally {
      setDeactivatingId(null)
    }
  }

  async function saveEmail(id: string) {
    const trimmed = editEmail.trim().toLowerCase()
    if (!trimmed) return
    setSavingEmail(true)
    try {
      const res = await fetch('/api/admin/subscribers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, email: trimmed }),
      })
      if (res.ok) {
        setEditingId(null)
        fetchSubscribers()
      } else {
        const error = await res.json()
        toast.error(error.error || 'E-Mail-Update fehlgeschlagen')
      }
    } catch (error) {
      console.error('Save email error:', error)
    } finally {
      setSavingEmail(false)
    }
  }

  function exportCSV(list: Subscriber[] | undefined = data?.subscribers) {
    if (!list || list.length === 0) return

    const headers = ['Email', 'Name', 'Status', 'Angemeldet', 'Bestätigt']
    const rows = list.map(s => [
      s.email,
      s.name || '',
      s.status,
      new Date(s.created_at).toLocaleString('de-DE'),
      s.confirmed_at ? new Date(s.confirmed_at).toLocaleString('de-DE') : '',
    ])

    const csv = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map(r => r.map(escapeCsvCell).join(',')),
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `subscribers-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function bulkActivateSubscribers(ids: string[]) {
    if (ids.length === 0) return
    setBulkBusy('activate')
    try {
      const result = await runBatched(ids, async (id) => {
        const res = await fetch('/api/admin/subscribers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, status: 'active' }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => null)
          throw new Error(err?.error || `HTTP ${res.status}`)
        }
      })
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} von ${ids.length} Aktivierungen fehlgeschlagen: ${result.failed[0].error}`)
      }
      if (result.succeeded > 0) {
        selection.clear()
        await fetchSubscribers()
      }
    } finally {
      setBulkBusy(null)
    }
  }

  async function bulkDeactivateSubscribers(ids: string[]) {
    if (ids.length === 0) return
    setBulkBusy('deactivate')
    try {
      const result = await runBatched(ids, async (id) => {
        const res = await fetch('/api/admin/subscribers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, status: 'pending' }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => null)
          throw new Error(err?.error || `HTTP ${res.status}`)
        }
      })
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} von ${ids.length} Deaktivierungen fehlgeschlagen: ${result.failed[0].error}`)
      }
      if (result.succeeded > 0) {
        selection.clear()
        await fetchSubscribers()
      }
    } finally {
      setBulkBusy(null)
    }
  }

  async function bulkDeleteSubscribers(ids: string[]) {
    if (ids.length === 0) return
    if (!(await confirmDialog({ title: `${ids.length} Subscriber wirklich löschen?`, confirmLabel: 'Löschen', destructive: true }))) return
    setBulkBusy('delete')
    try {
      const result = await runBatched(ids, async (id) => {
        const res = await fetch(`/api/admin/subscribers?id=${encodeURIComponent(id)}`, {
          method: 'DELETE',
        })
        if (!res.ok) {
          const err = await res.json().catch(() => null)
          throw new Error(err?.error || `HTTP ${res.status}`)
        }
      })
      if (result.failed.length > 0) {
        toast.error(`${result.failed.length} von ${ids.length} Löschungen fehlgeschlagen: ${result.failed[0].error}`)
      }
      if (result.succeeded > 0) {
        selection.clear()
        await fetchSubscribers()
      }
    } finally {
      setBulkBusy(null)
    }
  }

  const statusIcon = (status: Subscriber['status']) => {
    switch (status) {
      case 'active':
        return <CheckCircle className="h-3 w-3 text-green-500" />
      case 'pending':
        return <Clock className="h-3 w-3 text-yellow-500" />
      case 'unsubscribed':
        return <XCircle className="h-3 w-3 text-gray-500" />
      case 'bounced':
        return <XCircle className="h-3 w-3 text-red-500" />
    }
  }

  const statusLabel = (status: Subscriber['status']) => {
    switch (status) {
      case 'active': return 'Aktiv'
      case 'pending': return 'Ausstehend'
      case 'unsubscribed': return 'Abgemeldet'
      case 'bounced': return 'Bounced'
    }
  }

  const filterButtons: { key: StatusFilter; label: string }[] = [
    { key: 'all', label: 'Alle' },
    { key: 'active', label: 'Aktiv' },
    { key: 'pending', label: 'Ausstehend' },
    { key: 'unsubscribed', label: 'Abgemeldet' },
    { key: 'lang-changes', label: 'Sprachwechsel' },
  ]

  return (
    <div className="p-4 md:p-6 lg:p-8 mx-auto max-w-6xl overflow-x-hidden">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Users className="h-6 w-6" />
            Newsletter-Subscriber
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {data?.counts.active || 0} aktive Subscriber
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => exportCSV()} className="gap-1.5 text-xs h-7">
          <Download className="h-3 w-3" />
          Export CSV
        </Button>
      </div>

      {/* Growth Stats */}
      {data?.growth && (
        <div className="grid grid-cols-3 gap-2 mb-3">
          {([
            { key: 'day' as const, label: 'Heute' },
            { key: 'week' as const, label: 'Woche' },
            { key: 'month' as const, label: 'Monat' },
          ]).map(({ key, label }) => {
            const g = data.growth![key]
            const isPositive = g.net >= 0
            return (
              <Card key={key}>
                <CardContent className="p-3">
                  <div className="text-[10px] text-muted-foreground font-medium mb-1">{label}</div>
                  <div className={`text-xl font-bold ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                    {isPositive ? '+' : ''}{g.net}
                  </div>
                  <div className={`flex items-center gap-0.5 text-xs ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
                    {isPositive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                    {Math.abs(g.percent)}%
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1">
                    {g.new} neu · {g.churned} weg
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Stats */}
      {data?.counts && (
        <div className="grid grid-cols-4 gap-2 mb-4">
          <Card>
            <CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-green-600">{data.counts.active}</div>
              <div className="text-[10px] text-muted-foreground">Aktiv</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-yellow-600">{data.counts.pending}</div>
              <div className="text-[10px] text-muted-foreground">Ausstehend</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3 text-center">
              <div className="text-2xl font-bold text-gray-600">{data.counts.unsubscribed}</div>
              <div className="text-[10px] text-muted-foreground">Abgemeldet</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-3 text-center">
              <div className="text-2xl font-bold">{data.counts.all}</div>
              <div className="text-[10px] text-muted-foreground">Gesamt</div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Search */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          type="text"
          placeholder="E-Mail suchen..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9 h-8 text-sm"
        />
      </div>

      {/* Filter */}
      <div className="flex gap-1 mb-4">
        {filterButtons.map(({ key, label }) => (
          <Button
            key={key}
            size="sm"
            variant={statusFilter === key ? 'default' : 'outline'}
            onClick={() => setStatusFilter(key)}
            className="text-xs h-7"
          >
            {label}
            {data?.counts && key !== 'all' && key !== 'lang-changes' && (
              <span className="ml-1 opacity-70">({data.counts[key as keyof typeof data.counts]})</span>
            )}
          </Button>
        ))}
      </div>

      {/* Language Changes Tab */}
      {statusFilter === 'lang-changes' ? (
        langChangesLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : langChanges.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-muted-foreground text-sm">
              Noch keine Sprachwechsel protokolliert
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <div className="divide-y max-h-[60vh] overflow-y-auto">
                {langChanges.map((change) => (
                  <div
                    key={change.id}
                    className="flex items-center gap-3 px-3 py-2 hover:bg-muted/50 transition-colors"
                  >
                    <Languages className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm truncate">
                        {change.email || <span className="text-muted-foreground italic">unbekannt</span>}
                      </p>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 uppercase">{change.old_language}</Badge>
                        <span>→</span>
                        <Badge className="text-[10px] px-1.5 py-0 uppercase bg-primary text-primary-foreground">{change.new_language}</Badge>
                      </div>
                    </div>
                    <time className="text-[11px] text-muted-foreground shrink-0">
                      {new Date(change.changed_at).toLocaleDateString('de-DE', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}{' '}
                      {new Date(change.changed_at).toLocaleTimeString('de-DE', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )
      ) : null}

      {/* List */}
      {statusFilter !== 'lang-changes' && (loading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : !data?.subscribers || data.subscribers.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground text-sm">
            Keine Subscriber gefunden
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          <MultiSelectBar
            selection={selection}
            totalVisible={data.subscribers.length}
            busy={bulkBusy !== null}
          >
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkActivateSubscribers(pendingSelectedIds)}
              disabled={bulkBusy !== null || pendingSelectedIds.length === 0}
            >
              {bulkBusy === 'activate' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <UserCheck className="h-3 w-3 text-green-600" />
              )}
              Aktivieren ({pendingSelectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkDeactivateSubscribers(activeSelectedIds)}
              disabled={bulkBusy !== null || activeSelectedIds.length === 0}
            >
              {bulkBusy === 'deactivate' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <UserMinus className="h-3 w-3 text-amber-600" />
              )}
              Deaktivieren ({activeSelectedIds.length})
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() => exportCSV(selectedSubscribers)}
              disabled={bulkBusy !== null || selectedSubscribers.length === 0}
            >
              <Download className="h-3 w-3" />
              CSV ({selectedSubscribers.length})
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs gap-1"
              onClick={() => void bulkDeleteSubscribers(selection.visibleSelectedIds)}
              disabled={bulkBusy !== null || selection.visibleSelectedIds.length === 0}
            >
              {bulkBusy === 'delete' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="h-3 w-3" />
              )}
              Löschen ({selection.visibleSelectedIds.length})
            </Button>
          </MultiSelectBar>
          <Card>
            <CardContent className="p-0">
              <div className="divide-y max-h-[60vh] overflow-y-auto">
                {data.subscribers.map((subscriber) => {
                  const isSelected = selection.isSelected(subscriber.id)
                  return (
                  <div
                    key={subscriber.id}
                    {...selection.rowSelectionProps(subscriber.id)}
                    className={`group flex items-center gap-3 px-3 py-2 transition-colors ${
                      isSelected ? MULTI_SELECT_ROW_CLASS : 'hover:bg-muted/50'
                    }`}
                  >
                    <MultiSelectCheckbox
                      checked={isSelected}
                      onToggle={(shiftKey) => selection.toggle(subscriber.id, shiftKey)}
                      ariaLabel={`Subscriber auswählen: ${subscriber.email}`}
                    />
                    <div className="shrink-0">
                      {statusIcon(subscriber.status)}
                    </div>
                  <div className="min-w-0 flex-1">
                    {editingId === subscriber.id ? (
                      <div className="flex items-center gap-1">
                        <Input
                          type="email"
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveEmail(subscriber.id)
                            if (e.key === 'Escape') setEditingId(null)
                          }}
                          className="h-6 text-sm px-2"
                          autoFocus
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => saveEmail(subscriber.id)}
                          disabled={savingEmail}
                          className="h-6 w-6 text-green-600 shrink-0"
                        >
                          {savingEmail ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setEditingId(null)}
                          className="h-6 w-6 shrink-0"
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Mail className="h-3 w-3 text-muted-foreground" />
                        <span className="text-sm font-medium truncate">{subscriber.email}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => { setEditingId(subscriber.id); setEditEmail(subscriber.email) }}
                          className="h-5 w-5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                        >
                          <Pencil className="h-2.5 w-2.5" />
                        </Button>
                      </div>
                    )}
                    <div className="text-[10px] text-muted-foreground">
                      Angemeldet: {new Date(subscriber.created_at).toLocaleString('de-DE')}
                      {subscriber.confirmed_at && (
                        <> · Bestätigt: {new Date(subscriber.confirmed_at).toLocaleString('de-DE')}</>
                      )}
                      {subscriber.status === 'unsubscribed' && subscriber.unsubscribed_at && (
                        <> · Abgemeldet: {new Date(subscriber.unsubscribed_at).toLocaleString('de-DE')}</>
                      )}
                    </div>
                  </div>
                  <Badge
                    variant={subscriber.status === 'active' ? 'default' : 'secondary'}
                    className="text-[10px] shrink-0"
                  >
                    {statusLabel(subscriber.status)}
                  </Badge>
                  {subscriber.status === 'pending' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => activateSubscriber(subscriber.id)}
                      disabled={activatingId === subscriber.id}
                      className="h-6 w-6 text-green-600 hover:text-green-700 shrink-0"
                      title="Manuell aktivieren"
                    >
                      {activatingId === subscriber.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <UserCheck className="h-3 w-3" />
                      )}
                    </Button>
                  )}
                  {subscriber.status === 'active' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deactivateSubscriber(subscriber.id)}
                      disabled={deactivatingId === subscriber.id}
                      className="h-6 w-6 text-amber-600 hover:text-amber-700 shrink-0"
                      title="Deaktivieren (auf Ausstehend setzen)"
                      aria-label="Abo deaktivieren"
                    >
                      {deactivatingId === subscriber.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <UserMinus className="h-3 w-3" />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteSubscriber(subscriber.id)}
                    disabled={deletingId === subscriber.id}
                    className="h-6 w-6 text-destructive hover:text-destructive shrink-0"
                  >
                    {deletingId === subscriber.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                  </Button>
                </div>
                  )
                })}
            </div>
          </CardContent>
        </Card>
        </div>
      ))}
    </div>
  )
}
