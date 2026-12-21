/**
 * Moteur de paie tunisien (fonctions pures, sans accès base) — règles 2026.
 *
 * - CNSS (régime général) : salarié 9,18 % + 0,5 % perte d'emploi = 9,68 % ; patronal 16,57 % + 0,5 % = 17,07 %.
 *   Taux PARAMÉTRABLES (PaieParameters.tauxCnssSalarial / tauxCnssPatronal) — à valider par un comptable.
 * - IRPP : barème annuel LF 2025 (art. 44 CIRPPIS) appliqué au revenu annualisé, puis ramené au mois (/12).
 * - Frais professionnels : 10 % du brut imposable (brut − CNSS), plafonnés à 2 000 DT/an.
 * - Déductions pour charges de famille : chef de famille 300 DT/an, 100 DT/an par enfant à charge (4 au plus).
 * - CSS (contribution sociale de solidarité) : 0,5 % du revenu imposable annuel, exonérée si ce revenu ≤ 5 000 DT.
 * - Arrondi au millime à chaque montant restitué.
 */

export interface IrppBracket {
  /** Borne haute annuelle de la tranche (DT) ; null = dernière tranche, sans plafond */
  upTo: number | null
  /** Taux de la tranche en % */
  rate: number
}

export interface PayrollParams {
  /** CNSS salariale totale en % du brut (défaut 9,68) */
  cnssEmployeeRate: number
  /** CNSS patronale totale en % du brut (défaut 17,07) */
  cnssEmployerRate: number
  irppBrackets: IrppBracket[]
  /** Frais professionnels en % du brut imposable (défaut 10) */
  professionalExpensesRate: number
  /** Plafond annuel des frais professionnels (défaut 2 000 DT) */
  professionalExpensesCap: number
  /** Déduction annuelle chef de famille (défaut 300 DT) */
  headOfFamilyDeduction: number
  /** Déduction annuelle par enfant à charge (défaut 100 DT) */
  childDeduction: number
  /** Nombre maximal d'enfants ouvrant droit à déduction (défaut 4) */
  maxChildren: number
  /** CSS en % du revenu imposable annuel (défaut 0,5) */
  cssRate: number
  /** Revenu imposable annuel en deçà duquel (inclus) la CSS n'est pas due (défaut 5 000 DT) */
  cssExemptionThreshold: number
  /** SMIG mensuel régime 48 h (défaut 2026 : 554,736 DT) */
  smigMonthly: number
  /** SMIG horaire régime 48 h (défaut 2026 : 2,667 DT) */
  smigHourly: number
  /**
   * LF 2027 art. 14 : part (0 à 100 %) de la cotisation patronale CNSS prise en charge par l'État,
   * dans la limite du SMIG, pour la période calculée (voir stateCnssSupportRate). Absent = 0.
   */
  stateCnssSupportRate?: number
}

/** Barème IRPP annuel LF 2025 (en vigueur en 2026). */
export const IRPP_BRACKETS_LF2025: IrppBracket[] = [
  { upTo: 5000, rate: 0 },
  { upTo: 10000, rate: 15 },
  { upTo: 20000, rate: 25 },
  { upTo: 30000, rate: 30 },
  { upTo: 40000, rate: 33 },
  { upTo: 50000, rate: 36 },
  { upTo: 70000, rate: 38 },
  { upTo: null, rate: 40 },
]

/** Paramètres par défaut 2026 — à valider par un comptable avant usage en production. */
export const DEFAULT_PAYROLL_PARAMS_2026: PayrollParams = {
  cnssEmployeeRate: 9.68,
  cnssEmployerRate: 17.07,
  irppBrackets: IRPP_BRACKETS_LF2025,
  professionalExpensesRate: 10,
  professionalExpensesCap: 2000,
  headOfFamilyDeduction: 300,
  childDeduction: 100,
  maxChildren: 4,
  cssRate: 0.5,
  cssExemptionThreshold: 5000,
  smigMonthly: 554.736,
  smigHourly: 2.667,
}

/** Arrondi au millime (3 décimales), robuste aux erreurs binaires (1.0005 → 1.001). */
export function roundMillime(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON * Math.sign(n)) * 1000) / 1000
}

const num = (v: unknown, fallback: number): number => {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** IRPP annuel par tranches. */
export function computeAnnualIrpp(annualBase: number, brackets: IrppBracket[] = IRPP_BRACKETS_LF2025): number {
  if (!(annualBase > 0)) return 0
  let tax = 0
  let prev = 0
  for (const b of brackets) {
    const top = b.upTo === null ? Infinity : b.upTo
    if (annualBase <= prev) break
    tax += (Math.min(annualBase, top) - prev) * (b.rate / 100)
    prev = top
  }
  return tax
}

/**
 * Paramètres de paie à partir d'un enregistrement PaieParameters (Prisma, Decimal acceptés).
 * Champs absents → valeurs 2026 par défaut. Le barème à 8 tranches n'est lu que si toutes ses colonnes existent.
 */
export function payrollParamsFromRecord(rec: Record<string, unknown> | null | undefined): PayrollParams {
  const d = DEFAULT_PAYROLL_PARAMS_2026
  if (!rec) return { ...d, irppBrackets: [...d.irppBrackets] }
  let irppBrackets = d.irppBrackets
  const maxKeys = ['irppTranche1Max', 'irppTranche2Max', 'irppTranche3Max', 'irppTranche4Max', 'irppTranche5Max', 'irppTranche6Max', 'irppTranche7Max']
  const rateKeys = ['irppTaux1', 'irppTaux2', 'irppTaux3', 'irppTaux4', 'irppTaux5', 'irppTaux6', 'irppTaux7', 'irppTaux8']
  if ([...maxKeys, ...rateKeys].every(k => rec[k] !== undefined && rec[k] !== null)) {
    const maxes = maxKeys.map(k => Number(rec[k]))
    const rates = rateKeys.map(k => Number(rec[k]))
    const increasing = maxes.every((m, i) => Number.isFinite(m) && m > 0 && (i === 0 || m > maxes[i - 1]))
    if (increasing && rates.every(r => Number.isFinite(r) && r >= 0 && r <= 100)) {
      irppBrackets = [...maxes.map((m, i) => ({ upTo: m, rate: rates[i] })), { upTo: null, rate: rates[7] }]
    }
  }
  return {
    cnssEmployeeRate: num(rec.tauxCnssSalarial, d.cnssEmployeeRate),
    cnssEmployerRate: num(rec.tauxCnssPatronal, d.cnssEmployerRate),
    irppBrackets,
    professionalExpensesRate: num(rec.fraisProTaux, d.professionalExpensesRate),
    professionalExpensesCap: num(rec.fraisProPlafond, d.professionalExpensesCap),
    headOfFamilyDeduction: num(rec.deductionChefFamille, d.headOfFamilyDeduction),
    childDeduction: num(rec.deductionParEnfant, d.childDeduction),
    maxChildren: Math.max(0, Math.floor(num(rec.enfantsMaxDeductible, d.maxChildren))),
    cssRate: num(rec.cssTaux, d.cssRate),
    cssExemptionThreshold: num(rec.cssSeuilExoneration, d.cssExemptionThreshold),
    smigMonthly: num(rec.smigMensuel, d.smigMonthly),
    smigHourly: num(rec.smigHoraire, d.smigHourly),
  }
}

export interface PayslipInput {
  /** Salaire de base mensuel brut (DT) */
  baseSalary: number
  overtimeAmount?: number
  seniorityBonus?: number
  transportBonus?: number
  mealBonus?: number
  otherBonuses?: number
  /** Retenues pour absences / retards (réduisent le brut cotisable) */
  absenceDeduction?: number
  delayDeduction?: number
  /** Autres retenues sur le net (avances, oppositions…) */
  otherDeductions?: number
  isHeadOfFamily: boolean
  childrenCount: number
  /**
   * Primes paramétrables (primes récurrentes par salarié, 13e mois…), ajoutées au brut :
   *  - cnss=false : hors assiette CNSS ;
   *  - taxable=false : hors revenu imposable (IRPP/CSS) ;
   *  - exceptional=true : rémunération non mensuelle (13e mois, prime annuelle) — non annualisée :
   *    l'IRPP/CSS dû est la différence d'impôt annuel avec et sans cette prime.
   * Sans primes, le calcul est strictement identique au moteur validé.
   */
  extraBonuses?: ExtraBonus[]
}

export interface ExtraBonus {
  amount: number
  taxable: boolean
  cnss: boolean
  exceptional?: boolean
}

export interface PayslipComputation {
  grossSalary: number
  cnssEmployee: number
  /** Cotisation patronale à la charge de l'employeur (après prise en charge de l'État, LF 2027 art. 14) */
  cnssEmployer: number
  /** Part de la cotisation patronale prise en charge par l'État (0 hors dispositif) */
  cnssEmployerStateSupport: number
  /** Brut imposable du mois = brut − CNSS salariale (primes non imposables exclues, primes exceptionnelles incluses) */
  taxableMonthly: number
  /** Assiette CNSS du mois (brut − primes hors CNSS) */
  cnssBase: number
  /** Part imposable des primes exceptionnelles (13e mois…), incluse dans taxableMonthly, non annualisée */
  exceptionalTaxable: number
  /** Total des primes paramétrables ajoutées au brut */
  extraBonusesTotal: number
  annualTaxable: number
  annualProfessionalExpenses: number
  annualHeadOfFamilyDeduction: number
  annualChildrenDeduction: number
  annualTaxBase: number
  annualIrpp: number
  annualCss: number
  /** Équivalents mensuels (pour le bulletin) */
  headOfFamilyDeduction: number
  childrenDeduction: number
  irpp: number
  css: number
  otherDeductions: number
  totalEmployeeDeductions: number
  netSalary: number
  /** Coût employeur = brut + CNSS patronale */
  employerCost: number
}

export class PayrollInputError extends Error {}

/** Calcul complet d'un bulletin mensuel. */
export function computePayslip(input: PayslipInput, params: PayrollParams = DEFAULT_PAYROLL_PARAMS_2026): PayslipComputation {
  const base = Number(input.baseSalary)
  if (!Number.isFinite(base) || base < 0) throw new PayrollInputError('Salaire de base invalide')
  const v = (x: number | undefined) => {
    const n = Number(x ?? 0)
    return Number.isFinite(n) ? n : 0
  }
  const coreGross = roundMillime(Math.max(0,
    base + v(input.overtimeAmount) + v(input.seniorityBonus) + v(input.transportBonus) + v(input.mealBonus) + v(input.otherBonuses)
    - v(input.absenceDeduction) - v(input.delayDeduction),
  ))

  // Primes paramétrables : montants positifs uniquement
  const extras = (input.extraBonuses ?? [])
    .map(b => ({ ...b, amount: roundMillime(Math.max(0, v(b.amount))) }))
    .filter(b => b.amount > 0)
  const sumOf = (f: (b: ExtraBonus) => boolean) => extras.filter(f).reduce((s, b) => s + b.amount, 0)
  const extraBonusesTotal = roundMillime(sumOf(() => true))
  const grossSalary = roundMillime(coreGross + extraBonusesTotal)
  const cnssBase = roundMillime(coreGross + sumOf(b => b.cnss))

  const cnssEmployee = roundMillime(cnssBase * params.cnssEmployeeRate / 100)
  const cnssEmployerFull = roundMillime(cnssBase * params.cnssEmployerRate / 100)
  // LF 2027 art. 14 : prise en charge par l'État, dans la limite du SMIG, d'une part de la cotisation patronale
  const supportRate = Math.min(100, Math.max(0, Number(params.stateCnssSupportRate ?? 0) || 0))
  const cnssEmployerStateSupport = supportRate > 0
    ? roundMillime(Math.min(cnssBase, params.smigMonthly) * params.cnssEmployerRate / 100 * supportRate / 100)
    : 0
  /** Cotisation patronale restant à la charge de l'employeur */
  const cnssEmployer = roundMillime(cnssEmployerFull - cnssEmployerStateSupport)

  // Part de la CNSS salariale imputable à chaque fraction imposable (au prorata de l'assiette)
  const regularCnssSubject = coreGross + sumOf(b => b.cnss && b.taxable && !b.exceptional)
  const exceptionalCnssSubject = sumOf(b => b.cnss && b.taxable && !!b.exceptional)
  const cnssShare = (subject: number) => (cnssBase > 0 ? cnssEmployee * subject / cnssBase : 0)
  const regularTaxable = extras.length === 0
    ? roundMillime(grossSalary - cnssEmployee) // chemin historique, inchangé
    : roundMillime(coreGross + sumOf(b => b.taxable && !b.exceptional) - cnssShare(regularCnssSubject))
  const exceptionalTaxable = roundMillime(Math.max(0, sumOf(b => b.taxable && !!b.exceptional) - cnssShare(exceptionalCnssSubject)))
  const taxableMonthly = roundMillime(regularTaxable + exceptionalTaxable)

  const annualTaxable = regularTaxable * 12
  const annualHeadOfFamilyDeduction = input.isHeadOfFamily ? params.headOfFamilyDeduction : 0
  const children = Math.max(0, Math.floor(Number(input.childrenCount) || 0))
  const annualChildrenDeduction = Math.min(children, params.maxChildren) * params.childDeduction
  const taxBaseOf = (annual: number) => {
    const fp = Math.min(annual * params.professionalExpensesRate / 100, params.professionalExpensesCap)
    return { fp, base: Math.max(0, annual - fp - annualHeadOfFamilyDeduction - annualChildrenDeduction) }
  }
  const { fp: annualProfessionalExpenses, base: annualTaxBase } = taxBaseOf(annualTaxable)
  const cssOf = (b: number) => (b > params.cssExemptionThreshold ? b * params.cssRate / 100 : 0)

  const annualIrpp = computeAnnualIrpp(annualTaxBase, params.irppBrackets)
  const annualCss = cssOf(annualTaxBase)

  // Rémunération exceptionnelle : impôt annuel marginal (avec − sans), retenu en totalité ce mois-ci
  let exceptionalIrpp = 0
  let exceptionalCss = 0
  if (exceptionalTaxable > 0) {
    const withExc = taxBaseOf(annualTaxable + exceptionalTaxable).base
    exceptionalIrpp = Math.max(0, computeAnnualIrpp(withExc, params.irppBrackets) - annualIrpp)
    exceptionalCss = Math.max(0, cssOf(withExc) - annualCss)
  }

  const irpp = roundMillime(annualIrpp / 12 + exceptionalIrpp)
  const css = roundMillime(annualCss / 12 + exceptionalCss)
  const otherDeductions = roundMillime(Math.max(0, v(input.otherDeductions)))
  const totalEmployeeDeductions = roundMillime(cnssEmployee + irpp + css + otherDeductions)

  return {
    grossSalary,
    cnssEmployee,
    cnssEmployer,
    cnssEmployerStateSupport,
    taxableMonthly,
    cnssBase,
    exceptionalTaxable,
    extraBonusesTotal,
    annualTaxable: roundMillime(annualTaxable),
    annualProfessionalExpenses: roundMillime(annualProfessionalExpenses),
    annualHeadOfFamilyDeduction: roundMillime(annualHeadOfFamilyDeduction),
    annualChildrenDeduction: roundMillime(annualChildrenDeduction),
    annualTaxBase: roundMillime(annualTaxBase),
    annualIrpp: roundMillime(annualIrpp),
    annualCss: roundMillime(annualCss),
    headOfFamilyDeduction: roundMillime(annualHeadOfFamilyDeduction / 12),
    childrenDeduction: roundMillime(annualChildrenDeduction / 12),
    irpp,
    css,
    otherDeductions,
    totalEmployeeDeductions,
    netSalary: roundMillime(grossSalary - totalEmployeeDeductions),
    employerCost: roundMillime(grossSalary + cnssEmployer),
  }
}

/** Heures mensuelles du régime 48 h déduites du SMIG (554,736 / 2,667 ≈ 208 h). */
export function monthlyHoursFromSmig(params: PayrollParams = DEFAULT_PAYROLL_PARAMS_2026): number {
  return params.smigHourly > 0 ? Math.round(params.smigMonthly / params.smigHourly) : 208
}

/** Taux horaire de l'employé (salaire de base / heures du régime), jamais inférieur au SMIG horaire. */
export function hourlyRate(baseSalary: number, params: PayrollParams = DEFAULT_PAYROLL_PARAMS_2026): number {
  const hours = monthlyHoursFromSmig(params)
  const own = hours > 0 ? Number(baseSalary) / hours : 0
  return Math.max(Number.isFinite(own) ? own : 0, params.smigHourly)
}

/**
 * Montant des heures supplémentaires. `multiplier` = coefficient (1,25 / 1,5 / 1,75) ;
 * une valeur > 3 est interprétée comme une majoration en % (25 → 1,25).
 */
export function computeOvertimeAmount(hours: number, multiplier: number, rate: number): number {
  const h = Number(hours)
  if (!Number.isFinite(h) || h <= 0) return 0
  let m = Number(multiplier)
  if (!Number.isFinite(m) || m <= 0) m = 1.25
  if (m > 3) m = 1 + m / 100
  return roundMillime(h * rate * m)
}

/** Contrôle d'un enregistrement de paramètres saisi (taux en %, montants ≥ 0). Retourne un message FR ou null. */
export function validatePayrollParamsInput(input: Record<string, unknown>): string | null {
  const pct = ['tauxCnssSalarial', 'tauxCnssPatronal', 'fraisProTaux', 'cssTaux', 'irppTaux1', 'irppTaux2', 'irppTaux3', 'irppTaux4', 'irppTaux5', 'irppTaux6', 'irppTaux7', 'irppTaux8']
  for (const k of pct) {
    if (input[k] === undefined || input[k] === null || input[k] === '') continue
    const n = Number(input[k])
    if (!Number.isFinite(n) || n < 0 || n > 100) return `Taux invalide (${k}) : valeur attendue entre 0 et 100 %`
  }
  const amounts = ['fraisProPlafond', 'deductionChefFamille', 'deductionParEnfant', 'cssSeuilExoneration', 'smigMensuel', 'smigHoraire', 'enfantsMaxDeductible']
  for (const k of amounts) {
    if (input[k] === undefined || input[k] === null || input[k] === '') continue
    const n = Number(input[k])
    if (!Number.isFinite(n) || n < 0) return `Montant invalide (${k}) : valeur positive attendue`
  }
  return null
}

/** Champs de PaieParameters modifiables par le tenant (liste blanche). */
export const PAIE_PARAM_FIELDS = [
  'annee',
  'irppTranche1Max', 'irppTranche2Max', 'irppTranche3Max', 'irppTranche4Max', 'irppTranche5Max', 'irppTranche6Max', 'irppTranche7Max',
  'irppTaux1', 'irppTaux2', 'irppTaux3', 'irppTaux4', 'irppTaux5', 'irppTaux6', 'irppTaux7', 'irppTaux8',
  'tauxCnssSalarial', 'tauxCnssPatronal', 'fraisProTaux', 'fraisProPlafond', 'cssTaux', 'cssSeuilExoneration',
  'deductionChefFamille', 'deductionParEnfant', 'enfantsMaxDeductible', 'smigMensuel', 'smigHoraire',
  'heuresSup25', 'heuresSup50', 'heuresSup75',
] as const

const INT_PARAM_FIELDS = new Set(['annee', 'enfantsMaxDeductible'])

/**
 * Paramètres saisis → données à enregistrer : champs hors liste blanche ignorés, valeurs vides ignorées,
 * nombres décimaux à virgule acceptés. Retourne { data } ou { error } (message français).
 * `current` (enregistrement existant) sert au contrôle de cohérence du barème (bornes croissantes).
 */
export function sanitizePaieParamsInput(
  input: Record<string, unknown>,
  current?: Record<string, unknown> | null,
): { data: Record<string, number>; error?: undefined } | { error: string; data?: undefined } {
  const data: Record<string, number> = {}
  for (const k of PAIE_PARAM_FIELDS) {
    const raw = input[k]
    if (raw === undefined || raw === null || raw === '') continue
    const n = Number(typeof raw === 'string' ? raw.replace(',', '.').trim() : raw)
    if (!Number.isFinite(n)) return { error: `Valeur numérique attendue pour ${k}` }
    if (INT_PARAM_FIELDS.has(k) && !Number.isInteger(n)) return { error: `Nombre entier attendu pour ${k}` }
    data[k] = n
  }
  if (data.annee !== undefined && (data.annee < 2000 || data.annee > 2100)) return { error: 'Année invalide' }
  const err = validatePayrollParamsInput(data)
  if (err) return { error: err }
  const maxKeys = ['irppTranche1Max', 'irppTranche2Max', 'irppTranche3Max', 'irppTranche4Max', 'irppTranche5Max', 'irppTranche6Max', 'irppTranche7Max']
  if (maxKeys.some(k => data[k] !== undefined)) {
    const merged = maxKeys.map(k => (data[k] !== undefined ? data[k] : Number(current?.[k] ?? NaN)))
    if (merged.every(Number.isFinite)) {
      const ok = merged.every((m, i) => m > 0 && (i === 0 || m > merged[i - 1]))
      if (!ok) return { error: 'Barème IRPP incohérent : les bornes des tranches doivent être strictement croissantes' }
    }
  }
  return { data }
}

// ─── LF 2027 art. 14 : CNSS patronale prise en charge par l'État ─────────────

/** Année de création ouvrant droit au dispositif (petites entreprises et promoteurs créés en 2027). */
export const STATE_CNSS_SUPPORT_CREATION_YEAR = 2027

/**
 * Taux de prise en charge pour une période de paie, selon la date de début d'activité (AAAA-MM-JJ) :
 * 100 % la 1re année, 75 % la 2e, 50 % la 3e, puis 0. Hors entreprises créées en 2027 : 0.
 */
export function stateCnssSupportRate(activityStart: string | null | undefined, year: number, month: number): number {
  if (!activityStart || !/^\d{4}-\d{2}-\d{2}$/.test(activityStart)) return 0
  const sy = Number(activityStart.slice(0, 4)), sm = Number(activityStart.slice(5, 7))
  if (sy !== STATE_CNSS_SUPPORT_CREATION_YEAR || sm < 1 || sm > 12) return 0
  const elapsed = (year * 12 + month) - (sy * 12 + sm)
  if (elapsed < 0) return 0
  if (elapsed < 12) return 100
  if (elapsed < 24) return 75
  if (elapsed < 36) return 50
  return 0
}

/** Paramètres de paie d'une période avec le taux de prise en charge de l'État. */
export function withStateCnssSupport(params: PayrollParams, activityStart: string | null | undefined, year: number, month: number): PayrollParams {
  const rate = stateCnssSupportRate(activityStart, year, month)
  return rate > 0 ? { ...params, stateCnssSupportRate: rate } : params
}

/** Contrôle de la date saisie : vide (dispositif désactivé) ou une date de 2027. */
export function validateStateCnssSupportStart(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(v).getTime())) {
    return { ok: false, error: 'Date de début d\u2019activité invalide (AAAA-MM-JJ)' }
  }
  if (Number(v.slice(0, 4)) !== STATE_CNSS_SUPPORT_CREATION_YEAR) {
    return { ok: false, error: 'Le dispositif de la LF 2027 (art. 14) ne concerne que les entreprises créées en 2027' }
  }
  return { ok: true, value: v }
}
