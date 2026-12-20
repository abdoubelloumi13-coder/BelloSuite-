/**
 * Mouvements de paie (fonctions pures, sans accès base) :
 *  - avances sur salaire (retenues en une fois sur le mois indiqué, reportées tant qu'elles ne sont pas soldées) ;
 *  - prêts (montant, nombre d'échéances, mensualité, reste dû) ;
 *  - primes récurrentes paramétrables par salarié (imposable ou non, soumise CNSS ou non, mensuelle ou annuelle) ;
 *  - 13e mois (switch entreprise, mois de versement, taux, au prorata de l'ancienneté de l'année) ;
 *  - paramètres RH complémentaires (jours de congé acquis par mois, langue du bulletin).
 *
 * Les montants retenus et les primes versées sont enregistrés par bulletin dans PaySlipLine :
 * le reste dû d'un prêt = montant − somme des lignes déjà appliquées (bulletins non annulés).
 */
import { z } from 'zod'
import { roundMillime, type ExtraBonus, type PayrollParams } from '@/lib/payroll'
import { computeEmployeePayslip, type PayrollEmployee, type PayslipVariables } from '@/lib/payroll-payslip'

export const HR_PLUS_MIGRATION = 'supabase/migrations/20261218110000_hr_triodax_parity.sql'

export const MOVEMENT_TYPES = ['ADVANCE', 'LOAN'] as const
export type MovementType = (typeof MOVEMENT_TYPES)[number]
export const MOVEMENT_STATUSES = ['ACTIVE', 'CANCELLED'] as const
export const BONUS_FREQUENCIES = ['MONTHLY', 'ANNUAL'] as const
export type BonusFrequency = (typeof BONUS_FREQUENCIES)[number]
export const LINE_KINDS = ['BONUS', 'THIRTEENTH', 'ADVANCE', 'LOAN'] as const
export type LineKind = (typeof LINE_KINDS)[number]

const n = (v: unknown) => {
  const x = Number(typeof v === 'string' ? v.replace(',', '.') : v ?? 0)
  return Number.isFinite(x) ? x : 0
}
export const monthIndex = (year: number, month: number) => year * 12 + (month - 1)

// ─── Validation des saisies (zod, messages français) ───────────────────

const amount = (label: string) =>
  z.preprocess(v => (typeof v === 'string' ? v.replace(',', '.').trim() : v),
    z.coerce.number({ message: `${label} : nombre attendu` }).positive(`${label} : montant positif attendu`).max(10_000_000, `${label} : montant trop élevé`))
const month = z.coerce.number().int().min(1, 'Mois invalide (1-12)').max(12, 'Mois invalide (1-12)')
const year = z.coerce.number().int().min(2000, 'Année invalide').max(2100, 'Année invalide')
const optText = (max: number) => z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional())

export const movementCreateSchema = z.object({
  employeeId: z.string().min(1, 'Salarié requis'),
  type: z.enum(MOVEMENT_TYPES, { message: 'Type invalide : avance ou prêt' }),
  label: optText(120),
  amount: amount('Montant'),
  installments: z.coerce.number().int('Nombre d\'échéances : entier attendu').min(1, 'Au moins une échéance').max(120, '120 échéances au plus').default(1),
  installmentAmount: z.preprocess(v => (v === '' || v === null ? undefined : typeof v === 'string' ? v.replace(',', '.') : v), z.coerce.number().positive('Mensualité positive attendue').optional()),
  startMonth: month,
  startYear: year,
  grantedAt: optText(30),
  notes: optText(500),
})
export type MovementCreateInput = z.infer<typeof movementCreateSchema>

export const bonusCreateSchema = z.object({
  employeeId: z.string().min(1, 'Salarié requis'),
  label: z.string().trim().min(1, 'Libellé requis').max(120),
  amount: amount('Montant'),
  taxable: z.boolean().default(true),
  cnss: z.boolean().default(true),
  frequency: z.enum(BONUS_FREQUENCIES, { message: 'Périodicité invalide' }).default('MONTHLY'),
  month: z.preprocess(v => (v === '' || v === null ? undefined : v), month.optional()),
  startDate: optText(30),
  endDate: optText(30),
  isActive: z.boolean().default(true),
}).refine(b => b.frequency !== 'ANNUAL' || b.month !== undefined, { message: 'Prime annuelle : mois de versement requis', path: ['month'] })

export const settingsSchema = z.object({
  thirteenthEnabled: z.boolean().optional(),
  thirteenthMonth: month.optional(),
  thirteenthRate: z.coerce.number().min(0, 'Taux du 13e mois : 0 à 200 %').max(200, 'Taux du 13e mois : 0 à 200 %').optional(),
  thirteenthTaxable: z.boolean().optional(),
  thirteenthCnss: z.boolean().optional(),
  leaveDaysPerMonth: z.coerce.number().min(0, 'Jours de congé par mois : 0 à 5').max(5, 'Jours de congé par mois : 0 à 5').optional(),
  payslipLanguage: z.enum(['fr', 'ar'], { message: 'Langue du bulletin : fr ou ar' }).optional(),
})

// ─── Paramètres RH ─────────────────────────────────────────────────────

export interface HrPayrollSettings {
  thirteenthEnabled: boolean
  thirteenthMonth: number
  /** % du salaire de base (100 = un mois de salaire) */
  thirteenthRate: number
  thirteenthTaxable: boolean
  thirteenthCnss: boolean
  /** Jours de congé payé acquis par mois de service (Code du travail : 1 jour/mois) */
  leaveDaysPerMonth: number
  payslipLanguage: 'fr' | 'ar'
}

export const DEFAULT_HR_SETTINGS: HrPayrollSettings = {
  thirteenthEnabled: false,
  thirteenthMonth: 12,
  thirteenthRate: 100,
  thirteenthTaxable: true,
  thirteenthCnss: true,
  leaveDaysPerMonth: 1,
  payslipLanguage: 'fr',
}

export function hrSettingsFromRecord(rec: Record<string, unknown> | null | undefined): HrPayrollSettings {
  const d = DEFAULT_HR_SETTINGS
  if (!rec) return { ...d }
  const bool = (v: unknown, f: boolean) => (typeof v === 'boolean' ? v : f)
  const m = Math.round(n(rec.thirteenthMonth))
  return {
    thirteenthEnabled: bool(rec.thirteenthEnabled, d.thirteenthEnabled),
    thirteenthMonth: m >= 1 && m <= 12 ? m : d.thirteenthMonth,
    thirteenthRate: rec.thirteenthRate === undefined || rec.thirteenthRate === null ? d.thirteenthRate : Math.max(0, n(rec.thirteenthRate)),
    thirteenthTaxable: bool(rec.thirteenthTaxable, d.thirteenthTaxable),
    thirteenthCnss: bool(rec.thirteenthCnss, d.thirteenthCnss),
    leaveDaysPerMonth: rec.leaveDaysPerMonth === undefined || rec.leaveDaysPerMonth === null ? d.leaveDaysPerMonth : Math.max(0, n(rec.leaveDaysPerMonth)),
    payslipLanguage: rec.payslipLanguage === 'ar' ? 'ar' : 'fr',
  }
}

// ─── Prêts : échéancier ────────────────────────────────────────────────

/** Mensualité d'un prêt : saisie, sinon montant / nombre d'échéances (arrondie au millime supérieur). */
export function loanInstallment(total: number, installments: number, installmentAmount?: number | null): number {
  const t = Math.max(0, n(total))
  if (installmentAmount && n(installmentAmount) > 0) return roundMillime(Math.min(n(installmentAmount), t))
  const k = Math.max(1, Math.floor(n(installments) || 1))
  return roundMillime(Math.ceil((t / k) * 1000 - 1e-6) / 1000)
}

export interface MovementRecord {
  id: string
  employeeId: string
  type: string
  label?: string | null
  amount: unknown
  installments?: number | null
  installmentAmount?: unknown
  startMonth: number
  startYear: number
  status?: string | null
}

/** Reste dû = montant − retenues déjà appliquées (jamais négatif). */
export function movementRemaining(m: Pick<MovementRecord, 'amount'>, applied: number): number {
  return roundMillime(Math.max(0, n(m.amount) - Math.max(0, n(applied))))
}

export interface PlannedDeduction {
  movementId: string
  kind: 'ADVANCE' | 'LOAN'
  label: string
  amount: number
}

/**
 * Retenues prévues sur le bulletin du mois : avances (montant restant en une fois, dès le mois indiqué)
 * et prêts (mensualité, plafonnée au reste dû, dès le mois de départ).
 * `appliedElsewhere` : montant déjà retenu sur les AUTRES bulletins (non annulés), par mouvement.
 */
export function plannedDeductions(
  movements: MovementRecord[],
  appliedElsewhere: Record<string, number>,
  month: number,
  year: number,
): PlannedDeduction[] {
  const out: PlannedDeduction[] = []
  const cur = monthIndex(year, month)
  for (const m of movements) {
    if (m.status === 'CANCELLED') continue
    if (monthIndex(m.startYear, m.startMonth) > cur) continue
    const remaining = movementRemaining(m, appliedElsewhere[m.id] ?? 0)
    if (remaining <= 0) continue
    if (m.type === 'ADVANCE') {
      out.push({ movementId: m.id, kind: 'ADVANCE', label: m.label || 'Avance sur salaire', amount: remaining })
    } else if (m.type === 'LOAN') {
      const inst = loanInstallment(n(m.amount), m.installments ?? 1, m.installmentAmount ? n(m.installmentAmount) : null)
      out.push({ movementId: m.id, kind: 'LOAN', label: m.label || 'Remboursement de prêt', amount: roundMillime(Math.min(inst, remaining)) })
    }
  }
  return out
}

/**
 * Retenues réellement appliquées : dans la limite du net disponible (le net à payer ne devient jamais négatif).
 * Avances d'abord, puis prêts. Le non-retenu reste dû et sera reporté sur le mois suivant.
 */
export function allocateDeductions(netAvailable: number, planned: PlannedDeduction[]): PlannedDeduction[] {
  let left = roundMillime(Math.max(0, n(netAvailable)))
  const ordered = [...planned].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'ADVANCE' ? -1 : 1))
  const out: PlannedDeduction[] = []
  for (const p of ordered) {
    const amt = roundMillime(Math.min(p.amount, left))
    if (amt <= 0) continue
    out.push({ ...p, amount: amt })
    left = roundMillime(left - amt)
  }
  return out
}

// ─── Primes ────────────────────────────────────────────────────────────

export interface BonusRecord {
  id: string
  employeeId: string
  label: string
  amount: unknown
  taxable: boolean
  cnss: boolean
  frequency: string
  month?: number | null
  startDate?: Date | string | null
  endDate?: Date | string | null
  isActive: boolean
}

export interface BonusLine extends ExtraBonus {
  kind: 'BONUS' | 'THIRTEENTH'
  label: string
  bonusId?: string | null
}

const ymOf = (d: Date | string | null | undefined): number | null => {
  if (!d) return null
  const x = new Date(d)
  return Number.isNaN(x.getTime()) ? null : monthIndex(x.getUTCFullYear(), x.getUTCMonth() + 1)
}

/** Primes dues pour le mois : mensuelles actives dans leur période ; annuelles le mois indiqué (non annualisées). */
export function dueBonuses(bonuses: BonusRecord[], month: number, year: number): BonusLine[] {
  const cur = monthIndex(year, month)
  const out: BonusLine[] = []
  for (const b of bonuses) {
    if (!b.isActive) continue
    const s = ymOf(b.startDate), e = ymOf(b.endDate)
    if (s !== null && cur < s) continue
    if (e !== null && cur > e) continue
    if (b.frequency === 'ANNUAL' && b.month !== month) continue
    const amt = roundMillime(n(b.amount))
    if (amt <= 0) continue
    out.push({ kind: 'BONUS', bonusId: b.id, label: b.label, amount: amt, taxable: b.taxable, cnss: b.cnss, exceptional: b.frequency === 'ANNUAL' })
  }
  return out
}

/** Mois de présence dans l'année civile (mois d'embauche compté si embauche au plus tard le 15). */
export function monthsOfServiceInYear(hireDate: Date | string | null | undefined, year: number, uptoMonth = 12): number {
  const h = hireDate ? new Date(hireDate) : null
  if (!h || Number.isNaN(h.getTime())) return Math.max(0, Math.min(12, uptoMonth))
  let count = 0
  for (let m = 1; m <= Math.min(12, uptoMonth); m++) {
    const hy = h.getUTCFullYear(), hm = h.getUTCMonth() + 1
    if (hy < year || (hy === year && (hm < m || (hm === m && h.getUTCDate() <= 15)))) count++
  }
  return count
}

/** 13e mois du mois de paie : salaire de base × taux × prorata (mois de présence dans l'année / 12). */
export function thirteenthMonthBonus(
  settings: HrPayrollSettings,
  employee: { salary: unknown; hireDate?: Date | string | null },
  month: number,
  year: number,
): BonusLine | null {
  if (!settings.thirteenthEnabled || settings.thirteenthMonth !== month) return null
  const months = monthsOfServiceInYear(employee.hireDate, year, 12)
  const amt = roundMillime(n(employee.salary) * (settings.thirteenthRate / 100) * (months / 12))
  if (amt <= 0) return null
  return { kind: 'THIRTEENTH', label: '13e mois', amount: amt, taxable: settings.thirteenthTaxable, cnss: settings.thirteenthCnss, exceptional: true }
}

// ─── Lignes de bulletin (persistées dans PaySlipLine) ───────────────────

export interface PayslipLineData {
  kind: LineKind
  label: string
  amount: number
  taxable: boolean
  cnss: boolean
  exceptional: boolean
  movementId: string | null
  bonusId: string | null
}

export function bonusLinesToData(lines: BonusLine[]): PayslipLineData[] {
  return lines.map(l => ({ kind: l.kind, label: l.label, amount: l.amount, taxable: l.taxable, cnss: l.cnss, exceptional: !!l.exceptional, movementId: null, bonusId: l.bonusId ?? null }))
}

export function deductionLinesToData(lines: PlannedDeduction[]): PayslipLineData[] {
  return lines.map(l => ({ kind: l.kind, label: l.label, amount: l.amount, taxable: false, cnss: false, exceptional: false, movementId: l.movementId, bonusId: null }))
}

/** Lignes enregistrées → éléments du calcul (primes au brut, total des retenues au net). */
export function extrasFromLines(lines: Array<{ kind: string; amount: unknown; taxable: boolean; cnss: boolean; exceptional: boolean }>) {
  const extraBonuses: ExtraBonus[] = []
  let deductions = 0
  for (const l of lines) {
    if (l.kind === 'BONUS' || l.kind === 'THIRTEENTH') extraBonuses.push({ amount: n(l.amount), taxable: l.taxable, cnss: l.cnss, exceptional: l.exceptional })
    else if (l.kind === 'ADVANCE' || l.kind === 'LOAN') deductions += n(l.amount)
  }
  return { extraBonuses, deductions: roundMillime(deductions) }
}

/** Somme appliquée par mouvement (lignes d'avances / prêts). */
export function appliedByMovement(lines: Array<{ movementId?: string | null; amount: unknown }>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of lines) {
    if (!l.movementId) continue
    out[l.movementId] = roundMillime((out[l.movementId] ?? 0) + n(l.amount))
  }
  return out
}

// ─── Erreurs de schéma → message clair ──────────────────────────────────

/** Message français si l'erreur vient d'une table/colonne absente (migration non exécutée), sinon null. */
export function hrPlusSchemaError(err: unknown): string | null {
  const e = (err ?? {}) as { code?: string; message?: string; meta?: Record<string, unknown> }
  const msg = String(e.message ?? '')
  const code = e.code ?? /\b(42P01|42703)\b/.exec(msg)?.[1]
  if (code === 'P2021' || code === '42P01' || /relation "?[\w.]+"? does not exist/i.test(msg)) {
    const table = e.meta?.table ? ` (${String(e.meta.table)})` : ''
    return `Fonctionnalité indisponible : table absente de la base${table}. Exécutez la migration ${HR_PLUS_MIGRATION} dans Supabase (SQL Editor), puis rechargez la page.`
  }
  if (code === 'P2022' || code === '42703') {
    const col = e.meta?.column ? ` (colonne ${String(e.meta.column)})` : ''
    return `Fonctionnalité indisponible : base de données non à jour${col}. Exécutez la migration ${HR_PLUS_MIGRATION} dans Supabase (SQL Editor).`
  }
  return null
}

// ─── Calcul d'un bulletin avec primes et retenues automatiques ──────────

export interface EmployeeMovementContext {
  settings: HrPayrollSettings
  bonuses: BonusRecord[]
  movements: MovementRecord[]
  /** Montant déjà retenu par mouvement sur les autres bulletins non annulés */
  appliedElsewhere: Record<string, number>
}

/**
 * Bulletin du mois avec primes (brut) et avances / prêts (net) :
 *  1. primes dues + 13e mois ajoutés au brut ;
 *  2. calcul sans retenue → net disponible ;
 *  3. avances puis prêts retenus dans la limite du net ; autresDeductions = total retenu ;
 *  4. calcul final (CNSS / IRPP / CSS inchangés par les retenues, qui ne portent que sur le net).
 */
export function computeWithMovements(
  employee: PayrollEmployee & { hireDate?: Date | string | null },
  params: PayrollParams,
  vars: PayslipVariables,
  ctx: EmployeeMovementContext,
  month: number,
  year: number,
) {
  const bonusLines: BonusLine[] = [...dueBonuses(ctx.bonuses, month, year)]
  const thirteenth = thirteenthMonthBonus(ctx.settings, employee, month, year)
  if (thirteenth) bonusLines.push(thirteenth)
  const extraBonuses: ExtraBonus[] = bonusLines.map(b => ({ amount: b.amount, taxable: b.taxable, cnss: b.cnss, exceptional: b.exceptional }))

  const before = computeEmployeePayslip(employee, params, { ...vars, extraBonuses, autresDeductions: 0 })
  const planned = plannedDeductions(ctx.movements, ctx.appliedElsewhere, month, year)
  const applied = allocateDeductions(before.netSalary, planned)
  const autresDeductions = roundMillime(applied.reduce((s, a) => s + a.amount, 0))
  const finalVars: PayslipVariables = { ...vars, extraBonuses, autresDeductions }
  const computation = computeEmployeePayslip(employee, params, finalVars)
  return {
    computation,
    vars: finalVars,
    lines: [...bonusLinesToData(bonusLines), ...deductionLinesToData(applied)],
    /** Retenues prévues mais non retenues faute de net suffisant (reportées) */
    deferred: roundMillime(planned.reduce((s, p) => s + p.amount, 0) - autresDeductions),
  }
}
