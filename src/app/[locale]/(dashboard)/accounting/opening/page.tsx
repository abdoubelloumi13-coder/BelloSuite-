'use client'

/**
 * À-nouveaux : aperçu puis génération (brouillon, journal AN) du report des soldes de bilan
 * d'un exercice clôturé sur l'exercice suivant. ?periodId= présélectionne l'exercice source.
 */
import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowRightLeft, RefreshCw, Sparkles, AlertTriangle, Info, Lock } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useSession } from '@/hooks/useSession'
import {
  apiJson, asArray, cardCls, ErrorBanner, formatDay, inputCls, labelCls, MigrationBanner, moneyFormatter,
  PageHeader, primaryBtn, secondaryBtn, Spinner, SuccessBanner,
} from '@/components/accounting/plus/shared'

type Mode = 'REPORT' | 'KEEP'
interface Period { id: string; name: string; startDate: string; endDate: string; isClosed: boolean }
interface Preview {
  period: { id: string; name: string; endDate: string; isClosed: boolean }
  nextPeriod: { id: string | null; name: string; startDate: string; isClosed: boolean } | null
  mode: Mode
  canGenerate: boolean
  blockers: string[]
  warnings: string[]
  issues?: { kind: 'blocker' | 'warning'; code: string; params: Record<string, string> }[]
  existing: { id: string; entryNumber: string; isPosted: boolean; date: string } | null
  result: number
  totalDebit: number
  totalCredit: number
  lines: { accountNumber: string; accountName: string | null; debit: number; credit: number }[]
}
interface GenerateResult {
  regenerated: boolean
  entry: { id: string; entryNumber: string; date: string }
  nextPeriod: { id: string; name: string; created: boolean }
  lineCount: number
}

export default function OpeningEntriesPage() {
  const t = useTranslations('AccountingPlus.opening')
  const tc = useTranslations('AccountingPlus.common')
  const locale = useLocale()
  const fmt = moneyFormatter(locale)
  const { tenantId } = useSession()

  const [periods, setPeriods] = useState<Period[]>([])
  const [periodsLoaded, setPeriodsLoaded] = useState(false)
  const [periodId, setPeriodId] = useState('')
  const [mode, setMode] = useState<Mode>('REPORT')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [migration, setMigration] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    if (!tenantId) return
    let cancelled = false
    apiJson<Period[]>(`/api/accounting/periods?tenantId=${encodeURIComponent(tenantId)}`, undefined, tc('load_error')).then(res => {
      if (cancelled) return
      const list = asArray<Period>(res.data).sort((a, b) => b.startDate.localeCompare(a.startDate))
      setPeriods(list)
      setPeriodsLoaded(true)
      const fromUrl = new URLSearchParams(window.location.search).get('periodId')
      const initial = list.find(p => p.id === fromUrl) ?? list.find(p => p.isClosed) ?? list[0]
      if (initial) setPeriodId(initial.id)
      if (!res.ok) setError(res.error)
    })
    return () => { cancelled = true }
  }, [tenantId, tc])

  const loadPreview = useCallback(async () => {
    if (!periodId) return
    setLoading(true)
    setError('')
    const res = await apiJson<Preview>(`/api/accounting/periods/${periodId}/opening-entries?mode=${mode}`, undefined, tc('load_error'))
    setMigration(res.migration)
    if (res.ok && res.data) setPreview({ ...res.data, lines: asArray(res.data.lines), blockers: asArray(res.data.blockers), warnings: asArray(res.data.warnings) })
    else { setPreview(null); if (!res.migration) setError(res.error) }
    setLoading(false)
  }, [periodId, mode, tc])

  useEffect(() => {
    const id = setTimeout(() => { void loadPreview() }, 0)
    return () => clearTimeout(id)
  }, [loadPreview])

  // « Exercice 2026 » (nom par défaut) → libellé traduit ; un nom saisi librement reste tel quel
  const periodLabel = (name: string) => {
    const m = /^Exercice (\d{4})$/.exec(name)
    return m ? t('period_name', { year: m[1] }) : name
  }
  const issueText = (kind: 'blocker' | 'warning', fallback: string[]) => {
    const list = preview?.issues?.filter(i => i.kind === kind)
    if (!list || list.length !== fallback.length) return fallback
    return list.map((i, n) => t.has(`issues.${i.code}`)
      ? t(`issues.${i.code}`, { ...i.params, ...(i.params.period ? { period: periodLabel(i.params.period) } : {}) })
      : fallback[n])
  }

  const generate = async () => {
    if (!periodId) return
    setGenerating(true)
    setError('')
    setSuccess('')
    const res = await apiJson<GenerateResult>(`/api/accounting/periods/${periodId}/opening-entries`, { method: 'POST', json: { mode } }, t('generate_error'))
    setGenerating(false)
    if (res.migration) { setMigration(true); return }
    if (!res.ok || !res.data) { setError(res.error); return }
    const d = res.data
    setSuccess(t(d.regenerated ? 'regenerated' : 'generated', { number: d.entry.entryNumber, period: d.nextPeriod.name, count: d.lineCount })
      + (d.nextPeriod.created ? ` ${t('period_created', { period: d.nextPeriod.name })}` : ''))
    void loadPreview()
  }

  return (
    <div className="p-8 space-y-6 max-w-6xl mx-auto">
      <PageHeader icon={ArrowRightLeft} title={t('title')} subtitle={t('subtitle')}>
        <Link href="/accounting/periods" className={secondaryBtn}>{t('back_periods')}</Link>
      </PageHeader>

      {migration && <MigrationBanner />}

      <div className={`${cardCls} flex flex-wrap items-end gap-4`}>
        <label>
          <span className={labelCls}>{t('source_period')}</span>
          <select value={periodId} onChange={e => setPeriodId(e.target.value)} className={`${inputCls} min-w-[200px]`}>
            {periods.length === 0 && <option value="">—</option>}
            {periods.map(p => <option key={p.id} value={p.id}>{periodLabel(p.name)}{p.isClosed ? ` — ${t('closed')}` : ` — ${t('open')}`}</option>)}
          </select>
        </label>
        <label>
          <span className={labelCls}>{t('mode')}</span>
          <select value={mode} onChange={e => setMode(e.target.value as Mode)} className={inputCls}>
            <option value="REPORT">{t('modes.REPORT')}</option>
            <option value="KEEP">{t('modes.KEEP')}</option>
          </select>
        </label>
        <button onClick={() => loadPreview()} disabled={loading || !periodId} className={secondaryBtn}>
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> {t('preview')}
        </button>
        <p className="text-xs text-zinc-500 flex-1 min-w-[240px]">{t(`mode_hint.${mode}`)}</p>
      </div>

      <ErrorBanner message={error} />
      <SuccessBanner message={success} />
      {success && <Link href="/accounting/entries" className="inline-block text-sm font-bold text-teal-400 hover:text-teal-300">{t('go_entries')}</Link>}

      {periodsLoaded && periods.length === 0 && !loading && (
        <div className={`${cardCls} text-center py-12`}>
          <ArrowRightLeft className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
          <p className="text-zinc-400 text-sm">{t('no_period')}</p>
        </div>
      )}

      {loading && !preview ? <Spinner /> : preview && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-zinc-900/40 border border-zinc-800/50 rounded-2xl p-4">
              <p className={labelCls}>{t('from_to')}</p>
              <p className="text-white font-bold">{periodLabel(preview.period.name)} → {preview.nextPeriod ? periodLabel(preview.nextPeriod.name) : '—'}</p>
              {preview.nextPeriod && <p className="text-xs text-zinc-500 mt-1">{t('dated', { date: formatDay(preview.nextPeriod.startDate, locale) })}</p>}
            </div>
            <div className="bg-zinc-900/40 border border-zinc-800/50 rounded-2xl p-4">
              <p className={labelCls}>{t('result')}</p>
              <p className={`font-mono font-bold ${preview.result >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmt(preview.result)}</p>
              <p className="text-xs text-zinc-500 mt-1">{preview.mode === 'REPORT' ? t('result_to_121') : t('result_kept')}</p>
            </div>
            <div className="bg-zinc-900/40 border border-zinc-800/50 rounded-2xl p-4">
              <p className={labelCls}>{t('existing')}</p>
              {preview.existing ? (
                <p className="text-white font-bold flex items-center gap-2">
                  {preview.existing.isPosted && <Lock className="w-4 h-4 text-zinc-400" />}
                  {preview.existing.entryNumber}
                  <span className="text-xs font-normal text-zinc-500">{preview.existing.isPosted ? t('posted') : t('draft')}</span>
                </p>
              ) : <p className="text-zinc-500 text-sm">{t('none_yet')}</p>}
            </div>
          </div>

          {preview.blockers.length > 0 && (
            <div className="px-4 py-3 rounded-2xl text-sm bg-amber-500/10 text-amber-400 border border-amber-500/20 space-y-1">
              <p className="font-bold flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> {t('blockers')}</p>
              <ul className="list-disc ps-5">{issueText('blocker', preview.blockers).map(b => <li key={b}>{b}</li>)}</ul>
              {!preview.period.isClosed && <Link href="/accounting/periods" className="inline-block font-bold underline mt-1">{t('go_close')}</Link>}
            </div>
          )}
          {preview.warnings.length > 0 && (
            <div className="px-4 py-3 rounded-2xl text-sm bg-sky-500/10 text-sky-300 border border-sky-500/20 space-y-1">
              {issueText('warning', preview.warnings).map(w => <p key={w} className="flex items-start gap-2"><Info className="w-4 h-4 mt-0.5 shrink-0" /> {w}</p>)}
            </div>
          )}

          <div className={`${cardCls} overflow-x-auto`}>
            {preview.lines.length === 0 ? (
              <p className="text-center text-zinc-500 text-sm py-8">{t('no_lines')}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                    <th className="text-start py-2 pe-3">{t('account')}</th>
                    <th className="text-end py-2 pe-3">{t('debit')}</th>
                    <th className="text-end py-2">{t('credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map(l => (
                    <tr key={l.accountNumber} className="border-t border-zinc-800/60">
                      <td className="py-2 pe-3"><span className="font-mono text-white">{l.accountNumber}</span>{l.accountName && <span className="ms-2 text-zinc-400">{l.accountName}</span>}</td>
                      <td className="py-2 pe-3 text-end font-mono text-zinc-200">{l.debit ? fmt(l.debit) : ''}</td>
                      <td className="py-2 text-end font-mono text-zinc-200">{l.credit ? fmt(l.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-zinc-700 font-mono font-bold">
                    <td className="py-2 pe-3 text-zinc-300 font-sans">{t('totals')}</td>
                    <td className="py-2 pe-3 text-end text-white">{fmt(preview.totalDebit)}</td>
                    <td className="py-2 text-end text-white">{fmt(preview.totalCredit)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <p className="text-xs text-zinc-500 flex-1 min-w-[240px]">{t('generate_hint')}</p>
            <button onClick={generate} disabled={!preview.canGenerate || generating} className={primaryBtn}>
              <Sparkles className="w-4 h-4" /> {generating ? t('generating') : preview.existing && !preview.existing.isPosted ? t('regenerate') : t('generate')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
