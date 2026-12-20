/**
 * À-nouveaux (report des soldes de bilan d'un exercice clôturé sur l'exercice suivant) — logique pure.
 *
 * - Seules les classes 1 à 5 sont reportées, compte par compte, du côté de leur solde.
 * - Mode REPORT (défaut) : les comptes de résultat 13x (131 bénéfice, 135 perte) ne sont pas reportés tels
 *   quels ; leur solde net est porté au compte 121 « Résultats reportés » (plan tunisien), fusionné avec
 *   le solde existant de 121. Mode KEEP : 13x reportés tels quels (affectation passée ensuite en OD).
 * - Les classes 6 et 7 doivent être soldées (exercice clôturé) ; un reliquat est signalé, jamais reporté.
 *
 * Marquage : l'écriture générée porte la référence « ANOUVEAU:<id exercice source> ». Comme le bilan, la
 * balance et le grand livre de BelloSuite sont CUMULATIFS depuis l'origine, ces écritures doivent être
 * écartées de tout calcul cumulatif (sinon double comptage) et retenues seulement quand la plage commence
 * à leur date (ouverture de l'exercice N+1). Voir `openingEntriesWhere`.
 */
import type { Prisma } from '@prisma/client'

export const OPENING_JOURNAL_CODE = 'AN'
export const OPENING_JOURNAL_NAME = 'À-nouveaux'
export const OPENING_REF_PREFIX = 'ANOUVEAU:'
export const RETAINED_EARNINGS_ACCOUNT = '121'
export const openingReference = (sourcePeriodId: string) => `${OPENING_REF_PREFIX}${sourcePeriodId}`

export type OpeningResultMode = 'REPORT' | 'KEEP'

export interface OpeningLine { accountNumber: string; debit: number; credit: number }

export interface OpeningResult {
  lines: OpeningLine[]
  /** Résultat net transféré en 121 (positif = bénéfice) — mode REPORT. */
  result: number
  totalDebit: number
  totalCredit: number
  /** Débit − crédit des lignes (0 attendu). */
  imbalance: number
  /** Solde résiduel des classes 6 et 7 (0 attendu après clôture). */
  unclosedManagement: number
}

const r3 = (n: number) => { const v = Math.round((Number(n) || 0) * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const isBalanceSheet = (acc: string) => /^[1-5]/.test(acc)

/** `balances` : solde débit − crédit par numéro de compte, cumulé jusqu'à la fin de l'exercice clôturé. */
export function buildOpeningLines(
  balances: Map<string, number>,
  opts: { mode?: OpeningResultMode; resultAccount?: string } = {},
): OpeningResult {
  const mode = opts.mode ?? 'REPORT'
  const resultAccount = opts.resultAccount ?? RETAINED_EARNINGS_ACCOUNT
  const net = new Map<string, number>()
  let unclosed = 0
  let result13 = 0
  for (const [rawAcc, v] of balances) {
    const acc = String(rawAcc).trim()
    const val = r3(v)
    if (/^[67]/.test(acc)) { unclosed = r3(unclosed + val); continue }
    if (!isBalanceSheet(acc) || val === 0) continue
    if (mode === 'REPORT' && acc.startsWith('13')) { result13 = r3(result13 + val); continue }
    net.set(acc, r3((net.get(acc) ?? 0) + val))
  }
  if (mode === 'REPORT' && result13 !== 0) net.set(resultAccount, r3((net.get(resultAccount) ?? 0) + result13))

  const lines: OpeningLine[] = [...net.entries()]
    .filter(([, v]) => v !== 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([accountNumber, v]) => (v > 0 ? { accountNumber, debit: v, credit: 0 } : { accountNumber, debit: 0, credit: r3(-v) }))
  const totalDebit = r3(lines.reduce((s, l) => s + l.debit, 0))
  const totalCredit = r3(lines.reduce((s, l) => s + l.credit, 0))
  return {
    lines,
    result: r3(-result13),
    totalDebit,
    totalCredit,
    imbalance: r3(totalDebit - totalCredit),
    unclosedManagement: unclosed,
  }
}

/** Exercice suivant par défaut : du lendemain de la clôture, pour 12 mois. */
export function nextPeriodBounds(endDate: Date | string): { name: string; startDate: Date; endDate: Date } {
  const e = new Date(endDate)
  const start = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate() + 1))
  const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate() - 1))
  const calendar = start.getUTCMonth() === 0 && start.getUTCDate() === 1
  const name = calendar ? String(start.getUTCFullYear()) : `${start.toISOString().slice(0, 10)}_${end.toISOString().slice(0, 10)}`
  return { name, startDate: start, endDate: end }
}

// ─── Filtres Prisma (écritures d'à-nouveaux générées) ─────────────────────────

/**
 * Écritures à retenir dans un calcul :
 *  - sans `start` (cumul depuis l'origine) : toutes SAUF les à-nouveaux générés (déjà couverts par l'historique) ;
 *  - avec `start` : les à-nouveaux datés au plus tard du jour de `start` sont retenus (soldes d'ouverture
 *    de la plage), ceux datés après sont écartés (ils doubleraient les mouvements de la plage).
 * Forme explicite `reference: null` : en Prisma, un filtre NOT sur une colonne nullable exclut les NULL.
 */
export function openingEntriesWhere(start?: Date | null): Prisma.JournalEntryWhereInput {
  const keep: Prisma.JournalEntryWhereInput[] = [
    { reference: null },
    { NOT: { reference: { startsWith: OPENING_REF_PREFIX } } },
  ]
  if (start) {
    const s = new Date(start)
    keep.push({ date: { lte: new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()) + 86_399_999) } })
  }
  return { OR: keep }
}

/** Toutes les écritures sauf les à-nouveaux générés (TVA, trésorerie, rapprochement, flux). */
export function excludeOpeningEntries(): Prisma.JournalEntryWhereInput {
  return openingEntriesWhere(null)
}
