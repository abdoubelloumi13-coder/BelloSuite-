'use client'
/**
 * Abonnement de l'entreprise : état (essai, payé, échu), montant mensuel par module, paiement en ligne
 * (Konnect, Flouci) pour 1, 3 ou 12 mois, historique. Au retour de la passerelle (?ref=…), le paiement
 * est revérifié côté serveur.
 */
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations, useLocale } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { CreditCard, CheckCircle2, Clock, AlertTriangle, Lock } from 'lucide-react'
import { useSession } from '@/hooks/useSession'
import { apiErrorMessage } from '@/lib/zod-helpers'

interface Line { moduleId: string; displayName: string; users: number; total: number }
interface Payment { ref: string; provider: 'konnect' | 'flouci' | 'manual'; amount: number; months: number; status: 'pending' | 'paid' | 'failed'; createdAt: string; paidAt?: string }
interface Billing {
  status: 'trial' | 'active' | 'manual'; trialEndsAt: string | null; paidUntil: string | null
  access: 'ok' | 'due_soon' | 'grace' | 'locked'; daysLeft: number | null
  invoice: { lines: Line[]; totalHT: number; tva: number; totalTTC: number }
  periods: { months: number; label: string; discountPercent: number; amount: number }[]
  gateways: ('konnect' | 'flouci')[]; canPay: boolean; payments: Payment[]
}

export default function BillingPage() {
  return <Suspense fallback={<div className="p-8 text-stone-500">…</div>}><BillingContent /></Suspense>
}

function BillingContent() {
  const t = useTranslations('Billing')
  const locale = useLocale()
  const params = useSearchParams()
  const { tenantId } = useSession()
  const [data, setData] = useState<Billing | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [months, setMonths] = useState(1)
  const [gateway, setGateway] = useState<'konnect' | 'flouci' | ''>('')
  const [busy, setBusy] = useState(false)
  const verified = useRef(false)
  const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''

  const load = useCallback(async () => {
    if (!tenantId) return
    try {
      const r = await fetch(`/api/billing${qs}`)
      const j = await r.json().catch(() => null)
      if (!r.ok) { setError(apiErrorMessage(j, t('error'))); return }
      setData(j); setError('')
      setGateway(g => g || (j.gateways?.[0] ?? ''))
    } catch { setError(t('error')) }
  }, [tenantId, qs, t])

  useEffect(() => { void load() }, [load])

  // Retour de la passerelle : revérification serveur du paiement
  useEffect(() => {
    const ref = params.get('ref')
    if (!ref || !tenantId || verified.current) return
    verified.current = true
    setNotice(t('checking'))
    fetch(`/api/billing/verify${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) })
      .then(r => r.json().catch(() => null))
      .then(j => {
        const st = j?.status
        setNotice(st === 'paid' ? t('return_paid') : st === 'failed' ? t('return_failed') : t('return_pending'))
        void load()
      })
      .catch(() => setNotice(t('return_pending')))
  }, [params, tenantId, qs, t, load])

  async function pay() {
    if (!gateway) return
    setBusy(true); setError('')
    try {
      const r = await fetch(`/api/billing/checkout${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ months, gateway }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.payUrl) { setError(apiErrorMessage(j, t('error'))); setBusy(false); return }
      setNotice(t('redirecting'))
      window.location.href = j.payUrl
    } catch { setError(t('error')); setBusy(false) }
  }

  const dt = (v: number) => new Intl.NumberFormat(`${locale}-TN`, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v || 0)
  const day = (d: string | null) => d ? new Date(d).toLocaleDateString(`${locale}-TN`, { day: 'numeric', month: 'long', year: 'numeric' }) : '—'
  const card = 'rounded-3xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 p-6'

  if (!data) return <div className="p-8 text-stone-500">{error || '…'}</div>
  const period = data.periods.find(p => p.months === months)
  const tone = data.access === 'locked' ? 'border-red-300 bg-red-50 text-red-800' : data.access === 'grace' || data.access === 'due_soon' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
  const Icon = data.access === 'locked' ? Lock : data.access === 'ok' ? CheckCircle2 : data.access === 'grace' ? AlertTriangle : Clock

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-5xl mx-auto">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-teal-500/10 rounded-2xl"><CreditCard className="w-6 h-6 text-teal-500" /></div>
        <div>
          <h1 className="text-3xl font-black text-stone-900 dark:text-white">{t('title')}</h1>
          <p className="text-stone-500 text-sm font-medium">{t('subtitle')}</p>
        </div>
      </div>

      {error && <div role="alert" className="p-4 rounded-2xl bg-red-50 text-red-700 border border-red-200 text-sm font-bold">{error}</div>}
      {notice && <div role="status" className="p-4 rounded-2xl bg-teal-50 text-teal-800 border border-teal-200 text-sm font-bold">{notice}</div>}

      <div className={`p-5 rounded-3xl border flex flex-wrap items-center gap-4 ${tone}`}>
        <Icon className="w-6 h-6 shrink-0" />
        <div className="grow">
          <p className="font-black">{t(`status_${data.status}`)}</p>
          <p className="text-sm font-semibold">
            {data.status === 'trial' ? t('trial_until', { date: day(data.trialEndsAt) }) : data.status === 'active' ? t('paid_until', { date: day(data.paidUntil) }) : t('manual_hint')}
            {data.daysLeft !== null && data.daysLeft > 0 && <> · {t('days_left', { days: data.daysLeft })}</>}
          </p>
          {data.access === 'locked' && <p className="text-sm mt-1">{t('banner_locked')}</p>}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className={card}>
          <p className="text-xs font-black uppercase tracking-widest text-stone-500">{t('monthly')}</p>
          <p className="text-4xl font-black text-stone-900 dark:text-white mt-2">{dt(data.invoice.totalTTC)} <span className="text-base text-stone-500">DT {t('ttc')} {t('per_month')}</span></p>
          <p className="text-sm text-stone-500 mt-1">{dt(data.invoice.totalHT)} {t('ht')} + {t('tva')} {dt(data.invoice.tva)}</p>
          <p className="text-xs font-bold text-stone-500 mt-5 mb-2">{t('lines')}</p>
          <ul className="space-y-1.5 text-sm">
            {data.invoice.lines.map(l => (
              <li key={l.moduleId} className="flex justify-between gap-3"><span className="text-stone-700 dark:text-zinc-200">{l.displayName} <span className="text-stone-400">· {t('users', { count: l.users })}</span></span><span className="font-semibold">{dt(l.total)}</span></li>
            ))}
            {data.invoice.lines.length === 0 && <li className="text-stone-400">{t('nothing_to_pay')}</li>}
          </ul>
        </div>

        <div className={card}>
          {!data.canPay ? <p className="text-sm text-stone-500">{t('admin_only')}</p>
            : data.invoice.totalTTC <= 0 ? <p className="text-sm text-stone-500">{t('nothing_to_pay')}</p>
            : data.gateways.length === 0 ? <p className="text-sm text-stone-500">{t('no_gateway')}</p>
            : (
              <div className="space-y-5">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-stone-500 mb-2">{t('choose_period')}</p>
                  <div className="grid grid-cols-3 gap-2">
                    {data.periods.map(p => (
                      <button key={p.months} onClick={() => setMonths(p.months)} className={`p-3 rounded-2xl border text-start ${months === p.months ? 'border-teal-500 bg-teal-500/5' : 'border-stone-200 dark:border-zinc-700'}`}>
                        <p className="font-black text-sm">{t('months', { n: p.months })}</p>
                        <p className="text-xs text-stone-500">{dt(p.amount)} DT</p>
                        {p.discountPercent > 0 && <p className="text-[11px] font-bold text-emerald-600">{t('discount', { pct: Math.round(p.discountPercent) })}</p>}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-stone-500 mb-2">{t('choose_gateway')}</p>
                  <div className="space-y-2">
                    {data.gateways.map(g => (
                      <label key={g} className={`flex items-center gap-3 p-3 rounded-2xl border cursor-pointer ${gateway === g ? 'border-teal-500 bg-teal-500/5' : 'border-stone-200 dark:border-zinc-700'}`}>
                        <input type="radio" name="gateway" checked={gateway === g} onChange={() => setGateway(g)} />
                        <span className="text-sm font-semibold">{t(`gateway_${g}`)}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <button onClick={pay} disabled={busy || !gateway} className="w-full py-4 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black disabled:opacity-50">
                  {t('pay', { amount: dt(period?.amount ?? 0) })}
                </button>
              </div>
            )}
        </div>
      </div>

      <div className={card}>
        <p className="text-xs font-black uppercase tracking-widest text-stone-500 mb-3">{t('history')}</p>
        {data.payments.length === 0 ? <p className="text-sm text-stone-400">{t('no_payments')}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-[10px] uppercase tracking-widest text-stone-500"><th className="py-2 text-start">{t('date')}</th><th className="text-start">{t('period')}</th><th className="text-start">{t('method')}</th><th className="text-end">{t('amount')}</th><th className="text-end">{t('state')}</th></tr></thead>
              <tbody>
                {data.payments.map(p => (
                  <tr key={p.ref} className="border-t border-stone-100 dark:border-zinc-800">
                    <td className="py-2">{day(p.paidAt ?? p.createdAt)}</td>
                    <td>{t('months', { n: p.months })}</td>
                    <td>{p.provider === 'manual' ? t('manual') : p.provider === 'konnect' ? 'Konnect' : 'Flouci'}</td>
                    <td className="text-end font-semibold">{dt(p.amount / 1000)} DT</td>
                    <td className={`text-end font-bold ${p.status === 'paid' ? 'text-emerald-600' : p.status === 'failed' ? 'text-red-600' : 'text-amber-600'}`}>{t(`p_${p.status}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
