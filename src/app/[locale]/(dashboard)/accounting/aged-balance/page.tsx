'use client'

/**
 * Balance âgée clients / fournisseurs à une date : tranches Non échu, 0-30, 31-60, 61-90, +90 jours,
 * détail par pièce, contrôle avec le solde comptable 411 / 401, export CSV.
 */
import { Fragment, useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Hourglass, Download, ChevronDown, ChevronRight, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useSession } from '@/hooks/useSession'
import { AGING_BUCKETS, type AgedBalance, type AgingBucket } from '@/lib/aged-balance'
import {
  apiJson, cardCls, downloadFile, ErrorBanner, formatDay, inputCls, labelCls, localToday, MigrationBanner, moneyFormatter,
  PageHeader, primaryBtn, secondaryBtn, Spinner,
} from '@/components/accounting/plus/shared'

type Kind = 'clients' | 'suppliers'
interface AgedResponse extends AgedBalance {
  kind: Kind
  ledger: { accountPrefix: string; balance: number; difference: number }
  notes: string[]
}

const bucketTone: Record<AgingBucket, string> = {
  notDue: 'text-zinc-300', d0_30: 'text-amber-300', d31_60: 'text-amber-400', d61_90: 'text-orange-400', d90plus: 'text-red-400',
}

export default function AgedBalancePage() {
  const t = useTranslations('AccountingPlus.aged')
  const tc = useTranslations('AccountingPlus.common')
  const locale = useLocale()
  const fmt = moneyFormatter(locale)
  const { tenantId } = useSession()

  const [kind, setKind] = useState<Kind>('clients')
  const [asOf, setAsOf] = useState(localToday())
  const [term, setTerm] = useState('30')
  const [detail, setDetail] = useState(true)
  const [data, setData] = useState<AgedResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [migration, setMigration] = useState(false)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [exporting, setExporting] = useState(false)

  const params = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams({ tenantId: tenantId || '', kind, asOf, ...extra })
    if (kind === 'suppliers' && term !== '') p.set('supplierTermDays', term)
    return p.toString()
  }, [tenantId, kind, asOf, term])

  const load = useCallback(async () => {
    if (!tenantId || !asOf) return
    setLoading(true)
    setError('')
    const res = await apiJson<AgedResponse>(`/api/accounting/aged-balance?${params()}`, undefined, tc('load_error'))
    setMigration(res.migration)
    if (res.ok && res.data) {
      setData({ ...res.data, parties: Array.isArray(res.data.parties) ? res.data.parties : [], notes: Array.isArray(res.data.notes) ? res.data.notes : [] })
    } else {
      setData(null)
      if (!res.migration) setError(res.error)
    }
    setLoading(false)
  }, [tenantId, asOf, params, tc])

  useEffect(() => {
    const id = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(id)
    // rechargement au changement de type ; la date et le délai se valident avec « Actualiser »
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, kind])

  const exportCsv = async () => {
    setExporting(true)
    const err = await downloadFile(`/api/accounting/aged-balance?${params({ format: 'csv', detail: detail ? '1' : '0' })}`, `balance-agee-${kind}-${asOf}.csv`, t('export_error'))
    setExporting(false)
    if (err) setError(err)
  }

  const toggle = (id: string) => setExpanded(s => {
    const n = new Set(s)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })

  const ledgerOk = data ? Math.abs(data.ledger.difference) < 0.001 : true

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader icon={Hourglass} title={t('title')} subtitle={t('subtitle')}>
        <button onClick={exportCsv} disabled={exporting || !data || migration} className={secondaryBtn}>
          <Download className="w-4 h-4" /> {exporting ? t('exporting') : t('export_csv')}
        </button>
      </PageHeader>

      {migration && <MigrationBanner />}

      <div className={`${cardCls} flex flex-wrap items-end gap-4`}>
        <div>
          <span className={labelCls}>{t('kind')}</span>
          <div className="flex rounded-xl bg-zinc-800 p-1 border border-zinc-700">
            {(['clients', 'suppliers'] as Kind[]).map(k => (
              <button key={k} onClick={() => setKind(k)} className={`px-4 py-1.5 rounded-lg text-sm font-bold transition-all ${kind === k ? 'bg-teal-600 text-white' : 'text-zinc-400 hover:text-white'}`}>
                {t(`kinds.${k}`)}
              </button>
            ))}
          </div>
        </div>
        <label>
          <span className={labelCls}>{t('as_of')}</span>
          <input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} className={inputCls} />
        </label>
        {kind === 'suppliers' && (
          <label>
            <span className={labelCls}>{t('supplier_term')}</span>
            <input type="number" min="0" max="365" step="1" value={term} onChange={e => setTerm(e.target.value)} className={`${inputCls} w-28 text-end`} />
          </label>
        )}
        <label className="flex items-center gap-2 text-sm text-zinc-300 pb-2">
          <input type="checkbox" checked={detail} onChange={e => setDetail(e.target.checked)} className="accent-teal-500" />
          {t('detail')}
        </label>
        <button onClick={() => load()} disabled={loading || !asOf} className={primaryBtn}>
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> {t('refresh')}
        </button>
      </div>

      <ErrorBanner message={error} />

      {loading && !data ? <Spinner /> : data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            {AGING_BUCKETS.map(b => (
              <div key={b} className="bg-zinc-900/40 border border-zinc-800/50 rounded-2xl p-4">
                <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">{t(`buckets.${b}`)}</p>
                <p className={`mt-1 font-mono font-bold ${bucketTone[b]}`}>{fmt(data.totals.buckets[b])}</p>
              </div>
            ))}
            <div className="bg-teal-500/10 border border-teal-500/20 rounded-2xl p-4">
              <p className="text-[10px] font-black text-teal-400 uppercase tracking-widest">{t('total')}</p>
              <p className="mt-1 font-mono font-bold text-white">{fmt(data.totals.total)}</p>
            </div>
          </div>

          <div className={`flex items-start gap-2 px-4 py-3 rounded-2xl text-xs font-bold border ${ledgerOk ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'}`}>
            {ledgerOk ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>
              {t('ledger_check', { prefix: data.ledger.accountPrefix, balance: fmt(data.ledger.balance), difference: fmt(data.ledger.difference) })}
              {!ledgerOk && <span className="block font-medium opacity-90 mt-1">{t('ledger_hint')}</span>}
            </span>
          </div>
          {data.notes.map(n => <p key={n} className="text-xs text-zinc-500">{n}</p>)}

          <div className={`${cardCls} overflow-x-auto`}>
            {data.parties.length === 0 ? (
              <div className="text-center py-12">
                <Hourglass className="w-12 h-12 text-zinc-700 mx-auto mb-4" />
                <h3 className="text-white font-medium">{t('empty_title')}</h3>
                <p className="text-zinc-500 text-sm mt-1">{t('empty_desc', { date: formatDay(data.asOf, locale) })}</p>
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] font-black text-zinc-500 uppercase tracking-widest">
                    <th className="text-start py-2 pe-3">{t(`party.${kind}`)}</th>
                    {AGING_BUCKETS.map(b => <th key={b} className="text-end py-2 pe-3">{t(`buckets.${b}`)}</th>)}
                    <th className="text-end py-2">{t('total')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.parties.map(p => {
                    const open = expanded.has(p.partyId)
                    return (
                      <Fragment key={p.partyId}>
                        <tr className="border-t border-zinc-800/60 hover:bg-zinc-800/20 cursor-pointer" onClick={() => toggle(p.partyId)}>
                          <td className="py-2.5 pe-3 text-white font-bold">
                            <span className="inline-flex items-center gap-1">
                              {open ? <ChevronDown className="w-4 h-4 text-zinc-500" /> : <ChevronRight className="w-4 h-4 text-zinc-500 rtl:rotate-180" />}
                              {p.partyName}
                              <span className="text-xs font-normal text-zinc-500 ms-1">({p.documents.length})</span>
                            </span>
                          </td>
                          {AGING_BUCKETS.map(b => <td key={b} className={`py-2.5 pe-3 text-end font-mono ${p.buckets[b] ? bucketTone[b] : 'text-zinc-700'}`}>{p.buckets[b] ? fmt(p.buckets[b]) : '—'}</td>)}
                          <td className="py-2.5 text-end font-mono font-bold text-white">{fmt(p.total)}</td>
                        </tr>
                        {open && p.documents.map(d => (
                          <tr key={`${p.partyId}-${d.documentId ?? d.number}`} className="bg-zinc-950/60 text-xs">
                            <td className="py-1.5 pe-3 ps-8 text-zinc-400">
                              <span className="font-mono text-zinc-300">{d.number}</span>
                              <span className="ms-2">{formatDay(d.date, locale)}</span>
                              <span className="ms-2 text-zinc-500">{t('due_on', { date: formatDay(d.dueDateEffective, locale) })}</span>
                              {d.daysLate > 0 && <span className="ms-2 text-amber-400">{t('days_late', { count: d.daysLate })}</span>}
                            </td>
                            {AGING_BUCKETS.map(b => <td key={b} className={`py-1.5 pe-3 text-end font-mono ${bucketTone[b]}`}>{d.bucket === b ? fmt(d.amount) : ''}</td>)}
                            <td className="py-1.5 text-end font-mono text-zinc-300">{fmt(d.amount)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-zinc-700 font-mono font-bold">
                    <td className="py-3 pe-3 text-zinc-300">{t('total_at', { date: formatDay(data.asOf, locale) })}</td>
                    {AGING_BUCKETS.map(b => <td key={b} className={`py-3 pe-3 text-end ${bucketTone[b]}`}>{fmt(data.totals.buckets[b])}</td>)}
                    <td className="py-3 text-end text-white">{fmt(data.totals.total)}</td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
          <p className="text-xs text-zinc-600">{t(`source_hint.${kind}`)}</p>
        </>
      )}
    </div>
  )
}
