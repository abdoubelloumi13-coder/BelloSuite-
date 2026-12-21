/**
 * Accès base des fonctionnalités Paie « parité Triodax » (mouvements, primes, 13e mois, lignes de bulletin,
 * paramètres RH, départements / postes). Toutes les requêtes sont filtrées par tenantId.
 * Les tables sont créées par supabase/migrations/20261218110000_hr_triodax_parity.sql : tant qu'elle n'est pas
 * exécutée, la génération de paie continue de fonctionner comme avant (sans primes ni retenues automatiques).
 */
import { prisma } from '@/lib/db'
import { NextResponse } from 'next/server'
import {
  appliedByMovement, hrPlusSchemaError, hrSettingsFromRecord, DEFAULT_HR_SETTINGS,
  type BonusRecord, type EmployeeMovementContext, type HrPayrollSettings, type MovementRecord,
} from '@/lib/payroll-movements'
import { payrollParamsFromRecord, type PayrollParams } from '@/lib/payroll'

/** Réponse 503 explicite si la migration manque, sinon 500 générique (journalisée). */
export function hrPlusErrorResponse(err: unknown, context: string): NextResponse {
  const schema = hrPlusSchemaError(err)
  if (schema) return NextResponse.json({ error: schema, migrationRequired: true }, { status: 503 })
  const code = (err as { code?: string })?.code
  if (code === 'P2002') return NextResponse.json({ error: `${context} : cet élément existe déjà` }, { status: 409 })
  if (code === 'P2025') return NextResponse.json({ error: `${context} : élément introuvable` }, { status: 404 })
  console.error(`[hr-plus] ${context}`, err)
  return NextResponse.json({ error: `${context} : erreur inattendue du serveur` }, { status: 500 })
}

export async function loadPayrollParams(tenantId: string): Promise<PayrollParams> {
  let rec: Record<string, unknown> | null = null
  try {
    rec = (await prisma.paieParameters.findUnique({ where: { tenantId } })) as unknown as Record<string, unknown> | null
  } catch (e) {
    console.warn('Paramètres de paie illisibles, valeurs 2026 par défaut :', e)
  }
  return payrollParamsFromRecord(rec)
}

/** Début d'activité déclaré pour la prise en charge CNSS de l'État (LF 2027, art. 14) : Tenant.settings.payroll. */
export async function getStateCnssSupportStart(tenantId: string): Promise<string | null> {
  try {
    const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
    const v = ((t?.settings as Record<string, any> | null)?.payroll ?? {}).stateCnssSupportStart
    return typeof v === 'string' && v ? v : null
  } catch {
    return null
  }
}

export async function setStateCnssSupportStart(tenantId: string, value: string | null): Promise<void> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
  const cur = (t?.settings as Record<string, any> | null) ?? {}
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: { ...cur, payroll: { ...(cur.payroll ?? {}), stateCnssSupportStart: value } } as any },
  })
}

/** Paramètres RH (lève si la table manque). */
export async function getHrSettings(tenantId: string): Promise<HrPayrollSettings> {
  const rec = await prisma.hrPayrollSettings.findUnique({ where: { tenantId } })
  return hrSettingsFromRecord(rec as unknown as Record<string, unknown> | null)
}

/** Paramètres RH tolérants : défauts si la table manque. */
export async function getHrSettingsSafe(tenantId: string): Promise<{ settings: HrPayrollSettings; available: boolean }> {
  try {
    return { settings: await getHrSettings(tenantId), available: true }
  } catch (e) {
    if (hrPlusSchemaError(e)) return { settings: { ...DEFAULT_HR_SETTINGS }, available: false }
    throw e
  }
}

/**
 * Contexte des mouvements pour la génération d'un mois : primes actives, avances / prêts actifs,
 * retenues déjà appliquées sur les AUTRES mois (bulletins non annulés).
 * Renvoie null (et un avertissement) si les tables n'existent pas encore.
 */
export async function loadMovementContexts(
  tenantId: string,
  employeeIds: string[],
  month: number,
  year: number,
): Promise<{ contexts: Map<string, EmployeeMovementContext> | null; warning?: string }> {
  try {
    const [settings, bonuses, movements] = await Promise.all([
      getHrSettings(tenantId),
      prisma.employeeBonus.findMany({ where: { tenantId, employeeId: { in: employeeIds }, isActive: true } }),
      prisma.payrollMovement.findMany({ where: { tenantId, employeeId: { in: employeeIds }, status: 'ACTIVE' } }),
    ])
    const movementIds = movements.map(m => m.id)
    const lines = movementIds.length
      ? await prisma.paySlipLine.findMany({
          where: {
            tenantId,
            movementId: { in: movementIds },
            payslip: { statut: { not: 'CANCELLED' } },
            NOT: { AND: [{ mois: month }, { annee: year }] },
          },
          select: { movementId: true, amount: true },
        })
      : []
    const applied = appliedByMovement(lines)
    const contexts = new Map<string, EmployeeMovementContext>()
    for (const id of employeeIds) {
      contexts.set(id, {
        settings,
        bonuses: bonuses.filter(b => b.employeeId === id) as unknown as BonusRecord[],
        movements: movements.filter(m => m.employeeId === id) as unknown as MovementRecord[],
        appliedElsewhere: applied,
      })
    }
    return { contexts }
  } catch (e) {
    const schema = hrPlusSchemaError(e)
    if (schema) {
      console.warn('[hr-plus] tables absentes, paie générée sans primes ni retenues automatiques')
      return { contexts: null, warning: `Primes, 13e mois, avances et prêts non appliqués — ${schema}` }
    }
    throw e
  }
}

/** Remplace les lignes automatiques d'un bulletin. */
export async function replacePayslipLines(
  tenantId: string,
  payslip: { id: string; employeeId: string; mois: number; annee: number },
  lines: Array<{ kind: string; label: string; amount: number; taxable: boolean; cnss: boolean; exceptional: boolean; movementId: string | null; bonusId: string | null }>,
) {
  await prisma.$transaction([
    prisma.paySlipLine.deleteMany({ where: { tenantId, payslipId: payslip.id } }),
    ...(lines.length
      ? [prisma.paySlipLine.createMany({
          data: lines.map(l => ({ ...l, tenantId, payslipId: payslip.id, employeeId: payslip.employeeId, mois: payslip.mois, annee: payslip.annee })),
        })]
      : []),
  ])
}

/** Lignes automatiques d'un bulletin ([] si la table manque). */
export async function getPayslipLinesSafe(tenantId: string, payslipId: string) {
  try {
    return await prisma.paySlipLine.findMany({ where: { tenantId, payslipId }, orderBy: { createdAt: 'asc' } })
  } catch (e) {
    if (hrPlusSchemaError(e)) return []
    throw e
  }
}

/** Reste dû par mouvement (prêts / avances) = montant − retenues sur bulletins non annulés. */
export async function movementsWithRemaining(tenantId: string, where: { employeeId?: string } = {}) {
  const movements = await prisma.payrollMovement.findMany({
    where: { tenantId, ...where },
    include: { employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } } },
    orderBy: [{ startYear: 'desc' }, { startMonth: 'desc' }, { createdAt: 'desc' }],
  })
  const ids = movements.map(m => m.id)
  const lines = ids.length
    ? await prisma.paySlipLine.findMany({
        where: { tenantId, movementId: { in: ids }, payslip: { statut: { not: 'CANCELLED' } } },
        select: { movementId: true, amount: true, mois: true, annee: true },
      })
    : []
  const applied = appliedByMovement(lines)
  return movements.map(m => {
    const repaid = applied[m.id] ?? 0
    const remaining = Math.max(0, Math.round((Number(m.amount) - repaid) * 1000) / 1000)
    return { ...m, repaid, remaining, settled: remaining <= 0, linesCount: lines.filter(l => l.movementId === m.id).length }
  })
}

// ─── Utilitaires des routes ─────────────────────────────────────────────

/** Validation zod → données ou réponse 400 avec les messages français réunis. */
export function parseInput<T extends import('zod').ZodTypeAny>(schema: T, body: unknown): import('zod').infer<T> | NextResponse {
  const r = schema.safeParse(body)
  if (r.success) return r.data
  const msg = r.error.issues.map(i => i.message).join(' ; ')
  return NextResponse.json({ error: msg || 'Données invalides', details: r.error.issues }, { status: 400 })
}

/** Période ?month=&year= (mois en cours par défaut). */
export function periodFromSearch(sp: URLSearchParams): { month: number; year: number } {
  const now = new Date()
  const m = parseInt(sp.get('month') || '', 10)
  const y = parseInt(sp.get('year') || '', 10)
  return {
    month: Number.isInteger(m) && m >= 1 && m <= 12 ? m : now.getMonth() + 1,
    year: Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.getFullYear(),
  }
}

export function csvResponse(csv: string, filename: string): NextResponse {
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`,
      'Cache-Control': 'no-store',
    },
  })
}
