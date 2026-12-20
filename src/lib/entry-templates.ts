/**
 * Modèles de saisie (écritures types) — logique pure, utilisable côté serveur ET navigateur.
 *
 * Une ligne de modèle porte un compte, un sens (DEBIT / CREDIT) et un mode de montant :
 *  - FIXED   : montant fixe en dinars (3 décimales) ;
 *  - PERCENT : pourcentage d'un « montant de base » saisi au moment de l'utilisation (ex. HT) ;
 *  - BALANCE : solde de l'écriture (au plus une ligne) — absorbe aussi les écarts d'arrondi ;
 *  - INPUT   : montant laissé à saisir (0 à la génération).
 */
import { round3 } from '@/lib/journal-entry-logic'

export const TEMPLATE_SIDES = ['DEBIT', 'CREDIT'] as const
export const TEMPLATE_AMOUNT_TYPES = ['FIXED', 'PERCENT', 'BALANCE', 'INPUT'] as const
export const TEMPLATE_CATEGORIES = ['PURCHASE', 'SALE', 'PAYROLL', 'BANK', 'OTHER'] as const

export type TemplateSide = (typeof TEMPLATE_SIDES)[number]
export type TemplateAmountType = (typeof TEMPLATE_AMOUNT_TYPES)[number]
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number]

export interface TemplateLineInput {
  accountId: string
  label?: string | null
  side: TemplateSide
  amountType: TemplateAmountType
  amount?: number | string | null
  percent?: number | string | null
}

export interface ExpandedLine {
  accountId: string
  debit: number
  credit: number
  description: string | null
}

export interface ExpandResult {
  lines: ExpandedLine[]
  totalDebit: number
  totalCredit: number
  balanced: boolean
  /** Le modèle contient des lignes en % mais aucun montant de base n'a été fourni. */
  missingBase: boolean
  /** Le modèle contient des lignes à saisir (INPUT). */
  needsInput: boolean
  /** La ligne « solde » tomberait du mauvais côté (montant négatif) : écriture à revoir. */
  negativeBalance: boolean
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Message d'erreur (français) ou null si le modèle est cohérent. */
export function validateTemplateLines(lines: TemplateLineInput[]): string | null {
  if (!Array.isArray(lines) || lines.length < 2) return 'Un modèle comporte au moins deux lignes'
  let balanceLines = 0
  for (const [i, l] of lines.entries()) {
    const n = i + 1
    if (!l.accountId) return `Ligne ${n} : compte requis`
    if (!TEMPLATE_SIDES.includes(l.side)) return `Ligne ${n} : sens invalide (débit ou crédit)`
    if (!TEMPLATE_AMOUNT_TYPES.includes(l.amountType)) return `Ligne ${n} : type de montant invalide`
    if (l.amountType === 'FIXED') {
      const a = num(l.amount)
      if (a === null || a < 0) return `Ligne ${n} : montant fixe positif requis`
    }
    if (l.amountType === 'PERCENT') {
      const p = num(l.percent)
      if (p === null || p <= 0 || p > 1000) return `Ligne ${n} : pourcentage compris entre 0 et 1000 requis`
    }
    if (l.amountType === 'BALANCE') balanceLines++
  }
  if (balanceLines > 1) return 'Une seule ligne « solde » par modèle'
  if (!lines.some(l => l.side === 'DEBIT') || !lines.some(l => l.side === 'CREDIT')) {
    return 'Un modèle comporte au moins une ligne au débit et une ligne au crédit'
  }
  // Modèle entièrement en montants fixes : il doit être équilibré
  if (lines.every(l => l.amountType === 'FIXED')) {
    const d = round3(lines.filter(l => l.side === 'DEBIT').reduce((s, l) => s + (num(l.amount) ?? 0), 0))
    const c = round3(lines.filter(l => l.side === 'CREDIT').reduce((s, l) => s + (num(l.amount) ?? 0), 0))
    if (Math.abs(d - c) >= 0.001) return `Modèle déséquilibré : débit ${d.toFixed(3)} ≠ crédit ${c.toFixed(3)}`
  }
  return null
}

/**
 * Calcule les lignes d'écriture d'un modèle pour un montant de base donné.
 * Les lignes à 0 sont conservées (l'utilisateur peut les compléter avant d'enregistrer le brouillon).
 */
export function expandTemplate(lines: TemplateLineInput[], opts: { baseAmount?: number | string | null } = {}): ExpandResult {
  const base = num(opts.baseAmount)
  let missingBase = false
  let needsInput = false
  const out: (ExpandedLine & { balance?: boolean; side: TemplateSide })[] = lines.map(l => {
    let amount = 0
    if (l.amountType === 'FIXED') amount = round3(num(l.amount) ?? 0)
    else if (l.amountType === 'PERCENT') {
      if (base === null) missingBase = true
      amount = round3(((base ?? 0) * (num(l.percent) ?? 0)) / 100)
    } else if (l.amountType === 'INPUT') needsInput = true
    return {
      accountId: l.accountId,
      side: l.side,
      balance: l.amountType === 'BALANCE',
      debit: l.side === 'DEBIT' ? amount : 0,
      credit: l.side === 'CREDIT' ? amount : 0,
      description: l.label?.trim() || null,
    }
  })

  let negativeBalance = false
  const bal = out.find(l => l.balance)
  if (bal) {
    const others = out.filter(l => l !== bal)
    const d = others.reduce((s, l) => s + l.debit, 0)
    const c = others.reduce((s, l) => s + l.credit, 0)
    const amount = round3(bal.side === 'DEBIT' ? c - d : d - c)
    if (amount < 0) negativeBalance = true
    const v = Math.max(0, amount)
    bal.debit = bal.side === 'DEBIT' ? v : 0
    bal.credit = bal.side === 'CREDIT' ? v : 0
  }

  const result = out.map(({ accountId, debit, credit, description }) => ({ accountId, debit, credit, description }))
  const totalDebit = round3(result.reduce((s, l) => s + l.debit, 0))
  const totalCredit = round3(result.reduce((s, l) => s + l.credit, 0))
  return {
    lines: result,
    totalDebit,
    totalCredit,
    balanced: totalDebit > 0 && Math.abs(totalDebit - totalCredit) < 0.001,
    missingBase,
    needsInput,
    negativeBalance,
  }
}

/** Le modèle a-t-il besoin d'un montant de base (au moins une ligne en %) ? */
export const templateNeedsBase = (lines: Pick<TemplateLineInput, 'amountType'>[]) => lines.some(l => l.amountType === 'PERCENT')
