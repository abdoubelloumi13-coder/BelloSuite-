'use client'

/**
 * Briques partagées des pages Comptabilité « plus » (modèles, récurrentes, balance âgée, budgets, à-nouveaux) :
 * appel d'API tolérant, détection de la réponse 503 MIGRATION_REQUIRED, téléchargement de fichiers, date locale.
 */
import { AlertTriangle, Database } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { apiErrorMessage } from '@/lib/zod-helpers'

export const MIGRATION_CODE = 'MIGRATION_REQUIRED'

export interface ApiResult<T> {
  ok: boolean
  status: number
  data: T | null
  /** La migration SQL des tables n'est pas appliquée (503 MIGRATION_REQUIRED). */
  migration: boolean
  error: string
}

export function isMigrationResponse(status: number, json: unknown): boolean {
  return status === 503 && !!json && typeof json === 'object' && (json as { code?: unknown }).code === MIGRATION_CODE
}

/** fetch JSON : ne lève jamais, renvoie un résultat exploitable par l'interface. */
export async function apiJson<T>(url: string, init?: RequestInit & { json?: unknown }, fallback = 'Erreur'): Promise<ApiResult<T>> {
  try {
    const { json: body, ...rest } = init ?? {}
    const res = await fetch(url, body === undefined ? rest : {
      ...rest,
      headers: { 'Content-Type': 'application/json', ...(rest.headers ?? {}) },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    const migration = isMigrationResponse(res.status, data)
    return { ok: res.ok, status: res.status, data: res.ok ? (data as T) : null, migration, error: res.ok ? '' : apiErrorMessage(data, `${fallback} (HTTP ${res.status})`) }
  } catch {
    return { ok: false, status: 0, data: null, migration: false, error: fallback }
  }
}

/** Télécharge un fichier renvoyé par l'API (CSV, FEC). Renvoie un message d'erreur ou '' en cas de succès. */
export async function downloadFile(url: string, fallbackName: string, fallbackError = 'Erreur'): Promise<string> {
  try {
    const res = await fetch(url)
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      return apiErrorMessage(data, `${fallbackError} (HTTP ${res.status})`)
    }
    const blob = await res.blob()
    const cd = res.headers.get('Content-Disposition') || ''
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] || fallbackName
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
    return ''
  } catch {
    return fallbackError
  }
}

/** Date du jour dans le fuseau du navigateur (AAAA-MM-JJ) — pas toISOString(), qui est en UTC. */
export function localToday(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** AAAA-MM-JJ d'une date ISO renvoyée par l'API (jour civil UTC, comme stocké). */
export const isoDay = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10) : '')

export const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

export function moneyFormatter(locale: string) {
  return (v: number | null | undefined) =>
    new Intl.NumberFormat(`${locale}-TN`, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(Number(v) || 0)
}

export function formatDay(v: string | Date | null | undefined, locale: string) {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(`${locale}-TN`, { timeZone: 'UTC' })
}

export const inputCls = 'bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-teal-500'
export const labelCls = 'text-[10px] font-black text-zinc-500 uppercase tracking-widest block mb-1'
export const cardCls = 'bg-zinc-900/40 border border-zinc-800/50 rounded-[1.5rem] p-6'
export const primaryBtn = 'flex items-center gap-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-500 disabled:bg-zinc-700 disabled:text-zinc-400 text-white rounded-xl font-bold text-sm transition-all'
export const secondaryBtn = 'flex items-center gap-2 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 rounded-xl font-bold text-sm transition-all'

/** Bandeau : la migration SQL n'est pas appliquée. */
export function MigrationBanner() {
  const t = useTranslations('AccountingPlus.common')
  return (
    <div role="alert" className="flex items-start gap-3 px-5 py-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
      <Database className="w-5 h-5 mt-0.5 shrink-0" />
      <div className="space-y-1">
        <p className="font-bold text-sm">{t('migration_title')}</p>
        <p className="text-xs leading-relaxed text-amber-300/90">{t('migration_desc', { file: '\u206620261218100000_accounting_triodax_parity.sql\u2069' })}</p>
      </div>
    </div>
  )
}

export function ErrorBanner({ message }: { message: string }) {
  if (!message) return null
  return (
    <div role="alert" className="flex items-start gap-2 px-4 py-3 rounded-2xl text-sm font-bold bg-red-500/10 text-red-400 border border-red-500/20">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> <span>{message}</span>
    </div>
  )
}

export function SuccessBanner({ message }: { message: string }) {
  if (!message) return null
  return (
    <div role="status" className="px-4 py-3 rounded-2xl text-sm font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">{message}</div>
  )
}

export function Spinner() {
  return <div className="flex justify-center py-10"><span className="animate-spin w-6 h-6 border-2 border-teal-500/30 border-t-teal-500 rounded-full" /></div>
}

export function PageHeader({ icon: Icon, title, subtitle, children }: { icon: React.ComponentType<{ className?: string }>; title: string; subtitle: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-teal-500/10 rounded-2xl"><Icon className="w-6 h-6 text-teal-400" /></div>
        <div>
          <h1 className="text-3xl font-black text-white">{title}</h1>
          <p className="text-zinc-500 text-sm font-medium">{subtitle}</p>
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}
