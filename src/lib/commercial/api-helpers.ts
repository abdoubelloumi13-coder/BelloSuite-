/**
 * Aides des routes « Commercial+ » (parité Triodax) : erreurs de schéma explicites et
 * erreurs métier normalisées.
 */
import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/errors'

export const COMMERCIAL_PLUS_MIGRATION = 'supabase/migrations/20261218120000_commercial_triodax_parity.sql'

/** P2021 (table absente) / P2022 (colonne absente) → 503 avec un message clair et la migration à exécuter. */
export function commercialSchemaDrift(err: unknown): NextResponse | null {
  const e = err as { code?: unknown; meta?: { column?: unknown; table?: unknown; modelName?: unknown } } | null
  if (!e || (e.code !== 'P2022' && e.code !== 'P2021')) return null
  const what = e.code === 'P2022'
    ? `colonne manquante ${String(e.meta?.column ?? '')}`.trim()
    : `table manquante ${String(e.meta?.table ?? e.meta?.modelName ?? '')}`.trim()
  console.error('[commercial+] dérive schéma/base :', what)
  return NextResponse.json({
    error: `La base de données n'est pas à jour (${what}). L'administrateur doit exécuter la migration ${COMMERCIAL_PLUS_MIGRATION}.`,
    code: 'DB_SCHEMA_DRIFT',
    migration: COMMERCIAL_PLUS_MIGRATION,
  }, { status: 503 })
}

export function commercialApiError(err: unknown, operation: string): NextResponse {
  return commercialSchemaDrift(err) ?? handleApiError(err, operation)
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json()
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export const invalidJson = () => NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
