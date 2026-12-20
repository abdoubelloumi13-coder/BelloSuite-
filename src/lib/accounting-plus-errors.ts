/**
 * Fonctionnalités comptables ajoutées par la migration 20261218100000_accounting_triodax_parity.sql
 * (modèles de saisie, écritures récurrentes, budgets). Tant que la migration n'est pas appliquée,
 * Prisma lève P2021 (table absente) / P2022 (colonne absente) : on renvoie un message clair (503)
 * au lieu d'une erreur 500 générique, sans impacter les autres pages de la comptabilité.
 */
import { BusinessError } from '@/lib/errors'

export const ACCOUNTING_PLUS_MIGRATION = '20261218100000_accounting_triodax_parity.sql'
export const MIGRATION_REQUIRED_CODE = 'MIGRATION_REQUIRED'
export const MIGRATION_REQUIRED_MESSAGE =
  `Fonctionnalité non activée : la migration ${ACCOUNTING_PLUS_MIGRATION} n'a pas encore été appliquée (Supabase → SQL Editor).`

/** P2021 / P2022 (client Prisma) ou 42P01 / 42703 (SQL brut). */
export function isMissingTableError(e: unknown): boolean {
  const err = e as { code?: string; meta?: { code?: string; message?: string }; message?: string } | null
  if (!err || typeof err !== 'object') return false
  if (err.code === 'P2021' || err.code === 'P2022') return true
  if (err.code === 'P2010' && (err.meta?.code === '42P01' || err.meta?.code === '42703')) return true
  return /relation "?[\w."]+"? does not exist|table `?[\w.]+`? does not exist/i.test(err.message || '')
}

export function migrationRequiredError() {
  return new BusinessError(MIGRATION_REQUIRED_MESSAGE, 503, { code: MIGRATION_REQUIRED_CODE, migration: ACCOUNTING_PLUS_MIGRATION })
}

/** Exécute `fn` et convertit une table absente en erreur métier 503 « migration requise ». */
export async function withAccountingPlusTables<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (isMissingTableError(e)) throw migrationRequiredError()
    throw e
  }
}
