'use client'

import { useState, useEffect, useCallback } from 'react'
import { useConfirm } from '@/components/admin/admin-feedback'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Loader2, Plus, Trash2, Copy } from 'lucide-react'
import { TipPromoBox } from '@/components/tip-promo-box'
import type { TipPromo, TipPromoConfig } from '@/lib/tip-promos/types'

const DEFAULT_GRADIENT = { from: '#B4E37A', to: '#F6E23E', direction: 'to bottom' as const, text: '#1a1a0a' }

export default function TipPromosAdminPage() {
  const confirmDialog = useConfirm()
  const [promos, setPromos] = useState<TipPromo[]>([])
  const [config, setConfig] = useState<TipPromoConfig>({ mode: 'rotate', constantId: null })
  const [podcastPreview, setPodcastPreview] = useState<{ episodeTitle: string; episodeSubtitle: string | null; appleUrl: string | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [savingConfig, setSavingConfig] = useState(false)
  const [activeTab, setActiveTab] = useState<string>('')

  const load = useCallback(async () => {
    setLoading(true)
    const [pRes, cRes] = await Promise.all([
      fetch('/api/admin/tip-promos').then(r => r.json()),
      fetch('/api/admin/tip-promos/config').then(r => r.json()),
    ])
    setPromos(pRes.promos ?? [])
    setPodcastPreview(pRes.podcastPreview ?? null)
    setConfig(cRes.config ?? { mode: 'rotate', constantId: null })
    setLoading(false)
    if (pRes.promos?.[0]) setActiveTab(pRes.promos[0].id)
  }, [])

  useEffect(() => { load() }, [load])

  const createPromo = async () => {
    const res = await fetch('/api/admin/tip-promos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Neuer Tipp',
        headline: 'TIPP DES TAGES',
        body: 'Hier steht der Tipp-Text. Unterstützt <b>Fett</b>, <i>Kursiv</i>, <a href="#">Links</a>.',
        link_url: '',
        cta_label: '',
        gradient_from: DEFAULT_GRADIENT.from,
        gradient_to: DEFAULT_GRADIENT.to,
        gradient_direction: DEFAULT_GRADIENT.direction,
        text_color: DEFAULT_GRADIENT.text,
        active: false,
        sort_order: promos.length,
        type: 'static',
      }),
    })
    const json = await res.json()
    if (json.promo) {
      setPromos(prev => [...prev, json.promo])
      setActiveTab(json.promo.id)
    }
  }

  const updatePromo = async (id: string, patch: Partial<TipPromo>) => {
    setPromos(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p))
    await fetch(`/api/admin/tip-promos/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
  }

  const deletePromo = async (id: string) => {
    if (!(await confirmDialog({ title: 'Tipp wirklich löschen?', confirmLabel: 'Löschen', destructive: true }))) return
    await fetch(`/api/admin/tip-promos/${id}`, { method: 'DELETE' })
    setPromos(prev => prev.filter(p => p.id !== id))
  }

  const duplicatePromo = async (source: TipPromo) => {
    const res = await fetch('/api/admin/tip-promos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `${source.name} (Kopie)`,
        headline: source.headline,
        body: source.body,
        link_url: source.link_url,
        cta_label: source.cta_label,
        gradient_from: source.gradient_from,
        gradient_to: source.gradient_to,
        gradient_direction: source.gradient_direction,
        text_color: source.text_color,
        active: false,
        sort_order: promos.length,
        type: source.type,
      }),
    })
    const json = await res.json()
    if (json.promo) {
      setPromos(prev => [...prev, json.promo])
      setActiveTab(json.promo.id)
    }
  }

  const saveConfig = async (next: TipPromoConfig) => {
    setSavingConfig(true)
    setConfig(next)
    await fetch('/api/admin/tip-promos/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    })
    setSavingConfig(false)
  }

  if (loading) {
    return <div className="flex items-center justify-center p-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6 lg:p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Tip Promos</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          &quot;Tipp des Tages&quot;-Boxen verwalten — erscheinen im ersten Artikel eines Posts, direkt vor dem Synthszr Take (Web + Newsletter).
        </p>
      </div>

      {/* Display Mode */}
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <h2 className="font-mono text-sm font-semibold uppercase">Anzeige-Modus</h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={config.mode === 'rotate'}
              onChange={() => saveConfig({ mode: 'rotate', constantId: null })}
            />
            Rotation (täglich wechselnd)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={config.mode === 'constant'}
              onChange={() => saveConfig({ mode: 'constant', constantId: promos.find(p => p.active)?.id ?? null })}
            />
            Fest
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              checked={config.mode === 'off'}
              onChange={() => saveConfig({ mode: 'off', constantId: null })}
            />
            Keine Promo anzeigen
          </label>
          {config.mode === 'constant' && (
            <select
              value={config.constantId ?? ''}
              onChange={e => saveConfig({ mode: 'constant', constantId: e.target.value || null })}
              className="h-8 rounded-md border border-input bg-background px-2.5 py-1 text-xs text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              disabled={savingConfig}
            >
              <option value="">— wählen —</option>
              {promos.filter(p => p.active).map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between">
        <h2 className="font-mono text-sm font-semibold uppercase">Tipps ({promos.length})</h2>
        <Button size="sm" onClick={createPromo}>
          <Plus className="h-4 w-4 mr-1" /> Neuer Tipp
        </Button>
      </div>

      {promos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Noch keine Tipps angelegt.
        </div>
      ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="flex-wrap h-auto">
            {promos.map(p => (
              <TabsTrigger key={p.id} value={p.id} className="text-xs">
                {p.active && <span className="mr-1 inline-block w-1.5 h-1.5 rounded-full bg-green-500" />}
                {p.name}
              </TabsTrigger>
            ))}
          </TabsList>
          {promos.map(p => (
            <TabsContent key={p.id} value={p.id} className="space-y-4 mt-4">
              <TipEditor promo={p} podcastPreview={podcastPreview} onUpdate={patch => updatePromo(p.id, patch)} onDelete={() => deletePromo(p.id)} onDuplicate={() => duplicatePromo(p)} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  )
}

function TipEditor({ promo, podcastPreview, onUpdate, onDelete, onDuplicate }: {
  promo: TipPromo
  podcastPreview: { episodeTitle: string; episodeSubtitle: string | null; appleUrl: string | null } | null
  onUpdate: (patch: Partial<TipPromo>) => void
  onDelete: () => void
  onDuplicate: () => void
}) {
  // For a podcast promo the copy + badges are enriched at render time; mirror that
  // here so the preview matches the live box instead of the unused static body.
  const previewPromo: TipPromo =
    promo.type === 'podcast' && podcastPreview ? { ...promo, podcast: podcastPreview } : promo
  return (
    <div className="grid gap-6 md:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Label className="text-xs">Aktiv</Label>
            <Switch checked={promo.active} onCheckedChange={v => onUpdate({ active: v })} />
            <Label className="text-xs ml-3" title="Nur im Newsletter ausspielen, nicht im Web-View">Newsletter only</Label>
            <Switch checked={promo.newsletter_only} onCheckedChange={v => onUpdate({ newsletter_only: v })} />
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onDuplicate} title="Als Vorlage kopieren">
              <Copy className="h-4 w-4 mr-1" /> Kopieren
            </Button>
            <Button size="sm" variant="ghost" className="text-red-500 hover:text-red-700" onClick={onDelete}>
              <Trash2 className="h-4 w-4 mr-1" /> Löschen
            </Button>
          </div>
        </div>

        <div className="grid gap-3">
          <div>
            <Label className="text-xs">Name (intern)</Label>
            <Input value={promo.name} onChange={e => onUpdate({ name: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Typ</Label>
            <select
              value={promo.type}
              onChange={e => onUpdate({ type: e.target.value as TipPromo['type'] })}
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="static">Statisch</option>
              <option value="podcast">Podcast</option>
            </select>
          </div>
          <div>
            <Label className="text-xs">Headline</Label>
            <Input value={promo.headline} onChange={e => onUpdate({ headline: e.target.value })} />
          </div>
          {promo.type === 'podcast' ? (
            <p className="rounded border border-dashed border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              Copy-Text + Apple/Spotify-Badges werden automatisch aus der aktuellen Podcast-Episode erzeugt.
            </p>
          ) : (
            <>
              <div>
                <Label className="text-xs">Copytext (HTML erlaubt: &lt;b&gt; &lt;i&gt; &lt;a&gt;)</Label>
                <Textarea
                  value={promo.body}
                  onChange={e => onUpdate({ body: e.target.value })}
                  rows={5}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">URL (optional)</Label>
                  <Input
                    value={promo.link_url}
                    onChange={e => onUpdate({ link_url: e.target.value })}
                    placeholder="https://…"
                  />
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Sprachwechsel: <code className="font-mono">/newsletter/preferences</code> oder <code className="font-mono">/?openLangSwitch=1</code> öffnet im Web das Sprach-Popup und im Newsletter die persönliche Sprach-Einstellung.
                  </p>
                </div>
                <div>
                  <Label className="text-xs">Linktext (optional)</Label>
                  <Input
                    value={promo.cta_label}
                    onChange={e => onUpdate({ cta_label: e.target.value })}
                    placeholder="z.B. Mehr erfahren"
                    disabled={!promo.link_url}
                  />
                </div>
              </div>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label className="text-xs">Gradient Start</Label>
            <div className="flex gap-2 items-center">
              <input type="color" value={promo.gradient_from} onChange={e => onUpdate({ gradient_from: e.target.value })} className="h-9 w-12 rounded cursor-pointer" />
              <Input value={promo.gradient_from} onChange={e => onUpdate({ gradient_from: e.target.value })} className="text-xs font-mono" />
            </div>
          </div>
          <div>
            <Label className="text-xs">Gradient Ende</Label>
            <div className="flex gap-2 items-center">
              <input type="color" value={promo.gradient_to} onChange={e => onUpdate({ gradient_to: e.target.value })} className="h-9 w-12 rounded cursor-pointer" />
              <Input value={promo.gradient_to} onChange={e => onUpdate({ gradient_to: e.target.value })} className="text-xs font-mono" />
            </div>
          </div>
          <div>
            <Label className="text-xs">Richtung</Label>
            <select
              value={promo.gradient_direction}
              onChange={e => onUpdate({ gradient_direction: e.target.value })}
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="to bottom">nach unten</option>
              <option value="to top">nach oben</option>
              <option value="to right">nach rechts</option>
              <option value="to left">nach links</option>
              <option value="135deg">diagonal ↘</option>
              <option value="45deg">diagonal ↗</option>
            </select>
          </div>
          <div>
            <Label className="text-xs">Textfarbe</Label>
            <div className="flex gap-2 items-center">
              <input type="color" value={promo.text_color} onChange={e => onUpdate({ text_color: e.target.value })} className="h-9 w-12 rounded cursor-pointer" />
              <Input value={promo.text_color} onChange={e => onUpdate({ text_color: e.target.value })} className="text-xs font-mono" />
            </div>
          </div>
        </div>
      </div>

      {/* Live Preview */}
      <div className="sticky top-4 self-start">
        <Label className="text-xs uppercase tracking-wider text-muted-foreground">Vorschau</Label>
        <div className="mt-2 rounded-lg border border-border bg-card p-4">
          <TipPromoBox promo={previewPromo} />
        </div>
        {promo.type === 'podcast' && !podcastPreview && (
          <p className="mt-1 text-[10px] text-amber-600">
            Noch keine veröffentlichte Episode mit Show Notes — der Promo wird erst nach der nächsten Folge ausgespielt.
          </p>
        )}
        <p className="mt-2 text-[10px] text-muted-foreground">
          So erscheint die Box im Artikel (vor dem Synthszr Take).
        </p>
      </div>
    </div>
  )
}
