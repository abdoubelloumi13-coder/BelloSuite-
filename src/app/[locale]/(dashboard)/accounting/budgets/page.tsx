'use client'

/**
 * Budgets par exercice (comptes ou préfixes de comptes, montants annuels ou mensuels)
 * et comparaison budget / réel (écritures validées) avec export CSV.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Target, Plus, X, Save, Pencil, Trash2, BarChart3, Download, ArrowLeft } from 'lucide-react'
import { useSession } from '@/hooks/useSession'
import {
  BUDGET_GRANULARITIES, validatePrefixes,
  type BudgetCompareMode, type BudgetComparison, type BudgetGranularity,
} from '@/lib/budgets'
import {
  apiJson, asArray, cardCls, downloadFile, ErrorBanner, formatDay, inputCls, labelCls, MigrationBanner, moneyFormatter,
  PageHeader, primaryBtn, secondaryBtn, Spinner, SuccessBanner,
} from '@/components/accounting/plus/shared'

interface Period { id: string; name: string; startDate: string; endDate: string; isClosed: boolean }
interface BudgetSummary {
  id: string
  name: string
  granularity: BudgetGranularity
  notes: string | null
  period: Period
  accountCount: number
  total: number
}
interface BudgetDetail extends Omit<BudgetSummary, 'accountCount' | 'total'> {
  periodId: string
  lines: { accountPrefix: string; label: string | null; annual: number; months: number[] }[]
}
interface ComparisonResponse extends BudgetComparison {
  budget: { id: string; name: string; granularity: BudgetGranularity; notes: string | null }
  period: Period
}
interface FormLine { accountPrefix: string; label: string; annual: string; months: string[] }

const emptyLine = (): FormLine => ({ accountPrefix: '', label: '', annual: '', months: Array(12).fill('') })
const r3 = (n: number) => Math.round(n * 1000) / 1000
const COMPARE_MODES: BudgetCompareMode[] = ['YEAR', 'MONTH', 'YTD']

export default function BudgetsPage() {
  const t = useTranslations('AccountingPlus.budgets')
  const tc = useTranslations('AccountingPlus.common')
  const locale = useLocale()
  const fmt = moneyFormatter(locale)
  const { tenantId } = useSession()

  const [budgets, setBudgets] = useState<BudgetSummary[]>([])
  const [periods, setPeriods] = useState<Period[]>([])
  const [loading, setLoading] = useState(true)
  const [migration, setMigration] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({ periodId: '', name: '', granularity: 'ANNUAL' as BudgetGranularity, notes: '' })
  const [lines, setLines] = useState<FormLine[]>([emptyLine()])
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const [compareId, setCompareId] = useState<string | null>(null)
  const [mode, setMode] = useState<BudgetCompareMode>('YEAR')
  const [month, setMonth] = useState(1)
  const [comparison, setComparison] = useState<ComparisonResponse | null>(null)
  const [comparing, setComparing] = useState(false)
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    if (!tenantId) return
    setLoading(true)
    const q = `tenantId=${encodeURIComponent(tenantId)}`
    const [b, p] = await Promise.all([
      apiJson<BudgetSummary[]>(`/api/accounting/budgets?${q}`, undefined, tc('load_error')),
      apiJson<Period[]>(`/api/accounting/periods?${q}`, undefined, tc('load_error')),
    ])
    setMigration(b.migration)
    if (b.ok) { setBudgets(asArray<BudgetSummary>(b.data)); setError('') } else if (!b.migration) setError(b.error)
    if (p.ok) setPeriods(asArray<Period>(p.data))
    setLoading(false)
  }, [tenantId, tc])

  useEffect(() => {
    const id = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(id)
  }, [load])

  const formPeriod = periods.find(p => p.id === form.periodId)
  const monthLabel = useCallback((start: string | undefined, m: number) => {
    if (!start) return String(m)
    const s = new Date(start)
    const d = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + m - 1, 1))
    return d.toLocaleDateString(`${locale}-TN`, { month: 'short', year: '2-digit', timeZone: 'UTC' })
  }, [locale])

  // ─── Formulaire ───────────────────────────────────────────────────────────
  const openCreate = () => {
    setEditingId(null)
    const open = periods.find(p => !p.isClosed) ?? periods[0]
    setForm({ periodId: open?.id ?? '', name: '', granularity: 'ANNUAL', notes: '' })
    setLines([emptyLine()])
    setFormError('')
    setShowForm(true)
    setCompareId(null)
  }

  const openEdit = async (id: string) => {
    setError('')
    const res = await apiJson<BudgetDetail>(`/api/accounting/budgets/${id}`, undefined, tc('load_error'))
    if (res.migration) { setMigration(true); return }
    if (!res.ok || !res.data) { setError(res.error); return }
    const b = res.data
    setEditingId(id)
    setForm({ periodId: b.periodId ?? b.period.id, name: b.name, granularity: b.granularity, notes: b.notes ?? '' })
    setLines(b.lines.length ? b.lines.map(l => ({
      accountPrefix: l.accountPrefix, label: l.label ?? '',
      annual: l.annual ? String(l.annual) : '',
      months: (l.months ?? Array(12).fill(0)).map(v => (v ? String(v) : '')),
    })) : [emptyLine()])
    setFormError('')
    setShowForm(true)
    setCompareId(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const setLine = (i: number, patch: Partial<FormLine>) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const setMonthValue = (i: number, m: number, v: string) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, months: l.months.map((x, j) => (j === m ? v : x)) } : l)))
  const spreadAnnual = (i: number) => setLines(ls => ls.map((l, k) => {
    if (k !== i) return l
    const total = Number(l.annual) || l.months.reduce((s, v) => s + (Number(v) || 0), 0)
    const each = r3(total / 12)
    const last = r3(total - each * 11)
    return { ...l, months: Array.from({ length: 12 }, (_, j) => String(j === 11 ? last : each)) }
  }))

  const lineTotal = (l: FormLine) => (form.granularity === 'ANNUAL' ? Number(l.annual) || 0 : r3(l.months.reduce((s, v) => s + (Number(v) || 0), 0)))
  const grandTotal = useMemo(() => r3(lines.reduce((s, l) => s + lineTotal(l), 0)), [lines, form.granularity]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    const kept = lines.filter(l => l.accountPrefix.trim() !== '')
    if (kept.length === 0) { setFormError(t('no_lines')); return }
    const err = validatePrefixes(kept.map(l => l.accountPrefix.trim()))
    if (err) { setFormError(err); return }
    setSaving(true)
    const res = await apiJson(editingId ? `/api/accounting/budgets/${editingId}` : '/api/accounting/budgets', {
      method: editingId ? 'PUT' : 'POST',
      json: {
        ...form,
        tenantId,
        lines: kept.map(l => form.granularity === 'ANNUAL'
          ? { accountPrefix: l.accountPrefix.trim(), label: l.label, annual: l.annual }
          : { accountPrefix: l.accountPrefix.trim(), label: l.label, months: l.months }),
      },
    }, tc('save_error'))
    setSaving(false)
    if (res.migration) { setMigration(true); return }
    if (!res.ok) { setFormError(res.error); return }
    setShowForm(false)
    setSuccess(editingId ? t('updated') : t('created'))
    void load()
  }

  const remove = async (id: string) => {
    setConfirmDelete(null)
    const res = await apiJson(`/api/accounting/budgets/${id}`, { method: 'DELETE' }, tc('delete_error'))
    if (!res.ok) { setError(res.error); return }
    if (compareId === id) setCompareId(null)
    setSuccess(t('deleted'))
    void load()
  }

  // ─── Comparaison ──────────────────────────────────────────────────────────
  const compareQuery = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ tenantId: tenantId || '', mode, ...extra })
    if (mode !== 'YEAR') p.set('month', String(month))
    return p.toString()
  }, [tenantId, mode, month])

  useEffect(() => {
    if (!compareId) return
    let cancelled = false
    const id = setTimeout(async () => {
      setComparing(true)
      const res = await apiJson<ComparisonResponse>(`/api/accounting/budgets/${compareId}/comparison?${compareQuery()}`, undefined, tc('load_error'))
      if (cancelled) return
      setComparing(false)
      if (res.migration) { setMigration(true); return }
      if (!res.ok) { setError(res.error); setComparison(null); return }
      setComparison(res.data)
    }, 0)
    return () => { cancelled = true; clearTimeout(id) }
  }, [compareId, compareQuery, tc])

  const exportCsv = async () => {
    if (!compareId) return
    setExporting(true)
    const err = await downloadFile(`/api/accounting/budgets/${compareId}/comparison?${compareQuery({ format: 'csv' })}`, 'budget-vs-reel.csv', t('export_error'))
    setExporting(false)
    if (err) setError(err)
  }

  const tone = (fav: boolean | null) => (fav === null ? 'text-zinc-300' : fav ? 'text-emerald-400' : 'text-red-400')
  const pct = (v: number | null) => (v === null ? '—' : `${new Intl.NumberFormat(`${locale}-TN`, { maximumFractionDigits: 1 }).format(v)} %`)

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader icon={Target} title={t('title')} subtitle={t('subtitle')}>
        {!migration && (
          <button onClick={showForm ? () => setShowForm(false) : openCreate} className={primaryBtn}>
            {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {showForm ? tc('cancel') : t('new')}
          </button>
        )}
      </PageHeader>

      {migration && <MigrationBanner />}
      <ErrorBanner message={error} />
      <SuccessBanner message={success} />

      {showForm && !migration && (
        <form onSubmit={submit} className={`${cardCls} space-y-4`}>
          <h2 className="text-lg font-bold text-white">{editingId ? t('edit_title') : t('new_title')}</h2>
          {periods.length === 0 && <p className="text-amber-400 text-sm font-bold">{t('no_period')}</p>}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <label>
              <span className={labelCls}>{t('period')}</span>
              <select required value={form.periodId} onChange={e => setForm({ ...form, periodId: e.target.value })} className={`${inputCls} w-full`}>
                <option value="">—</option>
                {periods.map(p => <option key={p.id} value={p.id}>{p.name}{p.isClosed ? ` (${t('closed')})` : ''}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>{t('name')}</span>
              <input required maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('granularity')}</span>
              <select value={form.granularity} onChange={e => setForm({ ...form, granularity: e.target.value as BudgetGranularity })} className={`${inputCls} w-full`}>
                {BUDGET_GRANULARITIES.map(g => <option key={g} value={g}>{t(`granularities.${g}`)}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>{t('notes')}</span>
              <input maxLength={1000} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className={`${inputCls} w-full`} />
            </label>
          </div>
          <p className="text-xs text-zinc-500">{t('prefix_hint')}</p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                  <th className="text-start py-2 pe-2">{t('account_prefix')}</th>
                  <th className="text-start py-2 pe-2">{t('label')}</th>
                  {form.granularity === 'ANNUAL'
                    ? <th className="text-end py-2 pe-2">{t('annual_amount')}</th>
                    : Array.from({ length: 12 }, (_, m) => <th key={m} className="text-end py-2 pe-1 whitespace-nowrap">{monthLabel(formPeriod?.startDate, m + 1)}</th>)}
                  <th className="text-end py-2 pe-2">{t('total')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-t border-zinc-800/60">
                    <td className="py-2 pe-2"><input value={l.accountPrefix} inputMode="numeric" maxLength={10} placeholder="6061" onChange={e => setLine(i, { accountPrefix: e.target.value.replace(/\D/g, '') })} className={`${inputCls} w-24 font-mono`} /></td>
                    <td className="py-2 pe-2"><input value={l.label} maxLength={200} onChange={e => setLine(i, { label: e.target.value })} className={`${inputCls} w-full min-w-[140px]`} /></td>
                    {form.granularity === 'ANNUAL' ? (
                      <td className="py-2 pe-2 text-end"><input type="number" step="0.001" value={l.annual} onChange={e => setLine(i, { annual: e.target.value })} className={`${inputCls} w-36 text-end font-mono`} aria-label={t('annual_amount')} /></td>
                    ) : l.months.map((v, m) => (
                      <td key={m} className="py-2 pe-1"><input type="number" step="0.001" value={v} onChange={e => setMonthValue(i, m, e.target.value)} className={`${inputCls} w-24 px-2 text-end font-mono text-xs`} aria-label={monthLabel(formPeriod?.startDate, m + 1)} /></td>
                    ))}
                    <td className="py-2 pe-2 text-end font-mono text-zinc-300 whitespace-nowrap">{fmt(lineTotal(l))}</td>
                    <td className="py-2 whitespace-nowrap text-end">
                      {form.granularity === 'MONTHLY' && (
                        <button type="button" onClick={() => spreadAnnual(i)} className="px-2 text-[10px] font-bold text-teal-400 hover:text-teal-300" title={t('spread_hint')}>{t('spread')}</button>
                      )}
                      <button type="button" onClick={() => setLines(ls => (ls.length > 1 ? ls.filter((_, k) => k !== i) : [emptyLine()]))} className="p-1 text-zinc-500 hover:text-red-400" aria-label={tc('delete')}><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setLines(ls => [...ls, emptyLine()])} className={secondaryBtn}><Plus className="w-4 h-4" /> {t('add_line')}</button>
            <p className="text-xs font-bold text-zinc-400">{t('grand_total', { amount: fmt(grandTotal) })}</p>
          </div>
          <ErrorBanner message={formError} />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowForm(false)} className={secondaryBtn}>{tc('cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtn}><Save className="w-4 h-4" /> {saving ? tc('saving') : tc('save')}</button>
          </div>
        </form>
      )}

      {compareId && !migration && (
        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-center gap-3">
              <button onClick={() => { setCompareId(null); setComparison(null) }} className="p-2 hover:bg-zinc-800 rounded-xl text-zinc-400 hover:text-white" aria-label={tc('close')}>
                <ArrowLeft className="w-5 h-5 rtl:rotate-180" />
              </button>
              <div>
                <h2 className="text-lg font-bold text-white">{comparison ? t('compare_title', { name: comparison.budget.name, period: comparison.period.name }) : t('compare')}</h2>
                {comparison && <p className="text-xs text-zinc-500">{formatDay(comparison.period.startDate, locale)} → {formatDay(comparison.period.endDate, locale)}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label>
                <span className={labelCls}>{t('mode')}</span>
                <select value={mode} onChange={e => setMode(e.target.value as BudgetCompareMode)} className={inputCls}>
                  {COMPARE_MODES.map(m => <option key={m} value={m}>{t(`modes.${m}`)}</option>)}
                </select>
              </label>
              {mode !== 'YEAR' && (
                <label>
                  <span className={labelCls}>{t('month')}</span>
                  <select value={month} onChange={e => setMonth(Number(e.target.value))} className={inputCls}>
                    {Array.from({ length: 12 }, (_, m) => <option key={m} value={m + 1}>{monthLabel(comparison?.period.startDate, m + 1)}</option>)}
                  </select>
                </label>
              )}
              <button onClick={exportCsv} disabled={exporting || !comparison} className={secondaryBtn}><Download className="w-4 h-4" /> {exporting ? t('exporting') : t('export_csv')}</button>
            </div>
          </div>

          {comparing && !comparison ? <Spinner /> : comparison && (
            <>
              {comparison.prorated && <p className="text-xs text-amber-400">{t('prorated')}</p>}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                      <th className="text-start py-2 pe-3">{t('account_prefix')}</th>
                      <th className="text-start py-2 pe-3">{t('nature')}</th>
                      <th className="text-end py-2 pe-3">{t('budget')}</th>
                      <th className="text-end py-2 pe-3">{t('actual')}</th>
                      <th className="text-end py-2 pe-3">{t('variance')}</th>
                      <th className="text-end py-2 pe-3">{t('variance_pct')}</th>
                      <th className="text-end py-2">{t('realization')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.rows.map(r => (
                      <tr key={r.accountPrefix} className="border-t border-zinc-800/60">
                        <td className="py-2 pe-3"><span className="font-mono text-white">{r.accountPrefix}</span>{r.label && <span className="ms-2 text-zinc-400">{r.label}</span>}</td>
                        <td className="py-2 pe-3 text-xs text-zinc-400">{t(`natures.${r.nature}`)}</td>
                        <td className="py-2 pe-3 text-end font-mono text-zinc-300">{fmt(r.budget)}</td>
                        <td className="py-2 pe-3 text-end font-mono text-white">{fmt(r.actual)}</td>
                        <td className={`py-2 pe-3 text-end font-mono font-bold ${tone(r.favorable)}`}>{fmt(r.variance)}</td>
                        <td className={`py-2 pe-3 text-end font-mono ${tone(r.favorable)}`}>{pct(r.variancePct)}</td>
                        <td className="py-2 text-end">
                          <div className="flex items-center justify-end gap-2">
                            <div className="w-20 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                              <div className={`h-full ${r.favorable === false ? 'bg-red-500' : 'bg-teal-500'}`} style={{ width: `${Math.min(100, Math.max(0, r.realizationPct ?? 0))}%` }} />
                            </div>
                            <span className="font-mono text-xs text-zinc-300 w-14 text-end">{pct(r.realizationPct)}</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="font-mono font-bold">
                    {(['charges', 'produits', 'resultat'] as const).map(k => (
                      <tr key={k} className="border-t border-zinc-700">
                        <td colSpan={2} className="py-2 pe-3 text-zinc-300 font-sans">{t(`totals.${k}`)}</td>
                        <td className="py-2 pe-3 text-end text-zinc-300">{fmt(comparison.totals[k].budget)}</td>
                        <td className="py-2 pe-3 text-end text-white">{fmt(comparison.totals[k].actual)}</td>
                        <td className="py-2 pe-3 text-end text-zinc-200">{fmt(comparison.totals[k].variance)}</td>
                        <td colSpan={2} />
                      </tr>
                    ))}
                  </tfoot>
                </table>
              </div>
              <p className="text-xs text-zinc-600">{t('actual_hint')}</p>
            </>
          )}
        </div>
      )}

      {!migration && (
        <div className={cardCls}>
          {loading ? <Spinner /> : budgets.length === 0 ? (
            <div className="text-center py-12">
              <Target className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
              <h3 className="text-white font-medium">{t('empty_title')}</h3>
              <p className="text-zinc-500 text-sm mt-1">{t('empty_desc')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {budgets.map(b => (
                <div key={b.id} className={`flex flex-wrap items-center justify-between gap-4 p-4 bg-zinc-950 border rounded-2xl ${compareId === b.id ? 'border-teal-500/40' : 'border-zinc-800'}`}>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-white font-bold">{b.name}</h3>
                      <span className="px-2 py-0.5 text-[10px] font-black rounded-md bg-teal-500/10 text-teal-400 border border-teal-500/20">{b.period?.name}</span>
                      <span className="px-2 py-0.5 text-[10px] font-black uppercase tracking-widest rounded-md bg-zinc-800 text-zinc-400 border border-zinc-700">{t(`granularities.${b.granularity}`)}</span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">{t('summary', { count: b.accountCount, total: fmt(b.total) })}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={() => { setShowForm(false); setComparison(null); setCompareId(b.id) }} className={primaryBtn}><BarChart3 className="w-4 h-4" /> {t('compare')}</button>
                    <button onClick={() => openEdit(b.id)} className={secondaryBtn} aria-label={tc('edit')}><Pencil className="w-4 h-4" /></button>
                    {confirmDelete === b.id ? (
                      <span className="flex items-center gap-2">
                        <button onClick={() => remove(b.id)} className="px-3 py-2 text-xs font-bold rounded-xl bg-red-600 hover:bg-red-500 text-white">{tc('confirm_delete')}</button>
                        <button onClick={() => setConfirmDelete(null)} className="p-1 text-zinc-500 hover:text-white" aria-label={tc('cancel')}><X className="w-4 h-4" /></button>
                      </span>
                    ) : (
                      <button onClick={() => setConfirmDelete(b.id)} className={secondaryBtn} aria-label={tc('delete')}><Trash2 className="w-4 h-4" /></button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
