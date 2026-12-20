/**
 * Appels des routes « Commercial+ » côté client : distingue l'erreur de schéma (503 DB_SCHEMA_DRIFT,
 * migration non exécutée) des autres erreurs pour afficher un bandeau explicatif.
 */
import { apiErrorMessage } from '@/lib/zod-helpers'

export type PlusResult<T> =
  | { ok: true; data: T; status: number }
  | { ok: false; status: number; error: string; drift: boolean; migration: string | null; data: unknown }

export async function plusFetch<T>(url: string, init?: RequestInit, fallback = 'Erreur'): Promise<PlusResult<T>> {
  try {
    const res = await fetch(url, init?.body && !init.headers ? { ...init, headers: { 'Content-Type': 'application/json' } } : init)
    const data = await res.json().catch(() => null)
    if (res.ok) return { ok: true, data: data as T, status: res.status }
    const d = (data ?? {}) as { code?: unknown; migration?: unknown }
    const drift = res.status === 503 && d.code === 'DB_SCHEMA_DRIFT'
    return { ok: false, status: res.status, error: apiErrorMessage(data, fallback), drift, migration: drift && typeof d.migration === 'string' ? d.migration : null, data }
  } catch {
    return { ok: false, status: 0, error: fallback, drift: false, migration: null, data: null }
  }
}

export const jsonBody = (method: string, body: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
