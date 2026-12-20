'use client'

/**
 * Bouton « Export FEC » : fenêtre (période, journal, brouillons) → contrôle d'équilibre (format=json)
 * puis téléchargement du fichier des écritures comptables (texte tabulé, 18 colonnes).
 */
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { FileDown, X, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { apiJson, downloadFile, ErrorBanner, inputCls, labelCls, primaryBtn, secondaryBtn } from './shared'

interface PeriodOpt { id: string; name: string; startDate: string; endDate: string }
interface JournalOpt { id: string; code: string; name: string }
interface FecSummary { lineCount: number; entryCount: number; totalDebit: number; totalCredit: number; balanced: boolean; unbalancedEntries: string[]; fileName: string }

const day = (v: string) => (v ? new Date(v).toISOString().slice(0, 10) : '')

export default function FecExportButton({ periods = [], journals = [], periodId = '', journalId = '', startDate = '', endDate = '', className }: {
  periods?: PeriodOpt[]
  journals?: JournalOpt[]
  periodId?: string
  journalId?: string
  startDate?: string
  endDate?: string
  className?: string
}) {
  const t = useTranslations('AccountingPlus.fec')
  const tc = useTranslations('AccountingPlus.common')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ start: '', end: '', journalId: '', includeDrafts: false })
  const [summary, setSummary] = useState<FecSummary | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const openDialog = () => {
    const p = periods.find(x => x.id === periodId)
    setForm({
      start: startDate || (p ? day(p.startDate) : ''),
      end: endDate || (p ? day(p.endDate) : ''),
      journalId,
      includeDrafts: false,
    })
    setSummary(null)
    setError('')
    setOpen(true)
  }

  const query = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ startDate: form.start, endDate: form.end, ...extra })
    if (form.journalId) q.set('journalId', form.journalId)
    if (form.includeDrafts) q.set('includeDrafts', '1')
    return q.toString()
  }

  const check = async () => {
    if (!form.start || !form.end) { setError(t('period_required')); return }
    setBusy(true)
    setError('')
    const res = await apiJson<FecSummary>(`/api/accounting/fec?${query({ format: 'json' })}`, undefined, t('export_error'))
    setBusy(false)
    if (!res.ok) { setError(res.error); setSummary(null); return }
    setSummary(res.data)
  }

  const download = async () => {
    if (!form.start || !form.end) { setError(t('period_required')); return }
    setBusy(true)
    const err = await downloadFile(`/api/accounting/fec?${query()}`, summary?.fileName || 'FEC.txt', t('export_error'))
    setBusy(false)
    if (err) setError(err)
    else setOpen(false)
  }

  return (
    <>
      <button type="button" onClick={openDialog} className={className ?? secondaryBtn}>
        <FileDown className="w-4 h-4" /> {t('button')}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4 text-start">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-white">{t('title')}</h2>
                <p className="text-xs text-zinc-500 mt-1">{t('hint')}</p>
              </div>
              <button onClick={() => setOpen(false)} className="text-zinc-500 hover:text-white" aria-label={tc('cancel')}><X className="w-5 h-5" /></button>
            </div>
            {periods.length > 0 && (
              <label className="block">
                <span className={labelCls}>{t('period')}</span>
                <select defaultValue={periodId} onChange={e => {
                  const p = periods.find(x => x.id === e.target.value)
                  if (p) setForm(f => ({ ...f, start: day(p.startDate), end: day(p.endDate) }))
                  setSummary(null)
                }} className={`${inputCls} w-full`}>
                  <option value="">—</option>
                  {periods.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label>
                <span className={labelCls}>{t('start')}</span>
                <input type="date" value={form.start} onChange={e => { setForm({ ...form, start: e.target.value }); setSummary(null) }} className={`${inputCls} w-full`} />
              </label>
              <label>
                <span className={labelCls}>{t('end')}</span>
                <input type="date" value={form.end} onChange={e => { setForm({ ...form, end: e.target.value }); setSummary(null) }} className={`${inputCls} w-full`} />
              </label>
            </div>
            {journals.length > 0 && (
              <label className="block">
                <span className={labelCls}>{t('journal')}</span>
                <select value={form.journalId} onChange={e => { setForm({ ...form, journalId: e.target.value }); setSummary(null) }} className={`${inputCls} w-full`}>
                  <option value="">{t('all_journals')}</option>
                  {journals.map(j => <option key={j.id} value={j.id}>{j.code} — {j.name}</option>)}
                </select>
              </label>
            )}
            <label className="flex items-center gap-2 text-sm text-zinc-300">
              <input type="checkbox" checked={form.includeDrafts} onChange={e => { setForm({ ...form, includeDrafts: e.target.checked }); setSummary(null) }} className="accent-teal-500" />
              {t('include_drafts')}
            </label>
            {summary && (
              <div className={`flex items-start gap-2 px-4 py-3 rounded-2xl text-xs font-bold border ${summary.balanced ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'}`}>
                {summary.balanced ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                <span>
                  {t('summary', { entries: summary.entryCount, lines: summary.lineCount })}
                  {summary.balanced && <span className="ms-1">{t('balanced_ok')}</span>}
                  {!summary.balanced && <span className="block mt-1">{t('unbalanced', { list: summary.unbalancedEntries.slice(0, 10).join(', ') })}</span>}
                </span>
              </div>
            )}
            <ErrorBanner message={error} />
            <div className="flex justify-end gap-3">
              <button onClick={check} disabled={busy} className={secondaryBtn}>{t('check')}</button>
              <button onClick={download} disabled={busy} className={primaryBtn}><FileDown className="w-4 h-4" /> {busy ? t('working') : t('download')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
