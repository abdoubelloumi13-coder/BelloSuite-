'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { AlertTriangle, RefreshCw, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
import { apiErrorMessage } from '@/lib/zod-helpers'

type Category = 'clients' | 'fournisseurs' | 'salaires' | 'retenues' | 'cnss' | 'tva' | 'autres'
interface Week { index: number; start: string; end: string; inflows: number; outflows: number; net: number; balance: number; byCategory: Partial<Record<Category, number>> }
interface Forecast {
  from: string; to: string; opening: number; closing: number; totalIn: number; totalOut: number
  lowest: { balance: number; date: string }; firstNegative: string | null
  weeks: Week[]; totals: Partial<Record<Category, number>>
  biggest: { date: string; amount: number; category: Category; label: string; late: boolean }[]
  doubtfulReceivables: number; beyondHorizon: number
  sources: { openingFromAccounting: boolean; receivables: number; payables: number; payrollMonth: { month: number; year: number } | null; vat: { month: number; year: number } | null; supplierTermDays: number }
}

const TONES = {
  dark: {
    card: 'bg-zinc-900/40 border border-zinc-800/50 rounded-2xl',
    title: 'text-white', muted: 'text-zinc-500', text: 'text-zinc-300', strong: 'text-white',
    head: 'bg-zinc-800/50 text-zinc-400', rowBorder: 'border-zinc-800/30', track: 'bg-zinc-800',
    button: 'bg-zinc-800 hover:bg-zinc-700 text-white',
  },
  light: {
    card: 'bg-white border border-stone-200 rounded-2xl',
    title: 'text-stone-900', muted: 'text-stone-500', text: 'text-stone-600', strong: 'text-stone-900',
    head: 'bg-stone-50 text-stone-500', rowBorder: 'border-stone-100', track: 'bg-stone-100',
    button: 'bg-stone-100 hover:bg-stone-200 text-stone-700',
  },
}

export default function CashForecastView({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const t = useTranslations('Treasury.forecast')
  const locale = useLocale()
  const c = TONES[tone]
  const [days, setDays] = useState(90)
  const [data, setData] = useState<Forecast | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const fmt = (v: number) => new Intl.NumberFormat(`${locale}-TN`, { maximumFractionDigits: 0 }).format(Math.round(v || 0)) + ' DT'
  const fmtDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(`${locale}-TN`, { day: '2-digit', month: 'short' })

  const load = useCallback(async (h: number) => {
    setLoading(true); setError('')
    try {
      const res = await fetch(`/api/treasury/forecast?days=${h}`)
      const json = await res.json().catch(() => null)
      if (!res.ok) { setData(null); setError(apiErrorMessage(json, t('load_error'))); return }
      setData(json)
    } catch { setError(t('load_error')) } finally { setLoading(false) }
  }, [t])

  useEffect(() => { const id = setTimeout(() => { void load(days) }, 0); return () => clearTimeout(id) }, [load, days])

  const maxAbs = data ? Math.max(1, ...data.weeks.map(w => Math.abs(w.balance)), Math.abs(data.opening)) : 1
  const cat = (k: string) => (t.has(`cat.${k}`) ? t(`cat.${k}`) : k)

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`text-xl font-black ${c.title}`}>{t('title')}</h2>
          <p className={`text-sm ${c.muted}`}>{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {[30, 60, 90].map(h => (
            <button key={h} onClick={() => setDays(h)} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${days === h ? 'bg-teal-600 text-white' : c.button}`}>
              {t('days', { count: h })}
            </button>
          ))}
          <button onClick={() => load(days)} aria-label={t('refresh')} className={`p-2 rounded-xl ${c.button}`}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && <div role="alert" className="px-4 py-3 rounded-2xl text-sm font-bold bg-red-500/10 text-red-500 border border-red-500/20">{error}</div>}

      {data && (
        <>
          {data.firstNegative ? (
            <div className="flex items-start gap-2 px-4 py-3 rounded-2xl text-sm font-bold bg-red-500/10 text-red-500 border border-red-500/20">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t('negative_alert', { date: fmtDate(data.firstNegative), amount: fmt(data.lowest.balance) })}
            </div>
          ) : (
            <div className="flex items-start gap-2 px-4 py-3 rounded-2xl text-sm font-bold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <TrendingUp className="w-4 h-4 mt-0.5 shrink-0" />
              {t('positive_note', { amount: fmt(data.lowest.balance), date: fmtDate(data.lowest.date) })}
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: t('opening'), value: data.opening, icon: Wallet, color: 'text-teal-500' },
              { label: t('inflows'), value: data.totalIn, icon: TrendingUp, color: 'text-emerald-500' },
              { label: t('outflows'), value: -data.totalOut, icon: TrendingDown, color: 'text-red-500' },
              { label: t('closing', { date: fmtDate(data.to) }), value: data.closing, icon: Wallet, color: data.closing < 0 ? 'text-red-500' : 'text-teal-500' },
            ].map(k => (
              <div key={k.label} className={`${c.card} p-4`}>
                <div className="flex items-center justify-between">
                  <span className={`text-[10px] font-black uppercase tracking-widest ${c.muted}`}>{k.label}</span>
                  <k.icon className={`w-4 h-4 ${k.color}`} />
                </div>
                <p className={`text-xl font-black mt-1 ${k.value < 0 ? 'text-red-500' : c.strong}`}>{fmt(k.value)}</p>
              </div>
            ))}
          </div>

          <div className={`${c.card} overflow-x-auto`}>
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className={`text-[10px] font-black uppercase tracking-widest ${c.head}`}>
                  <th className="px-4 py-3 text-start">{t('week')}</th>
                  <th className="px-3 py-3 text-end">{t('in')}</th>
                  <th className="px-3 py-3 text-end">{t('out')}</th>
                  <th className="px-3 py-3 text-end">{t('balance')}</th>
                  <th className="px-4 py-3 w-40"></th>
                </tr>
              </thead>
              <tbody>
                {data.weeks.map(w => (
                  <tr key={w.index} className={`border-t ${c.rowBorder}`} title={Object.entries(w.byCategory).map(([k, v]) => `${cat(k)} : ${fmt(v ?? 0)}`).join('\n')}>
                    <td className={`px-4 py-2 ${c.text}`}>{fmtDate(w.start)} – {fmtDate(w.end)}</td>
                    <td className="px-3 py-2 text-end font-mono text-emerald-500">{w.inflows ? fmt(w.inflows) : '—'}</td>
                    <td className="px-3 py-2 text-end font-mono text-red-500">{w.outflows ? fmt(-w.outflows) : '—'}</td>
                    <td className={`px-3 py-2 text-end font-mono font-bold ${w.balance < 0 ? 'text-red-500' : c.strong}`}>{fmt(w.balance)}</td>
                    <td className="px-4 py-2">
                      <div className={`h-2 rounded-full ${c.track}`}>
                        <div className={`h-2 rounded-full ${w.balance < 0 ? 'bg-red-500' : 'bg-teal-500'}`} style={{ width: `${Math.min(100, (Math.abs(w.balance) / maxAbs) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={`${c.card} p-4`}>
              <h3 className={`text-sm font-black mb-2 ${c.title}`}>{t('by_category')}</h3>
              <ul className="space-y-1">
                {Object.entries(data.totals).map(([k, v]) => (
                  <li key={k} className="flex justify-between text-sm">
                    <span className={c.text}>{cat(k)}</span>
                    <span className={`font-mono ${(v ?? 0) < 0 ? 'text-red-500' : 'text-emerald-500'}`}>{fmt(v ?? 0)}</span>
                  </li>
                ))}
                {!Object.keys(data.totals).length && <li className={`text-sm ${c.muted}`}>{t('nothing')}</li>}
              </ul>
            </div>
            <div className={`${c.card} p-4`}>
              <h3 className={`text-sm font-black mb-2 ${c.title}`}>{t('biggest')}</h3>
              <ul className="space-y-1">
                {data.biggest.map((b, i) => (
                  <li key={i} className="flex justify-between gap-3 text-sm">
                    <span className={`truncate ${c.text}`}>{fmtDate(b.date)} · {b.label}{b.late ? ` (${t('late')})` : ''}</span>
                    <span className={`font-mono shrink-0 ${b.amount < 0 ? 'text-red-500' : 'text-emerald-500'}`}>{fmt(b.amount)}</span>
                  </li>
                ))}
                {!data.biggest.length && <li className={`text-sm ${c.muted}`}>{t('nothing')}</li>}
              </ul>
            </div>
          </div>

          <div className={`text-xs space-y-1 ${c.muted}`}>
            <p>{t('assumptions', { days: data.sources.supplierTermDays })}</p>
            {!data.sources.openingFromAccounting && <p>{t('no_accounting')}</p>}
            {data.sources.payrollMonth && <p>{t('payroll_basis', { month: String(data.sources.payrollMonth.month).padStart(2, '0'), year: data.sources.payrollMonth.year })}</p>}
            {data.doubtfulReceivables > 0 && <p>{t('doubtful', { amount: fmt(data.doubtfulReceivables) })}</p>}
          </div>
        </>
      )}
    </section>
  )
}
