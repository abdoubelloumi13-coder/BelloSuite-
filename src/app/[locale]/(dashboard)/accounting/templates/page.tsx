'use client'

/**
 * Modèles de saisie (écritures types) : liste, création / édition, « Utiliser ce modèle »
 * (fenêtre date / montant de base / lignes modifiables → écriture brouillon via /apply).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { LayoutTemplate, Plus, Trash2, Pencil, Play, X, Save, CheckCircle2, AlertTriangle } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useSession } from '@/hooks/useSession'
import {
  TEMPLATE_AMOUNT_TYPES, TEMPLATE_CATEGORIES, TEMPLATE_SIDES, expandTemplate, templateNeedsBase, validateTemplateLines,
  type TemplateAmountType, type TemplateCategory, type TemplateSide,
} from '@/lib/entry-templates'
import {
  apiJson, asArray, cardCls, ErrorBanner, inputCls, labelCls, localToday, MigrationBanner, moneyFormatter, PageHeader,
  primaryBtn, secondaryBtn, Spinner, SuccessBanner,
} from '@/components/accounting/plus/shared'

interface Journal { id: string; code: string; name: string }
interface Account { id: string; accountNumber: string; name: string }
interface TemplateLine {
  id?: string
  accountId: string
  label: string | null
  side: TemplateSide
  amountType: TemplateAmountType
  amount: number | null
  percent: number | null
  account?: Account
}
interface Template {
  id: string
  name: string
  category: TemplateCategory
  journalId: string
  journal: Journal
  description: string
  reference: string | null
  isActive: boolean
  lines: TemplateLine[]
  _count?: { recurrences: number }
}
interface FormLine { accountId: string; label: string; side: TemplateSide; amountType: TemplateAmountType; amount: string; percent: string }
interface ApplyLine { accountId: string; debit: string; credit: string; description: string }

const emptyLine = (side: TemplateSide = 'DEBIT'): FormLine => ({ accountId: '', label: '', side, amountType: 'FIXED', amount: '', percent: '' })
const emptyForm = () => ({ name: '', category: 'OTHER' as TemplateCategory, journalId: '', description: '', reference: '', isActive: true })
const r3 = (n: number) => Math.round(n * 1000) / 1000

export default function EntryTemplatesPage() {
  const t = useTranslations('AccountingPlus.templates')
  const tc = useTranslations('AccountingPlus.common')
  const locale = useLocale()
  const fmt = moneyFormatter(locale)
  const { tenantId } = useSession()

  const [templates, setTemplates] = useState<Template[]>([])
  const [journals, setJournals] = useState<Journal[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [migration, setMigration] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Formulaire création / édition
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyForm())
  const [lines, setLines] = useState<FormLine[]>([emptyLine('DEBIT'), emptyLine('CREDIT')])
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  // Fenêtre « Utiliser ce modèle »
  const [using, setUsing] = useState<Template | null>(null)
  const [applyForm, setApplyForm] = useState({ date: localToday(), baseAmount: '', description: '', reference: '' })
  const [applyLines, setApplyLines] = useState<ApplyLine[]>([])
  const [applyError, setApplyError] = useState('')
  const [applying, setApplying] = useState(false)

  const accountLabel = useCallback((id: string) => {
    const a = accounts.find(x => x.id === id)
    return a ? `${a.accountNumber} — ${a.name}` : '—'
  }, [accounts])

  const load = useCallback(async () => {
    if (!tenantId) return
    setLoading(true)
    const res = await apiJson<Template[]>(`/api/accounting/entry-templates?tenantId=${encodeURIComponent(tenantId)}`, undefined, tc('load_error'))
    setMigration(res.migration)
    if (res.ok) { setTemplates(asArray<Template>(res.data)); setError('') } else if (!res.migration) setError(res.error)
    setLoading(false)
  }, [tenantId, tc])

  useEffect(() => {
    if (!tenantId) return
    const q = `tenantId=${encodeURIComponent(tenantId)}`
    const get = (url: string) => fetch(url).then(r => (r.ok ? r.json() : [])).catch(() => [])
    Promise.all([get(`/api/accounting/journals?${q}`), get(`/api/accounting/accounts?${q}`)]).then(([j, a]) => {
      setJournals(asArray<Journal>(j))
      setAccounts(asArray<Account>(a).sort((x, y) => x.accountNumber.localeCompare(y.accountNumber)))
    })
    const id = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(id)
  }, [tenantId, load])

  // ─── Création / édition ───────────────────────────────────────────────────
  const openCreate = () => {
    setEditingId(null)
    setForm({ ...emptyForm(), journalId: journals[0]?.id ?? '' })
    setLines([emptyLine('DEBIT'), emptyLine('CREDIT')])
    setFormError('')
    setShowForm(true)
  }

  const openEdit = (tpl: Template) => {
    setEditingId(tpl.id)
    setForm({ name: tpl.name, category: tpl.category, journalId: tpl.journalId, description: tpl.description, reference: tpl.reference ?? '', isActive: tpl.isActive })
    setLines(tpl.lines.map(l => ({
      accountId: l.accountId, label: l.label ?? '', side: l.side, amountType: l.amountType,
      amount: l.amount === null ? '' : String(l.amount), percent: l.percent === null ? '' : String(l.percent),
    })))
    setFormError('')
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const setLine = (i: number, patch: Partial<FormLine>) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))
  const moveLine = (i: number, dir: -1 | 1) => setLines(ls => {
    const j = i + dir
    if (j < 0 || j >= ls.length) return ls
    const copy = [...ls]
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
    return copy
  })

  const lineInputs = useMemo(() => lines.map(l => ({
    accountId: l.accountId, label: l.label, side: l.side, amountType: l.amountType,
    amount: l.amountType === 'FIXED' ? l.amount : null, percent: l.amountType === 'PERCENT' ? l.percent : null,
  })), [lines])
  const preview = useMemo(() => expandTemplate(lineInputs, { baseAmount: 1000 }), [lineInputs])

  const submitForm = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    const err = validateTemplateLines(lineInputs)
    if (err) { setFormError(err); return }
    setSaving(true)
    const res = await apiJson<Template>(editingId ? `/api/accounting/entry-templates/${editingId}` : '/api/accounting/entry-templates', {
      method: editingId ? 'PUT' : 'POST',
      json: { ...form, tenantId, lines: lineInputs.map(l => ({ ...l, amount: l.amount === '' ? null : l.amount, percent: l.percent === '' ? null : l.percent })) },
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
    const res = await apiJson(`/api/accounting/entry-templates/${id}`, { method: 'DELETE' }, tc('delete_error'))
    if (!res.ok) { setError(res.error); return }
    setSuccess(t('deleted'))
    void load()
  }

  // ─── « Utiliser ce modèle » ───────────────────────────────────────────────
  const computeApplyLines = (tpl: Template, base: string): ApplyLine[] => {
    const exp = expandTemplate(tpl.lines.map(l => ({ ...l, label: l.label })), { baseAmount: base === '' ? null : base })
    return exp.lines.map(l => ({ accountId: l.accountId, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '', description: l.description ?? '' }))
  }

  const openUse = (tpl: Template) => {
    setUsing(tpl)
    setApplyForm({ date: localToday(), baseAmount: '', description: tpl.description, reference: tpl.reference ?? '' })
    setApplyLines(computeApplyLines(tpl, ''))
    setApplyError('')
  }

  const changeBase = (v: string) => {
    setApplyForm(f => ({ ...f, baseAmount: v }))
    if (using) setApplyLines(computeApplyLines(using, v))
  }

  const setApplyLine = (i: number, patch: Partial<ApplyLine>) => setApplyLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)))

  const applyTotals = useMemo(() => {
    const d = r3(applyLines.reduce((s, l) => s + (Number(l.debit) || 0), 0))
    const c = r3(applyLines.reduce((s, l) => s + (Number(l.credit) || 0), 0))
    return { d, c, diff: r3(d - c), balanced: d > 0 && Math.abs(d - c) < 0.001 }
  }, [applyLines])

  const needsBase = using ? templateNeedsBase(using.lines) : false

  const submitApply = async () => {
    if (!using) return
    setApplyError('')
    if (needsBase && applyForm.baseAmount === '') { setApplyError(t('base_required')); return }
    if (!applyTotals.balanced) { setApplyError(t('unbalanced', { diff: fmt(applyTotals.diff) })); return }
    setApplying(true)
    const res = await apiJson<{ entryNumber: string }>(`/api/accounting/entry-templates/${using.id}/apply`, {
      method: 'POST',
      json: {
        tenantId,
        date: applyForm.date,
        baseAmount: applyForm.baseAmount === '' ? null : applyForm.baseAmount,
        description: applyForm.description,
        reference: applyForm.reference,
        lines: applyLines
          .map(l => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description || null }))
          .filter(l => l.debit !== 0 || l.credit !== 0),
      },
    }, tc('save_error'))
    setApplying(false)
    if (res.migration) { setUsing(null); setMigration(true); return }
    if (!res.ok) { setApplyError(res.error); return }
    setUsing(null)
    setSuccess(t('applied', { number: res.data?.entryNumber ?? '' }))
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader icon={LayoutTemplate} title={t('title')} subtitle={t('subtitle')}>
        {!migration && (
          <button onClick={showForm ? () => setShowForm(false) : openCreate} className={primaryBtn}>
            {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {showForm ? tc('cancel') : t('new')}
          </button>
        )}
      </PageHeader>

      {migration && <MigrationBanner />}
      <ErrorBanner message={error} />
      {success && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1"><SuccessBanner message={success} /></div>
          <Link href="/accounting/entries" className="text-sm font-bold text-teal-400 hover:text-teal-300 whitespace-nowrap">{t('go_entries')}</Link>
        </div>
      )}

      {showForm && !migration && (
        <form onSubmit={submitForm} className={`${cardCls} space-y-4`}>
          <h2 className="text-lg font-bold text-white">{editingId ? t('edit_title') : t('new_title')}</h2>
          {journals.length === 0 && <p className="text-amber-400 text-sm font-bold">{t('no_journal')}</p>}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label>
              <span className={labelCls}>{t('name')}</span>
              <input required maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('category')}</span>
              <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value as TemplateCategory })} className={`${inputCls} w-full`}>
                {TEMPLATE_CATEGORIES.map(c => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>{t('journal')}</span>
              <select required value={form.journalId} onChange={e => setForm({ ...form, journalId: e.target.value })} className={`${inputCls} w-full`}>
                <option value="">—</option>
                {journals.map(j => <option key={j.id} value={j.id}>{j.code} — {j.name}</option>)}
              </select>
            </label>
            <label className="md:col-span-2">
              <span className={labelCls}>{t('description')}</span>
              <input required maxLength={300} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('reference')}</span>
              <input value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} className={`${inputCls} w-full`} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} className="accent-teal-500" />
            {t('active')}
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">{t('lines')}</h3>
              <p className="text-xs text-zinc-500">{t('amount_types_hint')}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                    <th className="text-start py-2 pe-2">{t('account')}</th>
                    <th className="text-start py-2 pe-2">{t('label')}</th>
                    <th className="text-start py-2 pe-2">{t('side')}</th>
                    <th className="text-start py-2 pe-2">{t('amount_type')}</th>
                    <th className="text-end py-2 pe-2">{t('value')}</th>
                    <th className="text-end py-2 pe-2">{t('preview_1000')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const p = preview.lines[i]
                    return (
                      <tr key={i} className="border-t border-zinc-800/60">
                        <td className="py-2 pe-2 min-w-[220px]">
                          <select required value={l.accountId} onChange={e => setLine(i, { accountId: e.target.value })} className={`${inputCls} w-full`}>
                            <option value="">—</option>
                            {accounts.map(a => <option key={a.id} value={a.id}>{a.accountNumber} — {a.name}</option>)}
                          </select>
                        </td>
                        <td className="py-2 pe-2"><input value={l.label} onChange={e => setLine(i, { label: e.target.value })} className={`${inputCls} w-full min-w-[140px]`} /></td>
                        <td className="py-2 pe-2">
                          <select value={l.side} onChange={e => setLine(i, { side: e.target.value as TemplateSide })} className={inputCls}>
                            {TEMPLATE_SIDES.map(s => <option key={s} value={s}>{t(`sides.${s}`)}</option>)}
                          </select>
                        </td>
                        <td className="py-2 pe-2">
                          <select value={l.amountType} onChange={e => setLine(i, { amountType: e.target.value as TemplateAmountType })} className={inputCls}>
                            {TEMPLATE_AMOUNT_TYPES.map(a => <option key={a} value={a}>{t(`amount_types.${a}`)}</option>)}
                          </select>
                        </td>
                        <td className="py-2 pe-2 text-end">
                          {l.amountType === 'FIXED' && (
                            <input type="number" step="0.001" min="0" value={l.amount} onChange={e => setLine(i, { amount: e.target.value })} className={`${inputCls} w-32 text-end font-mono`} aria-label={t('amount')} />
                          )}
                          {l.amountType === 'PERCENT' && (
                            <span className="inline-flex items-center gap-1">
                              <input type="number" step="0.001" min="0" max="1000" value={l.percent} onChange={e => setLine(i, { percent: e.target.value })} className={`${inputCls} w-24 text-end font-mono`} aria-label={t('percent')} />
                              <span className="text-zinc-500">%</span>
                            </span>
                          )}
                          {(l.amountType === 'BALANCE' || l.amountType === 'INPUT') && <span className="text-xs text-zinc-500">{t(`amount_types_short.${l.amountType}`)}</span>}
                        </td>
                        <td className="py-2 pe-2 text-end font-mono text-xs text-zinc-400">{p ? fmt(p.debit || p.credit) : ''}</td>
                        <td className="py-2 whitespace-nowrap text-end">
                          <button type="button" onClick={() => moveLine(i, -1)} disabled={i === 0} className="px-1 text-zinc-500 hover:text-white disabled:opacity-30" aria-label={t('move_up')}>↑</button>
                          <button type="button" onClick={() => moveLine(i, 1)} disabled={i === lines.length - 1} className="px-1 text-zinc-500 hover:text-white disabled:opacity-30" aria-label={t('move_down')}>↓</button>
                          <button type="button" onClick={() => setLines(ls => ls.filter((_, k) => k !== i))} disabled={lines.length <= 2} className="p-1 text-zinc-500 hover:text-red-400 disabled:opacity-30" aria-label={tc('delete')}><Trash2 className="w-4 h-4" /></button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => setLines(ls => [...ls, emptyLine(ls.length % 2 ? 'CREDIT' : 'DEBIT')])} className={secondaryBtn}>
                <Plus className="w-4 h-4" /> {t('add_line')}
              </button>
              <p className={`text-xs font-bold ${preview.balanced ? 'text-emerald-400' : 'text-amber-400'}`}>
                {t('preview_totals', { debit: fmt(preview.totalDebit), credit: fmt(preview.totalCredit) })}
              </p>
            </div>
          </div>

          <ErrorBanner message={formError} />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowForm(false)} className={secondaryBtn}>{tc('cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtn}><Save className="w-4 h-4" /> {saving ? tc('saving') : tc('save')}</button>
          </div>
        </form>
      )}

      {!migration && (
        <div className={cardCls}>
          {loading ? <Spinner /> : templates.length === 0 ? (
            <div className="text-center py-12">
              <LayoutTemplate className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
              <h3 className="text-white font-medium">{t('empty_title')}</h3>
              <p className="text-zinc-500 text-sm mt-1">{t('empty_desc')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {templates.map(tpl => (
                <div key={tpl.id} className={`flex flex-wrap items-center justify-between gap-4 p-4 bg-zinc-950 border border-zinc-800 rounded-2xl ${tpl.isActive ? '' : 'opacity-60'}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-white font-bold">{tpl.name}</h3>
                      <span className="px-2 py-0.5 text-[10px] font-black uppercase tracking-widest rounded-md bg-zinc-800 text-zinc-400 border border-zinc-700">{t(`categories.${tpl.category}`)}</span>
                      <span className="px-2 py-0.5 text-[10px] font-black rounded-md bg-teal-500/10 text-teal-400 border border-teal-500/20">{tpl.journal?.code}</span>
                      {!tpl.isActive && <span className="text-[10px] font-black uppercase text-zinc-500">{t('inactive')}</span>}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1 truncate">{tpl.description}</p>
                    <p className="text-xs text-zinc-600 mt-1">
                      {t('line_summary', { count: tpl.lines.length })}
                      {tpl._count?.recurrences ? ` · ${t('used_by_recurring', { count: tpl._count.recurrences })}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={() => openUse(tpl)} disabled={!tpl.isActive} className={primaryBtn}><Play className="w-4 h-4 rtl:rotate-180" /> {t('use')}</button>
                    <button onClick={() => openEdit(tpl)} className={secondaryBtn} aria-label={tc('edit')}><Pencil className="w-4 h-4" /></button>
                    {confirmDelete === tpl.id ? (
                      <span className="flex items-center gap-2">
                        <button onClick={() => remove(tpl.id)} className="px-3 py-2 text-xs font-bold rounded-xl bg-red-600 hover:bg-red-500 text-white">{tc('confirm_delete')}</button>
                        <button onClick={() => setConfirmDelete(null)} className="p-1 text-zinc-500 hover:text-white" aria-label={tc('cancel')}><X className="w-4 h-4" /></button>
                      </span>
                    ) : (
                      <button onClick={() => setConfirmDelete(tpl.id)} className={secondaryBtn} aria-label={tc('delete')}><Trash2 className="w-4 h-4" /></button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {using && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-white">{t('use_title', { name: using.name })}</h2>
                <p className="text-xs text-zinc-500 mt-1">{t('use_hint', { journal: using.journal?.code ?? '' })}</p>
              </div>
              <button onClick={() => setUsing(null)} className="text-zinc-500 hover:text-white" aria-label={tc('cancel')}><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <label>
                <span className={labelCls}>{t('date')}</span>
                <input type="date" required value={applyForm.date} onChange={e => setApplyForm({ ...applyForm, date: e.target.value })} className={`${inputCls} w-full`} />
              </label>
              <label>
                <span className={labelCls}>{t('base_amount')}{needsBase ? ' *' : ''}</span>
                <input type="number" step="0.001" min="0" value={applyForm.baseAmount} onChange={e => changeBase(e.target.value)} disabled={!needsBase} placeholder={needsBase ? t('base_placeholder') : '—'} className={`${inputCls} w-full text-end font-mono disabled:opacity-50`} />
              </label>
              <label className="md:col-span-2">
                <span className={labelCls}>{t('description')}</span>
                <input value={applyForm.description} onChange={e => setApplyForm({ ...applyForm, description: e.target.value })} className={`${inputCls} w-full`} />
              </label>
              <label className="md:col-span-2">
                <span className={labelCls}>{t('reference')}</span>
                <input value={applyForm.reference} onChange={e => setApplyForm({ ...applyForm, reference: e.target.value })} className={`${inputCls} w-full`} />
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                    <th className="text-start py-2 pe-2">{t('account')}</th>
                    <th className="text-start py-2 pe-2">{t('label')}</th>
                    <th className="text-end py-2 pe-2">{t('debit')}</th>
                    <th className="text-end py-2">{t('credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {applyLines.map((l, i) => (
                    <tr key={i} className="border-t border-zinc-800/60">
                      <td className="py-2 pe-2 text-zinc-300 text-xs">{accountLabel(l.accountId) !== '—' ? accountLabel(l.accountId) : (using.lines[i]?.account ? `${using.lines[i].account!.accountNumber} — ${using.lines[i].account!.name}` : '—')}</td>
                      <td className="py-2 pe-2"><input value={l.description} onChange={e => setApplyLine(i, { description: e.target.value })} className={`${inputCls} w-full min-w-[140px]`} /></td>
                      <td className="py-2 pe-2 text-end"><input type="number" step="0.001" min="0" value={l.debit} onChange={e => setApplyLine(i, { debit: e.target.value })} className={`${inputCls} w-32 text-end font-mono`} aria-label={t('debit')} /></td>
                      <td className="py-2 text-end"><input type="number" step="0.001" min="0" value={l.credit} onChange={e => setApplyLine(i, { credit: e.target.value })} className={`${inputCls} w-32 text-end font-mono`} aria-label={t('credit')} /></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-zinc-700 font-mono font-bold">
                    <td colSpan={2} className="py-2 text-xs text-zinc-400">{t('totals')}</td>
                    <td className="py-2 pe-2 text-end text-white">{fmt(applyTotals.d)}</td>
                    <td className="py-2 text-end text-white">{fmt(applyTotals.c)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className={`flex items-center gap-2 text-xs font-bold ${applyTotals.balanced ? 'text-emerald-400' : 'text-amber-400'}`}>
              {applyTotals.balanced ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              {applyTotals.balanced ? t('balanced') : t('unbalanced', { diff: fmt(applyTotals.diff) })}
            </p>
            <ErrorBanner message={applyError} />
            <div className="flex justify-end gap-3">
              <button onClick={() => setUsing(null)} className={secondaryBtn}>{tc('cancel')}</button>
              <button onClick={submitApply} disabled={applying || !applyTotals.balanced} className={primaryBtn}>
                <Save className="w-4 h-4" /> {applying ? tc('saving') : t('create_draft')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
