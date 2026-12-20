'use client'
/**
 * Vue dirigeant en tête du tableau de bord (administrateur uniquement ; masquée sinon).
 * Pensée mobile d'abord : une colonne sur téléphone, quatre sur grand écran.
 */
import { useEffect, useState } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { Link } from '@/i18n/routing'
import { TrendingUp, TrendingDown, Wallet, Landmark, Receipt, Package, AlertTriangle, AlertCircle, Info, CheckCircle2 } from 'lucide-react'
import { useSession } from '@/hooks/useSession'

interface Exec {
  revenue: { total: number; pos: number; previous: number; change: number | null } | null
  receivables: { total: number; overdue: number; overdueCount: number; dueNext30: number; buckets: Record<'notDue' | 'd0_30' | 'd31_60' | 'd61_90' | 'd90plus', number>; topDebtors: { name: string; amount: number }[] } | null
  cash: { total: number; hasData: boolean; byAccount: { account: string; balance: number }[] } | null
  vat: { month: number; year: number; deadline: string; daysLeft: number; totalToPay: number; vatCredit: number; status: string } | null
  stock: { outOfStock: number; lowStock: number; items: { name: string; stock: number; min: number; out: boolean }[] } | null
  alerts: { level: 'danger' | 'warning' | 'info'; key: string; values?: Record<string, string | number>; href: string }[]
}

const BUCKETS = ['notDue', 'd0_30', 'd31_60', 'd61_90', 'd90plus'] as const
const BUCKET_COLOR: Record<typeof BUCKETS[number], string> = { notDue: 'bg-emerald-400', d0_30: 'bg-amber-300', d31_60: 'bg-amber-500', d61_90: 'bg-orange-500', d90plus: 'bg-red-500' }

export function ExecutiveSummary() {
  const t = useTranslations('Dashboard.exec')
  const locale = useLocale()
  const { tenantId } = useSession()
  const [d, setD] = useState<Exec | null>(null)

  useEffect(() => {
    if (!tenantId) return
    fetch(`/api/dashboard/executive?tenantId=${encodeURIComponent(tenantId)}`)
      .then(r => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null))
  }, [tenantId])

  if (!d) return null
  const fmt = (v: number) => new Intl.NumberFormat(`${locale}-TN`, { maximumFractionDigits: 0 }).format(v || 0) + ' DT'
  const card = 'bg-white rounded-[2rem] p-5 border border-stone-200 shadow-sm'
  const label = 'text-xs font-black uppercase tracking-widest text-stone-500'
  const big = 'text-2xl sm:text-3xl font-black text-stone-900 mt-2'
  const recTotal = d.receivables ? BUCKETS.reduce((s, k) => s + d.receivables!.buckets[k], 0) : 0

  return (
    <section className="space-y-4" aria-label={t('title')}>
      <div>
        <h2 className="text-xl font-black text-stone-900">{t('title')}</h2>
        <p className="text-sm text-stone-500">{t('subtitle')}</p>
      </div>

      <div className={card}>
        <p className={label}>{t('alerts')}</p>
        {d.alerts.length === 0 ? (
          <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="w-4 h-4" />{t('no_alerts')}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {d.alerts.map(a => {
              const Icon = a.level === 'danger' ? AlertCircle : a.level === 'warning' ? AlertTriangle : Info
              const tone = a.level === 'danger' ? 'bg-red-50 text-red-800' : a.level === 'warning' ? 'bg-amber-50 text-amber-900' : 'bg-stone-50 text-stone-700'
              return (
                <li key={a.key}><Link href={a.href} className={`flex items-center gap-3 p-3 rounded-2xl text-sm font-semibold ${tone}`}><Icon className="w-4 h-4 shrink-0" />{t(a.key, a.values ?? {})}</Link></li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {d.revenue && (
          <div className={card}>
            <p className={label}><TrendingUp className="inline w-4 h-4 me-1" />{t('revenue')}</p>
            <p className={big}>{fmt(d.revenue.total)}</p>
            <p className={`text-xs font-bold mt-1 ${d.revenue.change === null ? 'text-stone-400' : d.revenue.change >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
              {d.revenue.change === null ? t('no_prev') : <>{d.revenue.change >= 0 ? <TrendingUp className="inline w-3 h-3" /> : <TrendingDown className="inline w-3 h-3" />} {t('vs_prev', { change: `${d.revenue.change > 0 ? '+' : ''}${d.revenue.change}` })}</>}
            </p>
            {d.revenue.pos !== 0 && <p className="text-xs text-stone-400 mt-1">{t('of_which_pos', { amount: fmt(d.revenue.pos) })}</p>}
          </div>
        )}

        {d.receivables && (
          <Link href="/commercial/treasury" className={`${card} block hover:shadow-lg transition-shadow`}>
            <p className={label}><Receipt className="inline w-4 h-4 me-1" />{t('receivables')}</p>
            <p className={big}>{fmt(d.receivables.total)}</p>
            {d.receivables.overdue > 0 && <p className="text-xs font-bold text-red-600 mt-1">{t('overdue', { amount: fmt(d.receivables.overdue), count: d.receivables.overdueCount })}</p>}
            <p className="text-xs text-stone-500 mt-1">{t('due30', { amount: fmt(d.receivables.dueNext30) })}</p>
            {recTotal > 0 && (
              <>
                <div className="flex h-2 rounded-full overflow-hidden mt-3 bg-stone-100" aria-label={t('aging')}>
                  {BUCKETS.map(k => d.receivables!.buckets[k] > 0 && <div key={k} className={BUCKET_COLOR[k]} style={{ width: `${(d.receivables!.buckets[k] / recTotal) * 100}%` }} title={`${t(k === 'notDue' ? 'not_due' : k)} : ${fmt(d.receivables!.buckets[k])}`} />)}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
                  {BUCKETS.map(k => d.receivables!.buckets[k] > 0 && <span key={k} className="text-[11px] text-stone-500"><span className={`inline-block w-2 h-2 rounded-full me-1 ${BUCKET_COLOR[k]}`} />{t(k === 'notDue' ? 'not_due' : k)}</span>)}
                </div>
              </>
            )}
          </Link>
        )}

        {d.cash && (
          <div className={card}>
            <p className={label}><Landmark className="inline w-4 h-4 me-1" />{t('cash')}</p>
            {d.cash.hasData ? (
              <>
                <p className={`${big} ${d.cash.total < 0 ? 'text-red-600' : ''}`}>{fmt(d.cash.total)}</p>
                <p className="text-xs text-stone-500 mt-1">{t('cash_hint')}</p>
                <ul className="mt-2 space-y-0.5">{d.cash.byAccount.slice(0, 3).map(a => <li key={a.account} className="flex justify-between text-xs text-stone-600"><span>{a.account}</span><span className="font-semibold">{fmt(a.balance)}</span></li>)}</ul>
              </>
            ) : <p className="text-sm text-stone-400 mt-3">{t('cash_empty')}</p>}
          </div>
        )}

        {d.vat && (
          <Link href="/accounting/tva" className={`${card} block hover:shadow-lg transition-shadow`}>
            <p className={label}><Wallet className="inline w-4 h-4 me-1" />{t('vat')}</p>
            <p className={big}>{d.vat.totalToPay > 0 ? fmt(d.vat.totalToPay) : t('vat_nil')}</p>
            <p className={`text-xs font-bold mt-1 ${d.vat.totalToPay > 0 && d.vat.daysLeft <= 5 ? 'text-red-600' : 'text-stone-500'}`}>
              {t('vat_period', { period: `${String(d.vat.month).padStart(2, '0')}/${d.vat.year}`, date: new Date(d.vat.deadline).toLocaleDateString(`${locale}-TN`, { day: 'numeric', month: 'long' }) })} · {t('days', { days: Math.max(0, d.vat.daysLeft) })}
            </p>
            {d.vat.vatCredit > 0 && <p className="text-xs text-emerald-600 mt-1">{t('vat_credit', { amount: fmt(d.vat.vatCredit) })}</p>}
          </Link>
        )}
      </div>

      {(d.stock || (d.receivables && d.receivables.topDebtors.length > 0)) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {d.receivables && d.receivables.topDebtors.length > 0 && (
            <div className={card}>
              <p className={label}>{t('top_debtors')}</p>
              <ul className="mt-3 space-y-2">{d.receivables.topDebtors.map(x => <li key={x.name} className="flex justify-between gap-3 text-sm"><span className="truncate text-stone-700">{x.name}</span><span className="font-bold text-stone-900 shrink-0">{fmt(x.amount)}</span></li>)}</ul>
            </div>
          )}
          {d.stock && (
            <Link href="/stock" className={`${card} block hover:shadow-lg transition-shadow`}>
              <p className={label}><Package className="inline w-4 h-4 me-1" />{t('stock')}</p>
              {d.stock.outOfStock + d.stock.lowStock === 0 ? <p className="text-sm text-emerald-700 font-semibold mt-3">{t('stock_ok')}</p> : (
                <>
                  <p className="text-sm font-bold mt-2"><span className="text-red-600">{t('out', { count: d.stock.outOfStock })}</span> · <span className="text-amber-600">{t('low', { count: d.stock.lowStock })}</span></p>
                  <ul className="mt-2 space-y-1">{d.stock.items.map(i => <li key={i.name} className="flex justify-between gap-3 text-xs"><span className="truncate text-stone-600">{i.name}</span><span className={`font-bold shrink-0 ${i.out ? 'text-red-600' : 'text-amber-600'}`}>{i.stock}{i.min > 0 ? ` / ${i.min}` : ''}</span></li>)}</ul>
                </>
              )}
            </Link>
          )}
        </div>
      )}
    </section>
  )
}
