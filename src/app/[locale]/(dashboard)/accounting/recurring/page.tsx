'use client'

/**
 * Écritures récurrentes : un modèle de saisie + une périodicité. CRUD et « Générer les échéances dues »
 * (asOf = date locale du navigateur) : chaque échéance non générée devient une écriture brouillon.
 */
import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Repeat, Plus, X, Save, Pencil, Trash2, Zap, Power } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useSession } from '@/hooks/useSession'
import { RECURRING_FREQUENCIES, type RecurringFrequency } from '@/lib/recurring-entries'
import {
  apiJson, asArray, cardCls, ErrorBanner, formatDay, inputCls, isoDay, labelCls, localToday, MigrationBanner, moneyFormatter,
  PageHeader, primaryBtn, secondaryBtn, Spinner, SuccessBanner,
} from '@/components/accounting/plus/shared'

interface TemplateOpt { id: string; name: string; isActive: boolean; journal?: { code: string }; lines: { amountType: string }[] }
interface Recurring {
  id: string
  templateId: string
  name: string
  frequency: RecurringFrequency
  startDate: string
  endDate: string | null
  baseAmount: number | null
  isActive: boolean
  lastGeneratedAt: string | null
  nextDueDate: string | null
  dueCount: number
  generatedCount: number
  template: { id: string; name: string; journal?: { code: string } }
}
interface Report {
  created: { recurringId: string; name: string; dueDate: string; entryId: string; entryNumber: string }[]
  skipped: number
  errors: { recurringId: string; name: string; dueDate: string; error: string }[]
}

const emptyForm = () => ({ templateId: '', name: '', frequency: 'MONTHLY' as RecurringFrequency, startDate: localToday(), endDate: '', baseAmount: '', isActive: true })

export default function RecurringEntriesPage() {
  const t = useTranslations('AccountingPlus.recurring')
  const tc = useTranslations('AccountingPlus.common')
  const locale = useLocale()
  const fmt = moneyFormatter(locale)
  const { tenantId } = useSession()

  const [rows, setRows] = useState<Recurring[]>([])
  const [templates, setTemplates] = useState<TemplateOpt[]>([])
  const [loading, setLoading] = useState(true)
  const [migration, setMigration] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm())
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const [asOf, setAsOf] = useState(localToday())
  const [generating, setGenerating] = useState<string | null>(null)
  const [report, setReport] = useState<Report | null>(null)

  const load = useCallback(async () => {
    if (!tenantId) return
    setLoading(true)
    const q = `tenantId=${encodeURIComponent(tenantId)}`
    const [r, tp] = await Promise.all([
      apiJson<Recurring[]>(`/api/accounting/recurring-entries?${q}`, undefined, tc('load_error')),
      apiJson<TemplateOpt[]>(`/api/accounting/entry-templates?${q}`, undefined, tc('load_error')),
    ])
    setMigration(r.migration || tp.migration)
    if (r.ok) { setRows(asArray<Recurring>(r.data)); setError('') } else if (!r.migration) setError(r.error)
    if (tp.ok) setTemplates(asArray<TemplateOpt>(tp.data))
    setLoading(false)
  }, [tenantId, tc])

  useEffect(() => {
    const id = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(id)
  }, [load])

  const selectedTemplate = templates.find(x => x.id === form.templateId)
  const needsBase = !!selectedTemplate?.lines.some(l => l.amountType === 'PERCENT')
  const hasInput = !!selectedTemplate?.lines.some(l => l.amountType === 'INPUT')

  const openCreate = () => {
    setEditingId(null)
    setForm(emptyForm())
    setFormError('')
    setShowForm(true)
  }

  const openEdit = (r: Recurring) => {
    setEditingId(r.id)
    setForm({
      templateId: r.templateId, name: r.name, frequency: r.frequency, startDate: isoDay(r.startDate), endDate: isoDay(r.endDate),
      baseAmount: r.baseAmount === null ? '' : String(r.baseAmount), isActive: r.isActive,
    })
    setFormError('')
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError('')
    if (hasInput) { setFormError(t('input_not_allowed')); return }
    if (needsBase && form.baseAmount === '') { setFormError(t('base_required')); return }
    if (form.endDate && form.endDate < form.startDate) { setFormError(t('end_before_start')); return }
    setSaving(true)
    const res = await apiJson(editingId ? `/api/accounting/recurring-entries/${editingId}` : '/api/accounting/recurring-entries', {
      method: editingId ? 'PUT' : 'POST',
      json: { ...form, tenantId, endDate: form.endDate || null, baseAmount: form.baseAmount === '' ? null : form.baseAmount },
    }, tc('save_error'))
    setSaving(false)
    if (res.migration) { setMigration(true); return }
    if (!res.ok) { setFormError(res.error); return }
    setShowForm(false)
    setSuccess(editingId ? t('updated') : t('created'))
    void load()
  }

  const toggleActive = async (r: Recurring) => {
    const res = await apiJson(`/api/accounting/recurring-entries/${r.id}`, { method: 'PUT', json: { isActive: !r.isActive } }, tc('save_error'))
    if (!res.ok) { setError(res.error); return }
    void load()
  }

  const remove = async (id: string) => {
    setConfirmDelete(null)
    const res = await apiJson(`/api/accounting/recurring-entries/${id}`, { method: 'DELETE' }, tc('delete_error'))
    if (!res.ok) { setError(res.error); return }
    setSuccess(t('deleted'))
    void load()
  }

  const generate = async (recurringId?: string) => {
    setGenerating(recurringId ?? 'all')
    setError('')
    setSuccess('')
    const res = await apiJson<Report>('/api/accounting/recurring-entries/generate', { method: 'POST', json: { tenantId, asOf, recurringId } }, t('generate_error'))
    setGenerating(null)
    if (res.migration) { setMigration(true); return }
    if (!res.ok) { setError(res.error); return }
    setReport(res.data)
    void load()
  }

  const totalDue = rows.reduce((s, r) => s + (r.isActive ? r.dueCount : 0), 0)

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader icon={Repeat} title={t('title')} subtitle={t('subtitle')}>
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

      {!migration && (
        <div className={`${cardCls} flex flex-wrap items-end gap-4`}>
          <label>
            <span className={labelCls}>{t('as_of')}</span>
            <input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} className={inputCls} />
          </label>
          <button onClick={() => generate()} disabled={!!generating || !asOf} className={primaryBtn}>
            <Zap className="w-4 h-4" /> {generating === 'all' ? t('generating') : t('generate_all')}
          </button>
          <p className="text-xs text-zinc-500 flex-1 min-w-[200px]">{t('generate_hint', { count: totalDue })}</p>
        </div>
      )}

      {report && (
        <div className={`${cardCls} space-y-3`}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">{t('report_title')}</h2>
            <button onClick={() => setReport(null)} className="text-zinc-500 hover:text-white" aria-label={tc('close')}><X className="w-4 h-4" /></button>
          </div>
          <p className="text-sm text-zinc-300">{t('report_summary', { created: report.created.length, skipped: report.skipped, errors: report.errors.length })}</p>
          {report.created.length > 0 && (
            <ul className="text-xs text-emerald-400 space-y-1 ps-4 list-disc">
              {report.created.map(c => <li key={`${c.recurringId}-${c.dueDate}`}>{c.name} — {formatDay(c.dueDate, locale)} → {c.entryNumber}</li>)}
            </ul>
          )}
          {report.errors.length > 0 && (
            <ul className="text-xs text-red-400 space-y-1 ps-4 list-disc">
              {report.errors.map(c => <li key={`${c.recurringId}-${c.dueDate}`}>{c.name} — {formatDay(c.dueDate, locale)} : {c.error}</li>)}
            </ul>
          )}
          {report.created.length > 0 && <Link href="/accounting/entries" className="inline-block text-sm font-bold text-teal-400 hover:text-teal-300">{t('go_entries')}</Link>}
        </div>
      )}

      {showForm && !migration && (
        <form onSubmit={submit} className={`${cardCls} space-y-4`}>
          <h2 className="text-lg font-bold text-white">{editingId ? t('edit_title') : t('new_title')}</h2>
          {templates.length === 0 && (
            <p className="text-amber-400 text-sm font-bold">
              {t('no_template')} <Link href="/accounting/templates" className="underline">{t('go_templates')}</Link>
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label>
              <span className={labelCls}>{t('template')}</span>
              <select required value={form.templateId} onChange={e => {
                const tpl = templates.find(x => x.id === e.target.value)
                setForm(f => ({ ...f, templateId: e.target.value, name: f.name || tpl?.name || '' }))
              }} className={`${inputCls} w-full`}>
                <option value="">—</option>
                {templates.filter(x => x.isActive || x.id === form.templateId).map(x => <option key={x.id} value={x.id}>{x.name}{x.journal ? ` (${x.journal.code})` : ''}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>{t('name')}</span>
              <input required maxLength={120} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('frequency')}</span>
              <select value={form.frequency} onChange={e => setForm({ ...form, frequency: e.target.value as RecurringFrequency })} className={`${inputCls} w-full`}>
                {RECURRING_FREQUENCIES.map(f => <option key={f} value={f}>{t(`frequencies.${f}`)}</option>)}
              </select>
            </label>
            <label>
              <span className={labelCls}>{t('start_date')}</span>
              <input type="date" required value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('end_date')}</span>
              <input type="date" value={form.endDate} min={form.startDate} onChange={e => setForm({ ...form, endDate: e.target.value })} className={`${inputCls} w-full`} />
            </label>
            <label>
              <span className={labelCls}>{t('base_amount')}{needsBase ? ' *' : ''}</span>
              <input type="number" step="0.001" min="0" value={form.baseAmount} disabled={!needsBase} onChange={e => setForm({ ...form, baseAmount: e.target.value })} className={`${inputCls} w-full text-end font-mono disabled:opacity-50`} />
            </label>
          </div>
          <p className="text-xs text-zinc-500">{t('anchor_hint')}</p>
          {hasInput && <p className="text-xs font-bold text-amber-400">{t('input_not_allowed')}</p>}
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} className="accent-teal-500" />
            {t('active')}
          </label>
          <ErrorBanner message={formError} />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowForm(false)} className={secondaryBtn}>{tc('cancel')}</button>
            <button type="submit" disabled={saving} className={primaryBtn}><Save className="w-4 h-4" /> {saving ? tc('saving') : tc('save')}</button>
          </div>
        </form>
      )}

      {!migration && (
        <div className={`${cardCls} overflow-x-auto`}>
          {loading ? <Spinner /> : rows.length === 0 ? (
            <div className="text-center py-12">
              <Repeat className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
              <h3 className="text-white font-medium">{t('empty_title')}</h3>
              <p className="text-zinc-500 text-sm mt-1">{t('empty_desc')}</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                  <th className="text-start py-2 pe-3">{t('name')}</th>
                  <th className="text-start py-2 pe-3">{t('frequency')}</th>
                  <th className="text-start py-2 pe-3">{t('period')}</th>
                  <th className="text-end py-2 pe-3">{t('base_amount')}</th>
                  <th className="text-start py-2 pe-3">{t('next_due')}</th>
                  <th className="text-end py-2 pe-3">{t('due')}</th>
                  <th className="text-end py-2 pe-3">{t('generated')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className={`border-t border-zinc-800/60 ${r.isActive ? '' : 'opacity-60'}`}>
                    <td className="py-3 pe-3">
                      <p className="text-white font-bold">{r.name}</p>
                      <p className="text-xs text-zinc-500">{r.template?.name}{r.template?.journal ? ` · ${r.template.journal.code}` : ''}</p>
                    </td>
                    <td className="py-3 pe-3 text-zinc-300">{t(`frequencies.${r.frequency}`)}</td>
                    <td className="py-3 pe-3 text-xs text-zinc-400">{formatDay(r.startDate, locale)} → {r.endDate ? formatDay(r.endDate, locale) : t('no_end')}</td>
                    <td className="py-3 pe-3 text-end font-mono text-zinc-300">{r.baseAmount === null ? '—' : fmt(r.baseAmount)}</td>
                    <td className="py-3 pe-3 text-zinc-300">{r.nextDueDate ? formatDay(r.nextDueDate, locale) : t('finished')}</td>
                    <td className="py-3 pe-3 text-end">
                      {r.dueCount > 0
                        ? <span className="px-2 py-0.5 rounded-md text-xs font-black bg-amber-500/10 text-amber-400 border border-amber-500/20">{r.dueCount}</span>
                        : <span className="text-zinc-600">0</span>}
                    </td>
                    <td className="py-3 pe-3 text-end text-zinc-400">{r.generatedCount}</td>
                    <td className="py-3 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => generate(r.id)} disabled={!r.isActive || r.dueCount === 0 || !!generating} title={t('generate_one')} className="p-2 rounded-lg text-teal-400 hover:bg-zinc-800 disabled:opacity-30" aria-label={t('generate_one')}><Zap className="w-4 h-4" /></button>
                        <button onClick={() => toggleActive(r)} title={r.isActive ? t('deactivate') : t('activate')} className={`p-2 rounded-lg hover:bg-zinc-800 ${r.isActive ? 'text-emerald-400' : 'text-zinc-500'}`} aria-label={r.isActive ? t('deactivate') : t('activate')}><Power className="w-4 h-4" /></button>
                        <button onClick={() => openEdit(r)} className="p-2 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white" aria-label={tc('edit')}><Pencil className="w-4 h-4" /></button>
                        {confirmDelete === r.id ? (
                          <>
                            <button onClick={() => remove(r.id)} className="px-3 py-1.5 text-xs font-bold rounded-lg bg-red-600 hover:bg-red-500 text-white">{tc('confirm_delete')}</button>
                            <button onClick={() => setConfirmDelete(null)} className="p-1 text-zinc-500 hover:text-white" aria-label={tc('cancel')}><X className="w-4 h-4" /></button>
                          </>
                        ) : (
                          <button onClick={() => setConfirmDelete(r.id)} className="p-2 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400" aria-label={tc('delete')}><Trash2 className="w-4 h-4" /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && rows.length > 0 && <p className="text-xs text-zinc-600 mt-4">{t('delete_hint')}</p>}
        </div>
      )}
    </div>
  )
}
