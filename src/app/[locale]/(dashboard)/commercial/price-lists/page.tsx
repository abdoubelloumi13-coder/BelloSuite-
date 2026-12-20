'use client'

/**
 * Listes de prix et groupes de clients.
 * Une liste de prix porte une remise globale et des règles par article (prix HT spécifique et/ou remise) ;
 * un groupe de clients pointe vers une liste de prix et regroupe des clients (un client = un groupe au plus).
 * La tarification est appliquée automatiquement aux lignes d'un nouveau document de vente.
 */
import { useEffect, useMemo, useState } from 'react'
import { useLocale } from 'next-intl'
import { Loader2, Pencil, Plus, RefreshCw, Save, Search, Tags, Trash2, Users, X } from 'lucide-react'
import { useCommercialPlus } from '@/components/commercial/plus/useCommercialPlus'
import { SchemaDriftBanner } from '@/components/commercial/plus/SchemaDriftBanner'
import { jsonBody, plusFetch } from '@/components/commercial/plus/api'
import { priceForProduct, validatePriceRule, EMPTY_PRICING } from '@/lib/commercial/price-list'

type Product = { id: string; code: string; name: string; salePrice?: string | number }
type Client = { id: string; name: string; code?: string | null }
type PriceList = {
  id: string; name: string; description: string | null; defaultDiscount: string | number; isActive: boolean
  items: Array<{ productId: string; price: string | number | null; discount: string | number | null }>
  groups: Array<{ id: string; name: string }>
}
type Group = {
  id: string; name: string; description: string | null; priceListId: string | null
  priceList: { id: string; name: string } | null
  members: Array<{ clientId: string }>
}
type Rule = { productId: string; price: string; discount: string }

const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const input = 'w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-stone-50 dark:bg-zinc-950 px-3 py-2 text-sm text-stone-900 dark:text-white'
const label = 'text-[10px] font-black uppercase tracking-widest text-stone-500 dark:text-zinc-500'
const card = 'rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm'

export default function PriceListsPage() {
  const tp = useCommercialPlus()
  const locale = useLocale()
  const [lists, setLists] = useState<PriceList[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [drift, setDrift] = useState<{ migration: string | null } | null>(null)
  const [busy, setBusy] = useState(false)

  const [listForm, setListForm] = useState<{ id: string | null; name: string; description: string; defaultDiscount: string; isActive: boolean; rules: Rule[] } | null>(null)
  const [groupForm, setGroupForm] = useState<{ id: string | null; name: string; description: string; priceListId: string; clientIds: string[] } | null>(null)
  const [clientQuery, setClientQuery] = useState('')

  const loc = locale === 'ar' ? 'ar-TN' : locale === 'en' ? 'en-GB' : 'fr-TN'
  const fmt = (v: unknown) => num(v).toLocaleString(loc, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const clientById = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients])
  /** Groupe actuel de chaque client (pour signaler un changement de groupe). */
  const groupOfClient = useMemo(() => {
    const m = new Map<string, Group>()
    for (const g of groups) for (const mb of g.members) m.set(mb.clientId, g)
    return m
  }, [groups])

  const load = async () => {
    setLoading(true); setError('')
    const [l, g] = await Promise.all([
      plusFetch<PriceList[]>('/api/commercial/price-lists', undefined, tp('common.error_generic')),
      plusFetch<Group[]>('/api/commercial/client-groups', undefined, tp('common.error_generic')),
    ])
    const fail = [l, g].find(r => !r.ok)
    if (fail && !fail.ok) {
      if (fail.drift) setDrift({ migration: fail.migration }); else setError(fail.error)
    } else setDrift(null)
    if (l.ok) setLists(Array.isArray(l.data) ? l.data : [])
    if (g.ok) setGroups(Array.isArray(g.data) ? g.data : [])
    setLoading(false)
  }

  useEffect(() => {
    load()
    fetch('/api/stock/products').then(r => (r.ok ? r.json() : [])).then(d => Array.isArray(d) && setProducts(d)).catch(() => {})
    fetch('/api/commercial/clients').then(r => (r.ok ? r.json() : [])).then(d => Array.isArray(d) && setClients(d)).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Listes de prix ────────────────────────────────────────
  const newList = () => { setError(''); setListForm({ id: null, name: '', description: '', defaultDiscount: '0', isActive: true, rules: [] }) }
  const editList = (pl: PriceList) => {
    setError('')
    setListForm({
      id: pl.id, name: pl.name, description: pl.description ?? '', defaultDiscount: String(num(pl.defaultDiscount)), isActive: pl.isActive,
      rules: pl.items.map(i => ({ productId: i.productId, price: i.price === null ? '' : String(num(i.price)), discount: i.discount === null ? '' : String(num(i.discount)) })),
    })
  }
  const updRule = (i: number, patch: Partial<Rule>) => setListForm(f => (f ? { ...f, rules: f.rules.map((r, k) => (k === i ? { ...r, ...patch } : r)) } : f))

  const saveList = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!listForm) return
    const rules = listForm.rules.filter(r => r.productId)
    for (let i = 0; i < rules.length; i++) {
      const err = validatePriceRule(rules[i])
      if (err) { setError(tp('priceLists.rule_error', { line: i + 1, product: productById.get(rules[i].productId)?.name ?? '' })); return }
    }
    if (new Set(rules.map(r => r.productId)).size !== rules.length) { setError(tp('priceLists.duplicate_product')); return }
    const d = num(listForm.defaultDiscount)
    if (d < 0 || d > 100) { setError(tp('priceLists.discount_range')); return }
    setBusy(true); setError('')
    const body = {
      name: listForm.name.trim(), description: listForm.description.trim() || null, defaultDiscount: d, isActive: listForm.isActive,
      items: rules.map(r => ({ productId: r.productId, price: r.price === '' ? null : num(r.price), discount: r.discount === '' ? null : num(r.discount) })),
    }
    const r = await plusFetch(listForm.id ? `/api/commercial/price-lists/${listForm.id}` : '/api/commercial/price-lists', jsonBody(listForm.id ? 'PUT' : 'POST', body), tp('common.error_generic'))
    setBusy(false)
    if (!r.ok) { if (r.drift) setDrift({ migration: r.migration }); else setError(r.error); return }
    setListForm(null)
    await load()
  }

  const deleteList = async (pl: PriceList) => {
    if (!confirm(tp('priceLists.delete_confirm', { name: pl.name }))) return
    const r = await plusFetch(`/api/commercial/price-lists/${pl.id}`, { method: 'DELETE' }, tp('common.error_generic'))
    if (!r.ok) setError(r.error)
    await load()
  }

  // ─── Groupes de clients ────────────────────────────────────
  const newGroup = () => { setError(''); setClientQuery(''); setGroupForm({ id: null, name: '', description: '', priceListId: '', clientIds: [] }) }
  const editGroup = (g: Group) => {
    setError(''); setClientQuery('')
    setGroupForm({ id: g.id, name: g.name, description: g.description ?? '', priceListId: g.priceListId ?? '', clientIds: g.members.map(m => m.clientId) })
  }
  const toggleClient = (id: string) => setGroupForm(f => (f ? { ...f, clientIds: f.clientIds.includes(id) ? f.clientIds.filter(x => x !== id) : [...f.clientIds, id] } : f))

  const saveGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!groupForm) return
    setBusy(true); setError('')
    const r = await plusFetch(groupForm.id ? `/api/commercial/client-groups/${groupForm.id}` : '/api/commercial/client-groups', jsonBody(groupForm.id ? 'PUT' : 'POST', {
      name: groupForm.name.trim(), description: groupForm.description.trim() || null, priceListId: groupForm.priceListId || null, clientIds: groupForm.clientIds,
    }), tp('common.error_generic'))
    setBusy(false)
    if (!r.ok) { if (r.drift) setDrift({ migration: r.migration }); else setError(r.error); return }
    setGroupForm(null)
    await load()
  }

  const deleteGroup = async (g: Group) => {
    if (!confirm(tp('clientGroups.delete_confirm', { name: g.name }))) return
    const r = await plusFetch(`/api/commercial/client-groups/${g.id}`, { method: 'DELETE' }, tp('common.error_generic'))
    if (!r.ok) setError(r.error)
    await load()
  }

  const q = clientQuery.trim().toLowerCase()
  const filteredClients = q ? clients.filter(c => `${c.name} ${c.code ?? ''}`.toLowerCase().includes(q)) : clients

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto text-start">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-stone-900 dark:text-white tracking-tight flex items-center gap-3">
            <Tags className="w-7 h-7 text-teal-600" /> {tp('priceLists.title')}
          </h1>
          <p className="text-stone-500 dark:text-zinc-400 font-medium mt-1">{tp('priceLists.subtitle')}</p>
        </div>
        <button type="button" onClick={load} aria-label={tp('common.refresh')} className="self-start p-2.5 border border-stone-200 dark:border-zinc-800 rounded-xl hover:bg-stone-50 dark:hover:bg-zinc-800 text-stone-500 shadow-sm">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {drift && <SchemaDriftBanner migration={drift.migration} />}
      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm font-bold text-red-700 dark:text-red-300">
          {error}
          <button type="button" onClick={() => setError('')} aria-label={tp('common.close')}><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* Listes de prix */}
        <section className={`${card} p-5 space-y-4`} aria-labelledby="pl-title">
          <div className="flex items-center justify-between gap-3">
            <h2 id="pl-title" className="font-black text-lg text-stone-900 dark:text-white flex items-center gap-2"><Tags className="w-5 h-5" /> {tp('priceLists.lists')}</h2>
            <button type="button" onClick={newList} disabled={!!drift} className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-xl font-bold text-sm disabled:opacity-50">
              <Plus className="w-4 h-4" /> {tp('priceLists.new')}
            </button>
          </div>
          {loading ? <Loader2 className="w-6 h-6 animate-spin text-teal-500" /> : lists.length === 0 ? (
            <p className="text-sm text-stone-500 dark:text-zinc-400">{tp('priceLists.empty')}</p>
          ) : (
            <ul className="divide-y divide-stone-100 dark:divide-zinc-800">
              {lists.map(pl => (
                <li key={pl.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-black text-stone-900 dark:text-white">
                      {pl.name}
                      {!pl.isActive && <span className="ms-2 text-[10px] font-black uppercase rounded-full bg-stone-200 dark:bg-zinc-800 px-2 py-0.5">{tp('priceLists.inactive')}</span>}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-zinc-400">
                      {tp('priceLists.summary', { discount: num(pl.defaultDiscount), rules: pl.items.length })}
                      {pl.groups.length > 0 && <> · {tp('priceLists.used_by', { groups: pl.groups.map(g => g.name).join(', ') })}</>}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => editList(pl)} aria-label={tp('common.edit')} className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"><Pencil className="w-4 h-4" /></button>
                    <button type="button" onClick={() => deleteList(pl)} aria-label={tp('common.delete')} className="p-2 rounded-lg text-stone-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {listForm && (
            <form onSubmit={saveList} className="rounded-xl border border-teal-200 dark:border-teal-500/30 bg-teal-50/40 dark:bg-teal-500/5 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-stone-900 dark:text-white">{listForm.id ? tp('priceLists.edit') : tp('priceLists.new')}</h3>
                <button type="button" onClick={() => setListForm(null)} aria-label={tp('common.close')} className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800"><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className={label}>{tp('common.name')} *</span>
                  <input className={input} required maxLength={120} value={listForm.name} onChange={e => setListForm(f => f && { ...f, name: e.target.value })} />
                </label>
                <label className="space-y-1">
                  <span className={label}>{tp('priceLists.default_discount')}</span>
                  <input type="number" min="0" max="100" step="0.01" className={`${input} text-end`} value={listForm.defaultDiscount} onChange={e => setListForm(f => f && { ...f, defaultDiscount: e.target.value })} />
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className={label}>{tp('common.description')}</span>
                  <input className={input} maxLength={500} value={listForm.description} onChange={e => setListForm(f => f && { ...f, description: e.target.value })} />
                </label>
                <label className="flex items-center gap-2 text-sm font-bold text-stone-700 dark:text-zinc-300">
                  <input type="checkbox" checked={listForm.isActive} onChange={e => setListForm(f => f && { ...f, isActive: e.target.checked })} /> {tp('priceLists.active')}
                </label>
              </div>
              <div className="space-y-2">
                <p className={label}>{tp('priceLists.rules')}</p>
                <p className="text-xs text-stone-500 dark:text-zinc-400">{tp('priceLists.rules_hint')}</p>
                {listForm.rules.map((r, i) => {
                  const p = productById.get(r.productId)
                  const preview = p ? priceForProduct(p.id, num(p.salePrice), { ...EMPTY_PRICING, priceListId: 'preview', defaultDiscount: num(listForm.defaultDiscount), items: { [p.id]: { price: r.price === '' ? null : num(r.price), discount: r.discount === '' ? null : num(r.discount) } } }) : null
                  return (
                    <div key={i} className="grid grid-cols-[1fr_6rem_5rem_2rem] gap-2 items-center">
                      <select className={input} value={r.productId} onChange={e => updRule(i, { productId: e.target.value })} aria-label={tp('common.product')}>
                        <option value="">{tp('common.select_product')}</option>
                        {products.map(x => <option key={x.id} value={x.id}>{x.code} — {x.name} ({fmt(x.salePrice)})</option>)}
                      </select>
                      <input type="number" min="0" step="0.001" placeholder={tp('priceLists.price_ht')} className={`${input} text-end`} value={r.price} onChange={e => updRule(i, { price: e.target.value })} aria-label={tp('priceLists.price_ht')} />
                      <input type="number" min="0" max="100" step="0.01" placeholder="%" className={`${input} text-end`} value={r.discount} onChange={e => updRule(i, { discount: e.target.value })} aria-label={tp('priceLists.discount')} />
                      <button type="button" onClick={() => setListForm(f => f && { ...f, rules: f.rules.filter((_, k) => k !== i) })} aria-label={tp('common.remove')} className="p-1.5 text-stone-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                      {preview && (
                        <p className="col-span-4 -mt-1 text-[11px] text-stone-500 dark:text-zinc-400">
                          {tp('priceLists.preview', { base: fmt(p?.salePrice), price: fmt(preview.unitPriceHT), discount: preview.discount, net: fmt(preview.unitPriceHT * (1 - preview.discount / 100)) })}
                        </p>
                      )}
                    </div>
                  )
                })}
                <button type="button" onClick={() => setListForm(f => f && { ...f, rules: [...f.rules, { productId: '', price: '', discount: '' }] })} className="flex items-center gap-2 text-sm font-bold text-teal-700 dark:text-teal-400">
                  <Plus className="w-4 h-4" /> {tp('priceLists.add_rule')}
                </button>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setListForm(null)} className="px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold">{tp('common.cancel')}</button>
                <button type="submit" disabled={busy} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-black disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tp('common.save')}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Groupes de clients */}
        <section className={`${card} p-5 space-y-4`} aria-labelledby="cg-title">
          <div className="flex items-center justify-between gap-3">
            <h2 id="cg-title" className="font-black text-lg text-stone-900 dark:text-white flex items-center gap-2"><Users className="w-5 h-5" /> {tp('clientGroups.title')}</h2>
            <button type="button" onClick={newGroup} disabled={!!drift} className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-xl font-bold text-sm disabled:opacity-50">
              <Plus className="w-4 h-4" /> {tp('clientGroups.new')}
            </button>
          </div>
          {loading ? <Loader2 className="w-6 h-6 animate-spin text-teal-500" /> : groups.length === 0 ? (
            <p className="text-sm text-stone-500 dark:text-zinc-400">{tp('clientGroups.empty')}</p>
          ) : (
            <ul className="divide-y divide-stone-100 dark:divide-zinc-800">
              {groups.map(g => (
                <li key={g.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-black text-stone-900 dark:text-white">{g.name}</p>
                    <p className="text-xs text-stone-500 dark:text-zinc-400">
                      {g.priceList ? tp('clientGroups.uses_list', { list: g.priceList.name }) : tp('clientGroups.no_list')} · {tp('clientGroups.members_count', { count: g.members.length })}
                    </p>
                    {g.members.length > 0 && (
                      <p className="text-xs text-stone-400 truncate">{g.members.slice(0, 6).map(m => clientById.get(m.clientId)?.name ?? '…').join(', ')}{g.members.length > 6 ? '…' : ''}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => editGroup(g)} aria-label={tp('common.edit')} className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-zinc-800"><Pencil className="w-4 h-4" /></button>
                    <button type="button" onClick={() => deleteGroup(g)} aria-label={tp('common.delete')} className="p-2 rounded-lg text-stone-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {groupForm && (
            <form onSubmit={saveGroup} className="rounded-xl border border-teal-200 dark:border-teal-500/30 bg-teal-50/40 dark:bg-teal-500/5 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-stone-900 dark:text-white">{groupForm.id ? tp('clientGroups.edit') : tp('clientGroups.new')}</h3>
                <button type="button" onClick={() => setGroupForm(null)} aria-label={tp('common.close')} className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-zinc-800"><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className={label}>{tp('common.name')} *</span>
                  <input className={input} required maxLength={120} value={groupForm.name} onChange={e => setGroupForm(f => f && { ...f, name: e.target.value })} />
                </label>
                <label className="space-y-1">
                  <span className={label}>{tp('clientGroups.price_list')}</span>
                  <select className={input} value={groupForm.priceListId} onChange={e => setGroupForm(f => f && { ...f, priceListId: e.target.value })}>
                    <option value="">{tp('clientGroups.no_list')}</option>
                    {lists.map(pl => <option key={pl.id} value={pl.id}>{pl.name}{pl.isActive ? '' : ` (${tp('priceLists.inactive')})`}</option>)}
                  </select>
                </label>
                <label className="space-y-1 sm:col-span-2">
                  <span className={label}>{tp('common.description')}</span>
                  <input className={input} maxLength={500} value={groupForm.description} onChange={e => setGroupForm(f => f && { ...f, description: e.target.value })} />
                </label>
              </div>
              <div className="space-y-2">
                <p className={label}>{tp('clientGroups.members')} ({groupForm.clientIds.length})</p>
                <div className="relative">
                  <Search className="w-4 h-4 absolute start-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                  <input className={`${input} ps-9`} value={clientQuery} placeholder={tp('clientGroups.search_client')} onChange={e => setClientQuery(e.target.value)} aria-label={tp('clientGroups.search_client')} />
                </div>
                <div className="max-h-64 overflow-y-auto rounded-xl border border-stone-200 dark:border-zinc-700 divide-y divide-stone-100 dark:divide-zinc-800 bg-white dark:bg-zinc-950">
                  {filteredClients.length === 0 && <p className="p-3 text-sm text-stone-500">{tp('clientGroups.no_client')}</p>}
                  {filteredClients.map(c => {
                    const current = groupOfClient.get(c.id)
                    const moving = current && current.id !== groupForm.id && groupForm.clientIds.includes(c.id)
                    return (
                      <label key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-stone-50 dark:hover:bg-zinc-900">
                        <input type="checkbox" checked={groupForm.clientIds.includes(c.id)} onChange={() => toggleClient(c.id)} />
                        <span className="flex-1 min-w-0 truncate font-bold text-stone-800 dark:text-zinc-200">{c.name}</span>
                        {current && current.id !== groupForm.id && (
                          <span className={`text-[10px] font-bold ${moving ? 'text-amber-600' : 'text-stone-400'}`}>
                            {moving ? tp('clientGroups.moves_from', { group: current.name }) : current.name}
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
                <p className="text-xs text-stone-500 dark:text-zinc-400">{tp('clientGroups.one_group_hint')}</p>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setGroupForm(null)} className="px-4 py-2 rounded-xl border border-stone-200 dark:border-zinc-700 text-sm font-bold">{tp('common.cancel')}</button>
                <button type="submit" disabled={busy} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-black disabled:opacity-50">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tp('common.save')}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  )
}
