'use client'

/**
 * Devis fournisseurs / demandes de prix (DF) : liste par statut, saisie, suivi
 * (envoyée → offre reçue → acceptée / refusée) et conversion en bon de commande fournisseur.
 */
import { useEffect, useMemo, useState } from 'react'
import { useLocale } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { ArrowRightLeft, Loader2, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react'
import { PurchaseNav } from '@/components/purchases/PurchasesUI'
import { StatusTabs, TrackingBadge } from '@/components/commercial/plus/DocTracking'
import { useCommercialPlus } from '@/components/commercial/plus/useCommercialPlus'
import { SchemaDriftBanner } from '@/components/commercial/plus/SchemaDriftBanner'
import { apiErrorMessage } from '@/lib/zod-helpers'
import { VAT_RATES } from '@/lib/fiscal'
import {
  SUPPLIER_QUOTE_STATUSES, canConvertSupplierQuote, canEditSupplierQuote, supplierQuoteActions, supplierQuoteTotals,
  type SupplierQuoteAction,
} from '@/lib/commercial/supplier-quote'

type Ref = { id: string; name: string; code?: string }
type Product = { id: string; code: string; name: string; purchasePrice?: string | number; averageCost?: string | number }
type Warehouse = { id: string; code: string; name: string; isDefault?: boolean; isActive?: boolean }
type Line = { productId: string; description: string; quantity: string; unitPrice: string; vatRate: string }
type Quote = {
  id: string; number: string; status: string; date: string; validUntil: string | null; supplierRef: string | null; notes: string | null
  subtotal: string; taxAmount: string; total: string; convertedOrderId: string | null
  supplier: Ref | null; items: Array<{ productId: string | null; description: string; quantity: string; unitPrice: string; vatRate: string }>
}

const emptyLine = (): Line => ({ productId: '', description: '', quantity: '1', unitPrice: '0', vatRate: '19' })
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const today = () => new Date().toISOString().slice(0, 10)
const input = 'w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-950 px-3 py-2 text-sm text-stone-900 dark:text-white'

export default function SupplierQuotesPage() {
  const tp = useCommercialPlus()
  const locale = useLocale()
  const router = useRouter()
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [suppliers, setSuppliers] = useState<Ref[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('ALL')
  const [editing, setEditing] = useState<{ id: string | null } | null>(null)
  const [form, setForm] = useState({ supplierId: '', date: today(), validUntil: '', supplierRef: '', notes: '' })
  const [lines, setLines] = useState<Line[]>([emptyLine()])
  const [busy, setBusy] = useState(false)
  const [drift, setDrift] = useState<string | null>(null)

  const fmt = (v: unknown) => num(v).toLocaleString(locale === 'ar' ? 'ar-TN' : 'fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  const fdate = (v: string | null) => (v ? new Date(v).toLocaleDateString(locale === 'ar' ? 'ar-TN' : 'fr-TN', { timeZone: 'UTC' }) : '—')

  const load = async () => {
    setLoading(true); setError('')
    try {
      const res = await fetch('/api/commercial/supplier-quotes')
      const d = await res.json().catch(() => null)
      if (res.status === 503 && d?.code === 'DB_SCHEMA_DRIFT') { setDrift(String(d.migration ?? '')); setQuotes([]); return }
      if (!res.ok) throw new Error(apiErrorMessage(d, tp('common.error_generic')))
      setDrift(null)
      setQuotes(Array.isArray(d) ? d : [])
    } catch (e) { setError(e instanceof Error ? e.message : tp('common.error_generic')) } finally { setLoading(false) }
  }

  useEffect(() => {
    load()
    fetch('/api/commercial/suppliers?activeOnly=true').then(r => r.ok ? r.json() : []).then(d => Array.isArray(d) && setSuppliers(d)).catch(() => {})
    fetch('/api/stock/products').then(r => r.ok ? r.json() : []).then(d => Array.isArray(d) && setProducts(d)).catch(() => {})
    fetch('/api/stock/warehouses').then(r => r.ok ? r.json() : []).then(d => Array.isArray(d) && setWarehouses(d.filter((w: Warehouse) => w.isActive !== false))).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: quotes.length }
    for (const s of SUPPLIER_QUOTE_STATUSES) c[s] = quotes.filter(q => q.status === s).length
    return c
  }, [quotes])
  const shown = tab === 'ALL' ? quotes : quotes.filter(q => q.status === tab)
  const totals = supplierQuoteTotals(lines.map(l => ({ quantity: num(l.quantity), unitPrice: num(l.unitPrice), vatRate: num(l.vatRate) })))

  const openNew = () => {
    setForm({ supplierId: '', date: today(), validUntil: '', supplierRef: '', notes: '' })
    setLines([emptyLine()])
    setEditing({ id: null }); setError('')
  }
  const openEdit = (q: Quote) => {
    setForm({ supplierId: q.supplier?.id ?? '', date: q.date.slice(0, 10), validUntil: q.validUntil?.slice(0, 10) ?? '', supplierRef: q.supplierRef ?? '', notes: q.notes ?? '' })
    setLines(q.items.map(i => ({ productId: i.productId ?? '', description: i.description, quantity: String(num(i.quantity)), unitPrice: String(num(i.unitPrice)), vatRate: String(num(i.vatRate)) })))
    setEditing({ id: q.id }); setError('')
  }
  const upd = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.supplierId) { setError(tp('supplierQuotes.select_supplier')); return }
    const items = lines.filter(l => l.productId || l.description.trim()).map(l => ({
      productId: l.productId || null, description: l.description.trim(), quantity: num(l.quantity), unitPrice: num(l.unitPrice), vatRate: num(l.vatRate),
    }))
    if (!items.length) { setError(tp('common.add_line_required')); return }
    setBusy(true); setError('')
    try {
      const res = await fetch(editing?.id ? `/api/commercial/supplier-quotes/${editing.id}` : '/api/commercial/supplier-quotes', {
        method: editing?.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, validUntil: form.validUntil || null, supplierRef: form.supplierRef || null, notes: form.notes || null, items }),
      })
      const d = await res.json().catch(() => null)
      if (!res.ok) throw new Error(apiErrorMessage(d, tp('common.error_generic')))
      setEditing(null)
      await load()
    } catch (err) { setError(err instanceof Error ? err.message : tp('common.error_generic')) } finally { setBusy(false) }
  }

  const act = async (q: Quote, action: SupplierQuoteAction) => {
    if ((action === 'CANCEL' || action === 'REJECT') && !confirm(tp('actions.confirm', { action: tp(`actions.${action}`) }))) return
    const res = await fetch(`/api/commercial/supplier-quotes/${q.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
    if (!res.ok) setError(apiErrorMessage(await res.json().catch(() => null), tp('common.error_generic')))
    await load()
  }

  const remove = async (q: Quote) => {
    if (!confirm(tp('common.confirm_delete', { number: q.number }))) return
    const res = await fetch(`/api/commercial/supplier-quotes/${q.id}`, { method: 'DELETE' })
    if (!res.ok) setError(apiErrorMessage(await res.json().catch(() => null), tp('common.error_generic')))
    await load()
  }

  const convert = async (q: Quote) => {
    const def = warehouses.find(w => w.isDefault)?.id ?? warehouses[0]?.id ?? null
    if (!confirm(tp('supplierQuotes.convert_confirm', { number: q.number }))) return
    const res = await fetch(`/api/commercial/supplier-quotes/${q.id}/convert`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ warehouseId: def }),
    })
    const d = await res.json().catch(() => null)
    if (!res.ok) { setError(apiErrorMessage(d, tp('common.error_generic'))); await load(); return }
    router.push(`/commercial/documents/supplier-orders/${d.order.id}`)
  }

  return (
    <div className="p-6 space-y-5 max-w-7xl mx-auto text-start">
      <PurchaseNav />
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-stone-900 dark:text-white tracking-tight">{tp('supplierQuotes.title')}</h1>
          <p className="text-stone-500 dark:text-zinc-400 font-medium mt-1">{tp('supplierQuotes.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={load} aria-label={tp('common.refresh')} className="p-2.5 border border-stone-200 dark:border-zinc-800 rounded-xl hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-500 shadow-sm">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" onClick={openNew} disabled={!!drift} className="flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-bold text-sm shadow-lg disabled:opacity-50">
            <Plus className="w-4 h-4" /> {tp('supplierQuotes.new')}
          </button>
        </div>
      </div>

      {drift !== null && <SchemaDriftBanner migration={drift || null} />}

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm font-bold text-red-700 dark:text-red-400">{error}</p>}

      {editing && (
        <form onSubmit={save} className="rounded-2xl border border-amber-200 dark:border-amber-500/30 bg-white dark:bg-zinc-900 p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-black text-lg text-stone-900 dark:text-white">{editing.id ? tp('supplierQuotes.edit') : tp('supplierQuotes.new')}</h2>
            <button type="button" onClick={() => setEditing(null)} aria-label={tp('common.cancel')} className="p-2 text-stone-400 hover:text-stone-700"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs font-bold text-stone-600 dark:text-zinc-400">{tp('supplierQuotes.supplier')}</span>
              <select required className={input} value={form.supplierId} onChange={e => setForm(f => ({ ...f, supplierId: e.target.value }))}>
                <option value="">{tp('supplierQuotes.select_supplier')}</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ''}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-bold text-stone-600 dark:text-zinc-400">{tp('common.date')}</span>
              <input type="date" className={input} value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-bold text-stone-600 dark:text-zinc-400">{tp('supplierQuotes.valid_until')}</span>
              <input type="date" className={input} value={form.validUntil} onChange={e => setForm(f => ({ ...f, validUntil: e.target.value }))} />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs font-bold text-stone-600 dark:text-zinc-400">{tp('supplierQuotes.supplier_ref')}</span>
              <input className={input} maxLength={120} value={form.supplierRef} onChange={e => setForm(f => ({ ...f, supplierRef: e.target.value }))} />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs font-bold text-stone-600 dark:text-zinc-400">{tp('common.notes')}</span>
              <input className={input} maxLength={2000} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] font-black uppercase tracking-widest text-stone-500">
                  <th className="px-2 py-2 text-start">{tp('common.product')}</th>
                  <th className="px-2 py-2 text-start">{tp('common.description')}</th>
                  <th className="px-2 py-2 text-end w-24">{tp('common.quantity')}</th>
                  <th className="px-2 py-2 text-end w-32">{tp('common.unit_price_ht')}</th>
                  <th className="px-2 py-2 text-end w-24">{tp('common.vat_rate')}</th>
                  <th className="px-2 py-2 text-end w-32">{tp('common.total_ht')}</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1">
                      <select className={input} value={l.productId} onChange={e => {
                        const p = products.find(x => x.id === e.target.value)
                        upd(i, { productId: e.target.value, description: p ? `${p.code} — ${p.name}` : l.description, unitPrice: p ? String(num(p.purchasePrice) || num(p.averageCost)) : l.unitPrice })
                      }}>
                        <option value="">{tp('common.free_line')}</option>
                        {products.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1"><input className={input} value={l.description} maxLength={300} onChange={e => upd(i, { description: e.target.value })} /></td>
                    <td className="px-2 py-1"><input type="number" min="0" step="0.001" className={`${input} text-end`} value={l.quantity} onChange={e => upd(i, { quantity: e.target.value })} /></td>
                    <td className="px-2 py-1"><input type="number" min="0" step="0.001" className={`${input} text-end`} value={l.unitPrice} onChange={e => upd(i, { unitPrice: e.target.value })} /></td>
                    <td className="px-2 py-1">
                      <select className={`${input} text-end`} value={l.vatRate} onChange={e => upd(i, { vatRate: e.target.value })}>
                        {VAT_RATES.map(r => <option key={r} value={r}>{r} %</option>)}
                      </select>
                    </td>
                    <td className="px-2 py-1 text-end font-mono">{fmt(totals.lines[i]?.total)}</td>
                    <td className="px-2 py-1 text-end">
                      <button type="button" disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter((_, k) => k !== i))} aria-label={tp('common.remove')} className="p-2 text-stone-400 hover:text-red-600 disabled:opacity-30"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
            <button type="button" onClick={() => setLines(ls => [...ls, emptyLine()])} className="flex items-center gap-2 px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold text-stone-600 dark:text-zinc-300"><Plus className="w-4 h-4" /> {tp('common.add_line')}</button>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm min-w-64">
              <dt className="text-stone-500">{tp('common.total_ht')}</dt><dd className="text-end font-mono">{fmt(totals.subtotal)}</dd>
              <dt className="text-stone-500">{tp('common.tva')}</dt><dd className="text-end font-mono">{fmt(totals.taxAmount)}</dd>
              <dt className="font-black">{tp('common.total_ttc')}</dt><dd className="text-end font-mono font-black">{fmt(totals.total)} {tp('common.dt')}</dd>
            </dl>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold">{tp('common.cancel')}</button>
            <button type="submit" disabled={busy} className="flex items-center gap-2 px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-black disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tp('common.save')}
            </button>
          </div>
        </form>
      )}

      <StatusTabs tabs={[...SUPPLIER_QUOTE_STATUSES]} counts={counts} value={tab} onChange={setTab} />

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-stone-200 dark:border-zinc-800 shadow-sm overflow-x-auto">
        <table className="w-full text-start">
          <thead>
            <tr className="bg-stone-50 dark:bg-zinc-800/50 text-[10px] font-black text-stone-500 dark:text-zinc-500 uppercase tracking-widest">
              <th className="px-5 py-3 text-start">{tp('common.number')}</th>
              <th className="px-5 py-3 text-start">{tp('supplierQuotes.supplier')}</th>
              <th className="px-5 py-3 text-start">{tp('common.date')}</th>
              <th className="px-5 py-3 text-start">{tp('supplierQuotes.valid_until')}</th>
              <th className="px-5 py-3 text-end">{tp('common.total_ttc')}</th>
              <th className="px-5 py-3 text-start">{tp('common.status')}</th>
              <th className="px-5 py-3 text-end">{tp('common.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/50">
            {loading ? (
              <tr><td colSpan={7} className="px-5 py-12 text-center text-stone-400 font-bold text-sm">{tp('common.loading')}</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={7} className="px-5 py-12 text-center text-stone-400 font-bold text-sm">{tp('supplierQuotes.empty')}</td></tr>
            ) : shown.map(q => (
              <tr key={q.id} className="hover:bg-stone-50/80 dark:hover:bg-zinc-800/30">
                <td className="px-5 py-3 font-mono font-bold text-sm text-stone-900 dark:text-white">{q.number}{q.supplierRef && <span className="block text-[10px] text-stone-400 font-sans">{q.supplierRef}</span>}</td>
                <td className="px-5 py-3 text-sm text-stone-700 dark:text-zinc-300">{q.supplier?.name ?? '—'}</td>
                <td className="px-5 py-3 text-sm text-stone-500">{fdate(q.date)}</td>
                <td className="px-5 py-3 text-sm text-stone-500">{fdate(q.validUntil)}</td>
                <td className="px-5 py-3 text-end font-mono font-black text-sm">{fmt(q.total)}</td>
                <td className="px-5 py-3"><TrackingBadge status={q.status} /></td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {canEditSupplierQuote(q.status) && <button type="button" onClick={() => openEdit(q)} className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border border-stone-200 dark:border-zinc-700">{tp('common.edit')}</button>}
                    {supplierQuoteActions(q.status).map(a => (
                      <button key={a} type="button" onClick={() => act(q, a)} className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase border border-stone-200 dark:border-zinc-700 hover:bg-amber-50 dark:hover:bg-amber-500/10">{tp(`actions.${a}`)}</button>
                    ))}
                    {canConvertSupplierQuote(q.status) && (
                      <button type="button" onClick={() => convert(q)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase bg-amber-600 text-white hover:bg-amber-500">
                        <ArrowRightLeft className="w-3 h-3" /> {tp('supplierQuotes.convert')}
                      </button>
                    )}
                    {q.convertedOrderId && (
                      <button type="button" onClick={() => router.push(`/commercial/documents/supplier-orders/${q.convertedOrderId}`)} className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase text-blue-700 dark:text-blue-400 underline">{tp('supplierQuotes.open_order')}</button>
                    )}
                    {q.status === 'DRAFT' && <button type="button" onClick={() => remove(q)} aria-label={tp('common.delete')} className="p-1.5 text-stone-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
