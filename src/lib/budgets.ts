/**
 * Budgets vs réel — logique pure.
 *
 * Un budget porte sur un exercice ; chaque ligne vise un compte ou un préfixe de compte (« 6 », « 64 », « 6061 »,
 * « 7 »…), avec un montant annuel (granularité ANNUAL, mois = 0) ou 12 montants mensuels (MONTHLY, mois 1..12
 * de l'exercice, 1 = premier mois). Deux préfixes ne peuvent pas se recouvrir (« 6 » et « 64 ») : le réalisé
 * serait compté deux fois dans les totaux.
 *
 * Réalisé : écritures VALIDÉES de l'exercice (hors écriture de clôture et hors à-nouveaux).
 *  - comptes commençant par 7 (produits) ou 1 (capitaux) : crédit − débit ;
 *  - autres comptes (6 charges, 2 immobilisations…) : débit − crédit.
 * Écart = réel − budget ; % d'écart = écart / |budget| ; taux de réalisation = réel / budget.
 * Favorable : charge en dessous du budget, produit au-dessus.
 */
import { csvAmount, csvPercent, toCsv } from '@/lib/accounting-csv'

export const BUDGET_GRANULARITIES = ['ANNUAL', 'MONTHLY'] as const
export type BudgetGranularity = (typeof BUDGET_GRANULARITIES)[number]
export type BudgetNature = 'CHARGE' | 'PRODUIT' | 'AUTRE'
export type BudgetCompareMode = 'YEAR' | 'MONTH' | 'YTD'

const r3 = (n: number) => { const v = Math.round((Number(n) || 0) * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const r1 = (n: number) => Math.round(n * 10) / 10

export interface BudgetLineInput {
  accountPrefix: string
  label?: string | null
  /** Montant annuel (granularité ANNUAL). */
  annual?: number | string | null
  /** 12 montants mensuels (granularité MONTHLY). */
  months?: (number | string | null)[] | null
}

export interface BudgetRow { accountPrefix: string; label: string | null; month: number; amount: number }

export const natureOf = (prefix: string): BudgetNature => (prefix.startsWith('6') ? 'CHARGE' : prefix.startsWith('7') ? 'PRODUIT' : 'AUTRE')
const creditNatured = (prefix: string) => prefix.startsWith('7') || prefix.startsWith('1')

/** Préfixes : chiffres uniquement, uniques, sans recouvrement. Message d'erreur ou null. */
export function validatePrefixes(prefixes: string[]): string | null {
  const seen = new Set<string>()
  for (const p of prefixes) {
    if (!/^[1-9]\d{0,9}$/.test(p)) return `Compte « ${p} » invalide : chiffres uniquement (ex. 6, 64, 6061)`
    if (seen.has(p)) return `Compte ${p} présent deux fois`
    seen.add(p)
  }
  const sorted = [...seen].sort()
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].startsWith(sorted[i])) return `Les comptes ${sorted[i]} et ${sorted[j]} se recouvrent : gardez l'un ou l'autre`
    }
  }
  return null
}

const toAmount = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? r3(n) : null
}

/** Convertit la saisie en lignes stockées (mois 0 = annuel). */
export function normalizeBudgetLines(granularity: BudgetGranularity, lines: BudgetLineInput[]): { rows: BudgetRow[]; error: string | null } {
  const prefixes = lines.map(l => String(l.accountPrefix ?? '').trim())
  const err = validatePrefixes(prefixes)
  if (err) return { rows: [], error: err }
  const rows: BudgetRow[] = []
  for (const [i, l] of lines.entries()) {
    const accountPrefix = prefixes[i]
    const label = l.label?.toString().trim() || null
    if (granularity === 'ANNUAL') {
      const a = toAmount(l.annual)
      if (a === null) return { rows: [], error: `Montant invalide pour le compte ${accountPrefix}` }
      rows.push({ accountPrefix, label, month: 0, amount: a })
    } else {
      const months = Array.isArray(l.months) ? l.months : []
      for (let m = 1; m <= 12; m++) {
        const a = toAmount(months[m - 1])
        if (a === null) return { rows: [], error: `Montant invalide pour le compte ${accountPrefix}, mois ${m}` }
        rows.push({ accountPrefix, label, month: m, amount: a })
      }
    }
  }
  return { rows, error: null }
}

/** Lignes stockées → saisie (une entrée par préfixe), dans l'ordre des préfixes. */
export function denormalizeBudgetRows(granularity: BudgetGranularity, rows: BudgetRow[]): Required<BudgetLineInput>[] {
  const by = new Map<string, Required<BudgetLineInput>>()
  for (const r of rows) {
    let l = by.get(r.accountPrefix)
    if (!l) {
      l = { accountPrefix: r.accountPrefix, label: r.label, annual: 0, months: Array(12).fill(0) }
      by.set(r.accountPrefix, l)
    }
    if (r.month === 0) l.annual = r3(Number(l.annual) + r.amount)
    else if (r.month >= 1 && r.month <= 12) (l.months as number[])[r.month - 1] = r3(r.amount)
  }
  const out = [...by.values()].sort((a, b) => a.accountPrefix.localeCompare(b.accountPrefix))
  if (granularity === 'MONTHLY') for (const l of out) l.annual = r3((l.months as number[]).reduce((s, v) => s + Number(v), 0))
  return out
}

/** Mois de l'exercice (1 = mois de début) d'une date ; peut sortir de 1..12 pour un exercice ≠ 12 mois. */
export function fiscalMonthIndex(date: Date | string, periodStart: Date | string): number {
  const d = new Date(date), s = new Date(periodStart)
  return (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + (d.getUTCMonth() - s.getUTCMonth()) + 1
}

export interface ActualLine { accountNumber: string; date: Date | string; debit: number | string; credit: number | string }

export interface BudgetComparisonRow {
  accountPrefix: string
  label: string | null
  nature: BudgetNature
  budget: number
  actual: number
  variance: number
  variancePct: number | null
  realizationPct: number | null
  favorable: boolean | null
  monthlyBudget: number[]
  monthlyActual: number[]
}

export interface BudgetComparison {
  mode: BudgetCompareMode
  month: number | null
  rows: BudgetComparisonRow[]
  totals: {
    charges: { budget: number; actual: number; variance: number }
    produits: { budget: number; actual: number; variance: number }
    autres: { budget: number; actual: number; variance: number }
    resultat: { budget: number; actual: number; variance: number }
  }
  /** Montants annuels ramenés au prorata (mois / 12) pour une comparaison mensuelle ou cumulée. */
  prorated: boolean
}

const pct = (num: number, den: number): number | null => (Math.abs(den) < 0.001 ? null : r1((num / Math.abs(den)) * 100))

export function compareBudget(
  budget: { granularity: BudgetGranularity; rows: BudgetRow[] },
  actualLines: ActualLine[],
  opts: { periodStart: Date | string; mode?: BudgetCompareMode; month?: number | null },
): BudgetComparison {
  const mode: BudgetCompareMode = opts.mode ?? 'YEAR'
  const month = mode === 'YEAR' ? null : Math.min(12, Math.max(1, Math.trunc(Number(opts.month) || 1)))
  const lines = denormalizeBudgetRows(budget.granularity, budget.rows)
  const prefixes = lines.map(l => l.accountPrefix)
  const inScope = (m: number) => (mode === 'YEAR' ? true : mode === 'MONTH' ? m === month : m >= 1 && m <= (month as number))

  // Réalisé par préfixe et par mois de l'exercice
  const actualByPrefix = new Map<string, number[]>(prefixes.map(p => [p, Array(12).fill(0)]))
  for (const l of actualLines) {
    const acc = String(l.accountNumber)
    const p = prefixes.find(x => acc.startsWith(x))
    if (!p) continue
    const m = fiscalMonthIndex(l.date, opts.periodStart)
    if (m < 1 || m > 12) continue
    const v = creditNatured(p) ? Number(l.credit) - Number(l.debit) : Number(l.debit) - Number(l.credit)
    const arr = actualByPrefix.get(p)!
    arr[m - 1] = r3(arr[m - 1] + (Number.isFinite(v) ? v : 0))
  }

  const prorated = budget.granularity === 'ANNUAL' && mode !== 'YEAR'
  const rows: BudgetComparisonRow[] = lines.map(l => {
    const monthlyBudget = budget.granularity === 'MONTHLY'
      ? (l.months as number[]).map(v => r3(Number(v)))
      : Array(12).fill(r3(Number(l.annual) / 12))
    const monthlyActual = actualByPrefix.get(l.accountPrefix)!
    let b = 0, a = 0
    for (let m = 1; m <= 12; m++) if (inScope(m)) { b += monthlyBudget[m - 1]; a += monthlyActual[m - 1] }
    // Budget annuel : montant exact ou prorata exact (pas de somme de douzièmes arrondis)
    if (budget.granularity === 'ANNUAL') {
      const annual = Number(l.annual)
      b = mode === 'YEAR' ? annual : mode === 'MONTH' ? annual / 12 : (annual * (month as number)) / 12
    }
    const nature = natureOf(l.accountPrefix)
    const budgetV = r3(b), actualV = r3(a), variance = r3(actualV - budgetV)
    return {
      accountPrefix: l.accountPrefix,
      label: l.label,
      nature,
      budget: budgetV,
      actual: actualV,
      variance,
      variancePct: pct(variance, budgetV),
      realizationPct: Math.abs(budgetV) < 0.001 ? null : r1((actualV / budgetV) * 100),
      favorable: Math.abs(variance) < 0.001 ? null : nature === 'CHARGE' ? variance < 0 : nature === 'PRODUIT' ? variance > 0 : null,
      monthlyBudget,
      monthlyActual,
    }
  })

  const sumOf = (n: BudgetNature) => {
    const rs = rows.filter(r => r.nature === n)
    const budgetV = r3(rs.reduce((s, r) => s + r.budget, 0)), actualV = r3(rs.reduce((s, r) => s + r.actual, 0))
    return { budget: budgetV, actual: actualV, variance: r3(actualV - budgetV) }
  }
  const charges = sumOf('CHARGE'), produits = sumOf('PRODUIT'), autres = sumOf('AUTRE')
  const resBudget = r3(produits.budget - charges.budget), resActual = r3(produits.actual - charges.actual)
  return {
    mode,
    month,
    rows,
    totals: { charges, produits, autres, resultat: { budget: resBudget, actual: resActual, variance: r3(resActual - resBudget) } },
    prorated,
  }
}

export function budgetComparisonToCsv(c: BudgetComparison, meta: { budgetName: string; periodName: string }): string {
  const header = ['Compte', 'Libellé', 'Nature', 'Budget', 'Réel', 'Écart', 'Écart %', 'Réalisation %']
  const nat = { CHARGE: 'Charge', PRODUIT: 'Produit', AUTRE: 'Autre' } as const
  const rows: unknown[][] = c.rows.map(r => [r.accountPrefix, r.label ?? '', nat[r.nature], csvAmount(r.budget), csvAmount(r.actual), csvAmount(r.variance), csvPercent(r.variancePct), csvPercent(r.realizationPct)])
  rows.push(['', 'Total charges', '', csvAmount(c.totals.charges.budget), csvAmount(c.totals.charges.actual), csvAmount(c.totals.charges.variance), '', ''])
  rows.push(['', 'Total produits', '', csvAmount(c.totals.produits.budget), csvAmount(c.totals.produits.actual), csvAmount(c.totals.produits.variance), '', ''])
  rows.push(['', 'Résultat (produits − charges)', '', csvAmount(c.totals.resultat.budget), csvAmount(c.totals.resultat.actual), csvAmount(c.totals.resultat.variance), '', ''])
  const scope = c.mode === 'YEAR' ? 'exercice complet' : c.mode === 'MONTH' ? `mois ${c.month}` : `cumul à fin du mois ${c.month}`
  rows.push([])
  rows.push([`Budget « ${meta.budgetName} » — exercice ${meta.periodName} — ${scope}${c.prorated ? ' (budget annuel au prorata)' : ''}`])
  return toCsv(header, rows)
}
