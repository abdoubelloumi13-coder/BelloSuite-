'use client'

/**
 * Briques communes des pages Paie « parité Triodax » (mouvements, journal, virements, documents, congés,
 * organisation, bulletin imprimable) : chargement JSON avec détection de la migration manquante (503),
 * bandeau explicatif, sélecteur de période, format des montants, styles d'impression.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Printer, Download } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/routing'
import { apiErrorMessage } from '@/lib/zod-helpers'

export interface ApiState<T> {
  data: T | null
  loading: boolean
  error: string
  /** true si l'API a répondu 503 (tables de la migration 20261218110000 absentes) */
  migrationRequired: boolean
  reload: () => Promise<void>
}

/** GET JSON ; url null = pas encore prêt (session en cours de chargement). */
export function useApi<T>(url: string | null, fallbackError: string): ApiState<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [migrationRequired, setMigrationRequired] = useState(false)

  const reload = useCallback(async () => {
    if (!url) return
    setLoading(true)
    setError('')
    try {
      const res = await fetch(url)
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setMigrationRequired(res.status === 503 || Boolean(json?.migrationRequired))
        setError(apiErrorMessage(json, fallbackError))
        setData(null)
      } else {
        setMigrationRequired(false)
        setData(json as T)
      }
    } catch {
      setError(fallbackError)
    } finally {
      setLoading(false)
    }
  }, [url, fallbackError])

  useEffect(() => {
    const id = setTimeout(() => { void reload() }, 0)
    return () => clearTimeout(id)
  }, [reload])

  return { data, loading, error, migrationRequired, reload }
}

/** Envoi JSON (POST / PUT / PATCH / DELETE) → { ok, data, error, migrationRequired }. */
export async function sendJson(url: string, method: string, body?: unknown, fallbackError = 'Erreur') {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => null)
    return { ok: res.ok, data, error: res.ok ? '' : apiErrorMessage(data, fallbackError), migrationRequired: res.status === 503 }
  } catch {
    return { ok: false, data: null, error: fallbackError, migrationRequired: false }
  }
}

/** Bandeau : migration manquante (503) ou erreur simple. */
export function ApiAlert({ error, migrationRequired }: { error: string; migrationRequired?: boolean }) {
  const t = useTranslations('PayrollPlus.common')
  if (!error) return null
  if (migrationRequired) {
    return (
      <div role="alert" className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm flex gap-3 print:hidden">
        <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" />
        <div className="space-y-1">
          <p className="font-semibold">{t('migration_title')}</p>
          <p>{t('migration_body')}</p>
          <p className="font-mono text-xs break-all" dir="ltr">supabase/migrations/20261218110000_hr_triodax_parity.sql</p>
          <details className="text-xs text-amber-700"><summary className="cursor-pointer">{t('technical_detail')}</summary><p dir="ltr" className="mt-1">{error}</p></details>
        </div>
      </div>
    )
  }
  return <div role="alert" className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium print:hidden">{error}</div>
}

export function Notice({ text }: { text: string }) {
  if (!text) return null
  return <div role="status" className="p-4 rounded-xl border border-teal-200 bg-teal-50 text-teal-800 text-sm print:hidden">{text}</div>
}

/** Montant en dinars, 3 décimales, selon la langue de l'interface. */
export function useFmt() {
  const t = useTranslations('PayrollPlus.common')
  const locale = t('number_locale')
  return useCallback((v: unknown) => Number(v ?? 0).toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 }), [locale])
}

export function PeriodPicker({ month, year, onMonth, onYear, hideMonth }: {
  month?: number; year: number; onMonth?: (m: number) => void; onYear: (y: number) => void; hideMonth?: boolean
}) {
  const t = useTranslations('PayrollPlus.common')
  const tm = useTranslations('Commercial.months')
  const now = new Date().getFullYear()
  return (
    <div className="flex items-center gap-2 print:hidden">
      <label className="text-sm font-medium text-gray-700">{t('period')}</label>
      {!hideMonth && (
        <select aria-label={t('month')} value={month} onChange={e => onMonth?.(parseInt(e.target.value, 10))} className="px-3 py-2 border rounded-lg text-sm">
          {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{tm(String(m))}</option>)}
        </select>
      )}
      <select aria-label={t('year')} value={year} onChange={e => onYear(parseInt(e.target.value, 10))} className="px-3 py-2 border rounded-lg text-sm">
        {Array.from({ length: 6 }, (_, i) => now - 4 + i).map(y => <option key={y} value={y}>{y}</option>)}
      </select>
    </div>
  )
}

/** En-tête de page : titre, sous-titre, retour vers la paie, actions. */
export function PageHeader({ title, subtitle, back = '/hr/paie', children }: { title: string; subtitle?: string; back?: string; children?: React.ReactNode }) {
  const t = useTranslations('PayrollPlus.common')
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
      <div>
        <Link href={back} className="text-xs text-teal-700 hover:underline">← {t('back')}</Link>
        <h1 className="text-2xl font-bold text-gray-900 mt-1">{title}</h1>
        {subtitle && <p className="text-gray-500 text-sm">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  )
}

export function PrintButton({ disabled }: { disabled?: boolean }) {
  const t = useTranslations('PayrollPlus.common')
  return (
    <button type="button" onClick={() => window.print()} disabled={disabled} className="disabled:opacity-50 flex items-center gap-2 px-4 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg">
      <Printer className="w-4 h-4" /> {t('print')}
    </button>
  )
}

export function CsvLink({ href, label, disabled }: { href: string; label?: string; disabled?: boolean }) {
  const t = useTranslations('PayrollPlus.common')
  if (disabled) {
    return <span className="opacity-50 flex items-center gap-2 px-4 py-2 text-sm bg-white border rounded-lg"><Download className="w-4 h-4" /> {label ?? t('csv')}</span>
  }
  return (
    <a href={href} className="flex items-center gap-2 px-4 py-2 text-sm bg-white border hover:bg-gray-50 rounded-lg">
      <Download className="w-4 h-4" /> {label ?? t('csv')}
    </a>
  )
}

/** N'imprime que la zone #hr-print (masque menu, en-têtes et boutons). */
export function PrintStyles({ landscape }: { landscape?: boolean }) {
  return (
    <style>{`@media print {
      @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 12mm }
      body * { visibility: hidden }
      #hr-print, #hr-print * { visibility: visible }
      #hr-print { position: absolute; top: 0; left: 0; right: 0; border: 0 !important; box-shadow: none !important; padding: 0 !important }
    }`}</style>
  )
}

export interface CompanyHeader {
  name: string
  matriculeFiscal?: string | null
  address?: string | null
  city?: string | null
  zipCode?: string | null
  phone?: string | null
  email?: string | null
}

/** Bloc entreprise en tête des états imprimés. */
export function CompanyBlock({ company, mfLabel = 'MF' }: { company?: CompanyHeader | null; mfLabel?: string }) {
  if (!company) return null
  const addr = [company.address, [company.zipCode, company.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return (
    <div className="text-sm text-gray-700 space-y-0.5">
      <p className="text-base font-bold text-gray-900">{company.name}</p>
      {company.matriculeFiscal && <p>{mfLabel} : {company.matriculeFiscal}</p>}
      {addr && <p>{addr}</p>}
      {(company.phone || company.email) && <p>{[company.phone, company.email].filter(Boolean).join(' — ')}</p>}
    </div>
  )
}

export const inputCls = 'w-full px-3 py-2 border rounded-lg text-sm bg-white'
export const btnPrimary = 'disabled:opacity-50 flex items-center justify-center gap-2 px-4 py-2 text-sm bg-teal-600 hover:bg-teal-700 text-white rounded-lg'
export const btnSecondary = 'disabled:opacity-50 flex items-center gap-2 px-4 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg'
export const thCls = 'px-3 py-2 text-start text-xs font-semibold text-gray-600 uppercase'
export const thNum = 'px-3 py-2 text-end text-xs font-semibold text-gray-600 uppercase'
export const tdCls = 'px-3 py-2 text-sm text-gray-800'
export const tdNum = 'px-3 py-2 text-sm text-end tabular-nums text-gray-800'
