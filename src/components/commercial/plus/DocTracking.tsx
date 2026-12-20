'use client'

/**
 * Briques d'interface du suivi des documents : onglets de statut, filtre / vue par mois,
 * badge de statut de suivi et boutons de transition (envoyé, accepté, refusé…).
 */
import { useState } from 'react'
import { useLocale } from 'next-intl'
import { CalendarDays, Rows3 } from 'lucide-react'
import { useCommercialPlus } from './useCommercialPlus'
import { availableActions, monthKey, type StatusAction } from '@/lib/commercial/document-status'

export const TRACKING_COLORS: Record<string, string> = {
  DRAFT: 'bg-stone-100 dark:bg-zinc-800 text-stone-600 dark:text-zinc-400',
  PENDING: 'bg-amber-100 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400',
  SENT: 'bg-purple-100 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400',
  RECEIVED: 'bg-sky-100 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400',
  ACCEPTED: 'bg-emerald-100 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  CONVERTED: 'bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400',
  CONFIRMED: 'bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400',
  VALIDATED: 'bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400',
  PARTIALLY_PAID: 'bg-sky-100 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400',
  PAID: 'bg-emerald-100 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  OVERDUE: 'bg-red-100 dark:bg-red-500/10 text-red-700 dark:text-red-400',
  EXPIRED: 'bg-orange-100 dark:bg-orange-500/10 text-orange-700 dark:text-orange-400',
  REJECTED: 'bg-red-100 dark:bg-red-500/10 text-red-600 dark:text-red-400',
  CANCELLED: 'bg-red-100 dark:bg-red-500/10 text-red-600 dark:text-red-400',
}

export function TrackingBadge({ status }: { status: string }) {
  const tp = useCommercialPlus()
  return (
    <span className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${TRACKING_COLORS[status] || TRACKING_COLORS.DRAFT}`}>
      {tp(`status.${status}`)}
    </span>
  )
}

export function StatusTabs({ tabs, counts, value, onChange }: {
  tabs: string[]; counts: Record<string, number>; value: string; onChange: (tab: string) => void
}) {
  const tp = useCommercialPlus()
  const all = ['ALL', ...tabs]
  return (
    <div role="tablist" aria-label={tp('common.status_tabs')} className="flex gap-1 overflow-x-auto pb-1 border-b border-stone-200 dark:border-zinc-800">
      {all.map(tab => {
        const active = value === tab
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab)}
            className={`shrink-0 flex items-center gap-2 px-4 py-2 rounded-t-xl text-xs font-black uppercase tracking-wider border-b-2 -mb-px transition-all ${active
              ? 'border-teal-500 text-teal-700 dark:text-teal-400 bg-teal-50/60 dark:bg-teal-500/5'
              : 'border-transparent text-stone-500 dark:text-zinc-500 hover:text-stone-800 dark:hover:text-zinc-300'}`}
          >
            {tab === 'ALL' ? tp('common.all') : tp(`status.${tab}`)}
            <span className={`min-w-5 px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-teal-600 text-white' : 'bg-stone-100 dark:bg-zinc-800 text-stone-500 dark:text-zinc-400'}`}>
              {counts[tab] ?? 0}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Libellé « décembre 2026 » d'une clé AAAA-MM. */
export function useMonthLabel() {
  const locale = useLocale()
  const loc = locale === 'ar' ? 'ar-TN' : locale === 'en' ? 'en-GB' : 'fr-FR'
  return (key: string) => {
    const m = /^(\d{4})-(\d{2})$/.exec(key)
    if (!m) return key
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  }
}

/** Filtre par mois (mois présents dans la liste) + bascule « vue par mois » (regroupement). */
export function MonthControls({ dates, month, onMonth, grouped, onGrouped }: {
  dates: Array<string | Date | null | undefined>
  month: string
  onMonth: (m: string) => void
  grouped: boolean
  onGrouped: (g: boolean) => void
}) {
  const tp = useCommercialPlus()
  const label = useMonthLabel()
  const months = [...new Set(dates.map(d => monthKey(d)).filter(k => k !== '—'))].sort().reverse()
  return (
    <div className="flex items-center gap-2">
      <div className="relative">
        <CalendarDays className="w-4 h-4 absolute start-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
        <select
          value={month}
          onChange={e => onMonth(e.target.value)}
          aria-label={tp('common.month')}
          className="ps-9 pe-8 py-2.5 border border-stone-200 dark:border-zinc-800 rounded-xl text-sm font-bold text-stone-600 dark:text-zinc-400 bg-white dark:bg-zinc-900 shadow-sm appearance-none cursor-pointer"
        >
          <option value="ALL">{tp('common.all_months')}</option>
          {months.map(m => <option key={m} value={m}>{label(m)}</option>)}
        </select>
      </div>
      <button
        type="button"
        onClick={() => onGrouped(!grouped)}
        aria-pressed={grouped}
        title={tp('common.by_month')}
        className={`flex items-center gap-2 px-3 py-2.5 border rounded-xl text-xs font-black uppercase tracking-wider shadow-sm transition-all ${grouped
          ? 'bg-teal-600 text-white border-transparent'
          : 'border-stone-200 dark:border-zinc-800 text-stone-600 dark:text-zinc-400 bg-white dark:bg-zinc-900 hover:bg-stone-50 dark:hover:bg-zinc-800'}`}
      >
        <Rows3 className="w-4 h-4" /> {tp('common.by_month')}
      </button>
    </div>
  )
}

/** Boutons de transition de statut d'un document de vente (POST /api/commercial/documents/:id/status). */
export function StatusActionButtons({ doc, onChanged }: { doc: { id: string; type: string; status: string }; onChanged: () => void }) {
  const tp = useCommercialPlus()
  const [busy, setBusy] = useState(false)
  const actions = availableActions(doc.type, doc.status)
  if (!actions.length) return null
  const run = async (action: StatusAction) => {
    if ((action === 'CANCEL' || action === 'REJECT') && !confirm(tp('actions.confirm', { action: tp(`actions.${action}`) }))) return
    setBusy(true)
    try {
      const res = await fetch(`/api/commercial/documents/${encodeURIComponent(doc.id)}/status`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => null)
        alert(d?.error || tp('common.error_generic'))
      }
      onChanged()
    } finally { setBusy(false) }
  }
  return (
    <>
      {actions.map(a => (
        <button
          key={a}
          type="button"
          disabled={busy}
          onClick={() => run(a)}
          className="px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border border-stone-200 dark:border-zinc-700 text-stone-600 dark:text-zinc-300 hover:bg-teal-50 dark:hover:bg-teal-500/10 hover:text-teal-700 disabled:opacity-50"
        >
          {tp(`actions.${a}`)}
        </button>
      ))}
    </>
  )
}
