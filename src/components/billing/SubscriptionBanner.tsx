'use client'
/** Bandeau d'échéance (essai ou abonnement) affiché en haut de l'espace entreprise. */
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/routing'
import { AlertTriangle, Clock, Lock } from 'lucide-react'
import { useSession } from '@/hooks/useSession'

interface State { status: 'trial' | 'active' | 'manual'; access: 'ok' | 'due_soon' | 'grace' | 'locked'; daysLeft: number | null; canPay: boolean }

export default function SubscriptionBanner() {
  const t = useTranslations('Billing')
  const pathname = usePathname()
  const { tenantId } = useSession()
  const [s, setS] = useState<State | null>(null)

  useEffect(() => {
    if (!tenantId) return
    fetch(`/api/billing?tenantId=${encodeURIComponent(tenantId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => j && setS({ status: j.status, access: j.access, daysLeft: j.daysLeft, canPay: j.canPay }))
      .catch(() => {})
  }, [tenantId, pathname])

  if (!s || s.access === 'ok' || s.status === 'manual' || pathname?.startsWith('/billing')) return null
  const what = t(s.status === 'trial' ? 'what_trial' : 'what_active')
  const locked = s.access === 'locked'
  const Icon = locked ? Lock : s.access === 'grace' ? AlertTriangle : Clock
  const text = locked ? t('banner_locked') : s.access === 'grace' ? t('banner_grace', { what }) : t('banner_due_soon', { what, days: Math.max(0, s.daysLeft ?? 0) })
  return (
    <div role="status" className={`mb-6 p-4 rounded-2xl border flex flex-wrap items-center gap-3 text-sm font-semibold ${locked ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
      <Icon className="w-5 h-5 shrink-0" />
      <span className="grow">{text}</span>
      {s.canPay && <Link href="/billing" className={`px-4 py-2 rounded-xl text-white font-bold ${locked ? 'bg-red-600' : 'bg-amber-600'}`}>{t('pay_now')}</Link>}
    </div>
  )
}
