'use client'

/**
 * Bons de sortie (BS) : sortie de stock sans facture (don, casse, usage interne, perte, échantillon).
 * Liste filtrable par période, création avec motif obligatoire, annulation (réintégration en stock).
 */
import { useEffect, useMemo, useState } from 'react'
import { useLocale } from 'next-intl'
import { Ban, Loader2, PackageMinus, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react'
import { PurchaseNav } from '@/components/purchases/PurchasesUI'
import { TrackingBadge } from '@/components/commercial/plus/DocTracking'
import { useCommercialPlus } from '@/components/commercial/plus/useCommercialPlus'
import { SchemaDriftBanner } from '@/components/commercial/plus/SchemaDriftBanner'
import { jsonBody, plusFetch } from '@/components/commercial/plus/api'
import { STOCK_EXIT_REASONS, exitTotalCost, type StockExitReason } from '@/lib/commercial/stock-exit'

type Product = { id: string; code: string; name: string; averageCost?: string | number; purchasePrice?: string | number }
type Warehouse = { id: string; code: string; name: string; isDefault?: boolean; isActive?: boolean }
type Exit = {
  id: string; number: string; status: string; date: string; reason: StockExitReason; reasonDetail: string | null
  beneficiary: string | null; notes: string | null; totalCost: string | number; cancelledAt: string | null
  warehouse: { id: string; code: string; name: string } | null
  items: Array<{ id: string; productId: string; description: string | null; quantity: string | number; unitCost: string | number; product: { code: string; name: string } | null }>
}
type Line = { productId: string; quantity: string; description: string }

const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const today = () => new Date().toISOString().slice(0, 10)
const emptyLine = (): Line => ({ productId: '', quantity: '1', description: '' })
const input = 'w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-950 px-3 py-2 text-sm text-stone-900 dark:text-white'
const label = 'text-[10px] font-black uppercase tracking-widest text-stone-500 dark:text-zinc-500'

export default function StockExitsPage() {
  const tp = useCommercialPlus()
  const locale = useLocale()
  const [exits, setExits] = useState<Exit[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [drift, setDrift] = useState<{ migration: string | null } | null>(null)
  const [range, setRange] = useState({ from: '', to: '' })
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ warehouseId: '', reason: 'DONATION' as StockExitReason, reasonDetail: '', beneficiary: '', date: today(), notes: '' })
  const [lines, setLines] = useState<Line[]>([emptyLine()])

  const loc = locale === 'ar' ? 'ar-TN' : locale === 'en' ? 'en-GB' : 'fr-TN'
  const fmt = (v: unknown) => num(v).toLocaleString(loc, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  const fdate = (v: string | null) => (v ? new Date(v).toLocaleDateString(loc, { timeZone: 'UTC' }) : '—')

  const load = async () => {
    setLoading(true); setError('')
    const qs = new URLSearchParams()
    if (range.from) qs.set('from', range.from)
    if (range.to) qs.set('to', range.to)
    const r = await plusFetch<Exit[]>(`/api/commercial/stock-exits${qs.toString() ? `?${qs}` : ''}`, undefined, tp('common.error_generic'))
    if (r.ok) { setExits(Array.isArray(r.data) ? r.data : []); setDrift(null) }
    else if (r.drift) setDrift({ migration: r.migration })
    else setError(r.error)
    setLoading(false)
  }

  useEffect(() => {
    load()
    fetch('/api/stock/products').then(r => (r.ok ? r.json() : [])).then(d => Array.isArray(d) && setProducts(d)).catch(() => {})
    fetch('/api/stock/warehouses').then(r => (r.ok ? r.json() : [])).then(d => {
      if (!Array.isArray(d)) return
      const active = d.filter((w: Warehouse) => w.isActive !== false)
      setWarehouses(active)
      setForm(f => ({ ...f, warehouseId: f.warehouseId || (active.find((w: Warehouse) => w.isDefault) ?? active[0])?.id || '' }))
    }).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const estimate = exitTotalCost(lines.filter(l => l.productId).map(l => {
    const p = productById.get(l.productId)
    return { quantity: num(l.quantity), unitCost: num(p?.averageCost ?? p?.purchasePrice) }
  }))
  const totalShown = exits.filter(e => e.status !== 'CANCELLED').reduce((s, e) => s + num(e.totalCost), 0)

  const upd = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))

  const openNew = () => {
    setForm(f => ({ ...f, reason: 'DONATION', reasonDetail: '', beneficiary: '', date: today(), notes: '' }))
    setLines([emptyLine()]); setError(''); setCreating(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const items = lines.filter(l => l.productId).map(l => ({ productId: l.productId, quantity: num(l.quantity), description: l.description.trim() || null }))
    if (!items.length) { setError(tp('common.add_line_required')); return }
    if (items.some(i => i.quantity <= 0)) { setError(tp('stockExits.quantity_positive')); return }
    if (form.reason === 'OTHER' && !form.reasonDetail.trim()) { setError(tp('stockExits.reason_detail_required')); return }
    setBusy(true); setError('')
    const r = await plusFetch<Exit>('/api/commercial/stock-exits', jsonBody('POST', {
      ...form,
      warehouseId: form.warehouseId || null,
      reasonDetail: form.reasonDetail.trim() || null,
      beneficiary: form.beneficiary.trim() || null,
      notes: form.notes.trim() || null,
      items,
    }), tp('common.error_generic'))
    setBusy(false)
    if (!r.ok) { if (r.drift) setDrift({ migration: r.migration }); else setError(r.error); return }
    setCreating(false)
    await load()
  }

  const cancel = async (x: Exit) => {
    if (!confirm(tp('stockExits.cancel_confirm', { number: x.number }))) return
    const r = await plusFetch<Exit>(`/api/commercial/stock-exits/${encodeURIComponent(x.id)}`, jsonBody('PATCH', { action: 'CANCEL' }), tp('common.error_generic'))
    if (!r.ok) setError(r.error)
    await load()
  }

  return (
    <div className="p-6 space-y-5 max-w-7xl mx-auto text-start">
      <PurchaseNav />
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-stone-900 dark:text-white tracking-tight flex items-center gap-3">
            <PackageMinus className="w-7 h-7 text-rose-600" /> {tp('stockExits.title')}
          </h1>
          <p className="text-stone-500 dark:text-zinc-400 font-medium mt-1">{tp('stockExits.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={load} aria-label={tp('common.refresh')} className="p-2.5 border border-stone-200 dark:border-zinc-800 rounded-xl hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-500 shadow-sm">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" onClick={openNew} disabled={!!drift} className="flex items-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold text-sm shadow-lg disabled:opacity-50">
            <Plus className="w-4 h-4" /> {tp('stockExits.new')}
          </button>
        </div>
      </div>

      {drift && <SchemaDriftBanner migration={drift.migration} />}
      {error && !creating && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm font-bold text-red-700 dark:text-red-300">
          {error}
          <button type="button" onClick={() => setError('')} aria-label={tp('common.close')}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className={label}>{tp('common.from')}</span>
          <input type="date" className={input} value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
        </label>
        <label className="space-y-1">
          <span className={label}>{tp('common.to')}</span>
          <input type="date" className={input} value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
        </label>
        <button type="button" onClick={load} className="px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-zinc-800">
          {tp('common.filter')}
        </button>
        <p className="ms-auto text-sm font-bold text-stone-600 dark:text-zinc-400">
          {tp('stockExits.total_cost')} : <span className="font-mono tabular-nums">{fmt(totalShown)} {tp('common.dt')}</span>
        </p>
      </div>

      {creating && (
        <form onSubmit={save} className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-black text-lg text-stone-900 dark:text-white">{tp('stockExits.new')}</h2>
            <button type="button" onClick={() => setCreating(false)} aria-label={tp('common.close')} className="p-2 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800"><X className="w-4 h-4" /></button>
          </div>
          {error && <p role="alert" className="text-sm font-bold text-red-600 dark:text-red-400">{error}</p>}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="space-y-1">
              <span className={label}>{tp('stockExits.reason')} *</span>
              <select className={input} value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value as StockExitReason }))}>
                {STOCK_EXIT_REASONS.map(r => <option key={r} value={r}>{tp(`stockExits.reasons.${r}`)}</option>)}
              </select>
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className={label}>{tp('stockExits.reason_detail')}{form.reason === 'OTHER' ? ' *' : ''}</span>
              <input className={input} maxLength={300} value={form.reasonDetail} required={form.reason === 'OTHER'} onChange={e => setForm(f => ({ ...f, reasonDetail: e.target.value }))} />
            </label>
            <label className="space-y-1">
              <span className={label}>{tp('stockExits.warehouse')}</span>
              <select className={input} value={form.warehouseId} onChange={e => setForm(f => ({ ...f, warehouseId: e.target.value }))}>
                {warehouses.length === 0 && <option value="">—</option>}
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className={label}>{tp('stockExits.beneficiary')}</span>
              <input className={input} maxLength={200} value={form.beneficiary} onChange={e => setForm(f => ({ ...f, beneficiary: e.target.value }))} />
            </label>
            <label className="space-y-1">
              <span className={label}>{tp('common.date')}</span>
              <input type="date" className={input} value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] font-black uppercase tracking-widest text-stone-500">
                  <th className="py-2 pe-2 text-start">{tp('common.product')}</th>
                  <th className="py-2 pe-2 text-start">{tp('common.description')}</th>
                  <th className="py-2 pe-2 text-end w-28">{tp('common.quantity')}</th>
                  <th className="py-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="py-1 pe-2">
                      <select className={input} value={l.productId} onChange={e => upd(i, { productId: e.target.value })} aria-label={tp('common.product')}>
                        <option value="">{tp('common.select_product')}</option>
                        {products.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                      </select>
                    </td>
                    <td className="py-1 pe-2"><input className={input} maxLength={300} value={l.description} onChange={e => upd(i, { description: e.target.value })} aria-label={tp('common.description')} /></td>
                    <td className="py-1 pe-2"><input type="number" min="0.001" step="0.001" className={`${input} text-end`} value={l.quantity} onChange={e => upd(i, { quantity: e.target.value })} aria-label={tp('common.quantity')} /></td>
                    <td className="py-1 text-end">
                      <button type="button" onClick={() => setLines(ls => (ls.length > 1 ? ls.filter((_, k) => k !== i) : [emptyLine()]))} aria-label={tp('common.remove')} className="p-2 rounded-lg text-stone-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setLines(ls => [...ls, emptyLine()])} className="flex items-center gap-2 text-sm font-bold text-teal-700 dark:text-teal-400"><Plus className="w-4 h-4" /> {tp('common.add_line')}</button>
            <p className="text-sm text-stone-500">{tp('stockExits.estimated_cost')} : <span className="font-mono font-bold">{fmt(estimate)} {tp('common.dt')}</span></p>
          </div>
          <label className="space-y-1 block">
            <span className={label}>{tp('common.notes')}</span>
            <textarea className={input} rows={2} maxLength={2000} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </label>
          <p className="text-xs text-stone-500 dark:text-zinc-400">{tp('stockExits.stock_hint')}</p>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setCreating(false)} className="px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold">{tp('common.cancel')}</button>
            <button type="submit" disabled={busy} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-black disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tp('stockExits.validate')}
            </button>
          </div>
        </form>
      )}

      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm overflow-x-auto">
        {loading ? (
          <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-teal-500" /></div>
        ) : exits.length === 0 ? (
          <p className="p-10 text-center text-stone-500 dark:text-zinc-400 font-bold">{tp('stockExits.empty')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-stone-50 dark:bg-zinc-800/40">
              <tr className="text-[10px] font-black uppercase tracking-widest text-stone-500">
                <th className="px-4 py-3 text-start">{tp('common.number')}</th>
                <th className="px-4 py-3 text-start">{tp('common.date')}</th>
                <th className="px-4 py-3 text-start">{tp('stockExits.reason')}</th>
                <th className="px-4 py-3 text-start">{tp('stockExits.beneficiary')}</th>
                <th className="px-4 py-3 text-start">{tp('stockExits.items')}</th>
                <th className="px-4 py-3 text-end">{tp('stockExits.cost')}</th>
                <th className="px-4 py-3 text-start">{tp('common.status')}</th>
                <th className="px-4 py-3 text-end">{tp('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-zinc-800">
              {exits.map(x => (
                <tr key={x.id} className={x.status === 'CANCELLED' ? 'opacity-60' : ''}>
                  <td className="px-4 py-3 font-mono font-bold">{x.number}</td>
                  <td className="px-4 py-3">{fdate(x.date)}</td>
                  <td className="px-4 py-3">
                    <span className="font-bold">{tp(`stockExits.reasons.${x.reason}`)}</span>
                    {x.reasonDetail && <span className="block text-xs text-stone-500">{x.reasonDetail}</span>}
                  </td>
                  <td className="px-4 py-3">{x.beneficiary || '—'}</td>
                  <td className="px-4 py-3 text-xs">
                    {x.items.map(i => (
                      <span key={i.id} className="block">{num(i.quantity)} × {i.product ? `${i.product.code} — ${i.product.name}` : i.productId}</span>
                    ))}
                    {x.warehouse && <span className="block text-stone-400">{tp('stockExits.warehouse')} : {x.warehouse.code}</span>}
                  </td>
                  <td className="px-4 py-3 text-end font-mono tabular-nums">{fmt(x.totalCost)}</td>
                  <td className="px-4 py-3"><TrackingBadge status={x.status} /></td>
                  <td className="px-4 py-3 text-end">
                    {x.status !== 'CANCELLED' && (
                      <button type="button" onClick={() => cancel(x)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border border-stone-200 dark:border-zinc-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10">
                        <Ban className="w-3.5 h-3.5" /> {tp('stockExits.cancel')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
