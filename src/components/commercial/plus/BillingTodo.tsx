'use client'

/**
 * Tableau de bord facturation : bloc « À faire » (factures impayées, factures fournisseur à régler,
 * devis en attente de réponse, brouillons) et Top 5 clients — GET /api/commercial/dashboard.
 */
import { useEffect, useState } from 'react'
import { useLocale } from 'next-intl'
import { AlertTriangle, Crown, FilePenLine, FileQuestion, HandCoins, Loader2, Wallet } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useCommercialPlus } from './useCommercialPlus'
import { SchemaDriftBanner } from './SchemaDriftBanner'
import { plusFetch } from './api'
import type { BillingTodo as Todo, TodoBucket, TopClient } from '@/lib/commercial/billing-dashboard'

type Dashboard = { todo: Todo; topClients: TopClient[] }

/** Lien vers le document d'une ligne « À faire ». */
export function todoHref(kind: string, id: string): string {
  switch (kind) {
    case 'SUPPLIER_INVOICE': return `/commercial/documents/supplier-invoices/${id}`
    case 'SUPPLIER_ORDER': return `/commercial/documents/supplier-orders/${id}`
    case 'SUPPLIER_QUOTE': return '/commercial/documents/supplier-quotes'
    case 'QUOTE': return '/commercial/documents/estimates'
    case 'ORDER': return '/commercial/documents/client-orders'
    case 'DELIVERY_NOTE': return '/commercial/documents/delivery-notes'
    default: return `/commercial/invoices/${id}`
  }
}

export function BillingTodo({ year }: { year?: number | null }) {
  const tp = useCommercialPlus()
  const locale = useLocale()
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState('')
  const [drift, setDrift] = useState<{ migration: string | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const loc = locale === 'ar' ? 'ar-TN' : locale === 'en' ? 'en-GB' : 'fr-TN'
  const fmt = (v: number) => v.toLocaleString(loc, { minimumFractionDigits: 3, maximumFractionDigits: 3 })

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    plusFetch<Dashboard>(`/api/commercial/dashboard${year ? `?year=${year}` : ''}`, undefined, tp('common.error_generic')).then(r => {
      if (cancelled) return
      if (r.ok) { setData(r.data); setError(''); setDrift(null) }
      else if (r.drift) setDrift({ migration: r.migration })
      else setError(r.error)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [year]) // eslint-disable-line react-hooks/exhaustive-deps

  const buckets: Array<{ key: keyof Todo; icon: typeof Wallet; tone: string }> = [
    { key: 'unpaidInvoices', icon: Wallet, tone: 'text-red-600 bg-red-50 dark:bg-red-500/10' },
    { key: 'supplierInvoicesToPay', icon: HandCoins, tone: 'text-amber-600 bg-amber-50 dark:bg-amber-500/10' },
    { key: 'quotesAwaitingAnswer', icon: FileQuestion, tone: 'text-purple-600 bg-purple-50 dark:bg-purple-500/10' },
    { key: 'drafts', icon: FilePenLine, tone: 'text-stone-600 bg-stone-100 dark:bg-zinc-800' },
  ]

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
      <section className="xl:col-span-2 bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-100 dark:border-zinc-800 shadow-sm p-6 space-y-4 text-start" aria-labelledby="todo-title">
        <h2 id="todo-title" className="text-xl font-black text-zinc-900 dark:text-white">{tp('dashboard.todo')}</h2>
        {drift && <SchemaDriftBanner migration={drift.migration} />}
        {error && <p role="alert" className="text-sm font-bold text-red-600">{error}</p>}
        {loading ? <Loader2 className="w-6 h-6 animate-spin text-teal-500" /> : data && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {buckets.map(({ key, icon: Icon, tone }) => {
              const b = data.todo[key] as TodoBucket & { overdueCount?: number; overdueAmount?: number }
              return (
                <div key={key} className="rounded-2xl border border-zinc-100 dark:border-zinc-800 p-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <span className={`p-2 rounded-xl ${tone}`}><Icon className="w-4 h-4" /></span>
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-sm text-zinc-900 dark:text-white">{tp(`dashboard.buckets.${key}`)}</p>
                      <p className="text-xs text-zinc-500">{tp('dashboard.bucket_summary', { count: b.count, amount: fmt(b.amount) })}</p>
                    </div>
                  </div>
                  {key === 'unpaidInvoices' && (b.overdueCount ?? 0) > 0 && (
                    <p className="flex items-center gap-2 text-xs font-bold text-red-600"><AlertTriangle className="w-3.5 h-3.5" /> {tp('dashboard.overdue', { count: b.overdueCount ?? 0, amount: fmt(b.overdueAmount ?? 0) })}</p>
                  )}
                  {b.items.length === 0 ? (
                    <p className="text-xs text-zinc-400">{tp('dashboard.nothing')}</p>
                  ) : (
                    <ul className="space-y-1">
                      {b.items.map(it => (
                        <li key={`${it.kind}-${it.id}`}>
                          <Link href={todoHref(it.kind, it.id)} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800">
                            <span className="min-w-0 truncate"><span className="font-mono font-bold">{it.number}</span> <span className="text-zinc-500">{it.party ?? ''}</span></span>
                            <span className="shrink-0 font-mono tabular-nums">{fmt(it.amount)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-zinc-900 rounded-[2.5rem] border border-zinc-100 dark:border-zinc-800 shadow-sm p-6 space-y-4 text-start" aria-labelledby="top-title">
        <h2 id="top-title" className="text-xl font-black text-zinc-900 dark:text-white flex items-center gap-2"><Crown className="w-5 h-5 text-amber-500" /> {tp('dashboard.top_clients')}</h2>
        <p className="text-xs text-zinc-400 font-bold uppercase tracking-widest">{year ? tp('dashboard.top_clients_year', { year }) : tp('dashboard.top_clients_all')}</p>
        {loading ? <Loader2 className="w-6 h-6 animate-spin text-teal-500" /> : !data || data.topClients.length === 0 ? (
          <p className="text-sm text-zinc-400">{tp('dashboard.no_clients')}</p>
        ) : (
          <ol className="space-y-2">
            {data.topClients.map((c, i) => {
              const max = data.topClients[0]?.revenueHT || 1
              return (
                <li key={c.clientId} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate font-bold text-zinc-800 dark:text-zinc-200">{i + 1}. {c.name}</span>
                    <span className="shrink-0 font-mono tabular-nums text-zinc-900 dark:text-white">{fmt(c.revenueHT)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div className="h-full bg-teal-500 rounded-full" style={{ width: `${Math.max(4, (c.revenueHT / max) * 100)}%` }} />
                  </div>
                  <p className="text-[10px] text-zinc-400">{tp('dashboard.client_invoices', { count: c.invoices })}</p>
                </li>
              )
            })}
          </ol>
        )}
      </section>
    </div>
  )
}
