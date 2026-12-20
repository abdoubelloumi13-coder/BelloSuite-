/**
 * Export FEC (fichier des écritures comptables) — logique pure.
 *
 * Format texte tabulé, 18 colonnes dans l'ordre normalisé, une ligne d'en-tête, une ligne par mouvement :
 *   JournalCode, JournalLib, EcritureNum, EcritureDate, CompteNum, CompteLib, CompAuxNum, CompAuxLib,
 *   PieceRef, PieceDate, EcritureLib, Debit, Credit, EcritureLet, DateLet, ValidDate, Montantdevise, Idevise
 * Dates AAAAMMJJ ; montants avec virgule décimale, sans séparateur de milliers, en dinars à 3 décimales ;
 * tabulations et retours à la ligne retirés des zones de texte ; fin de ligne CRLF.
 */
export const FEC_COLUMNS = [
  'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib', 'CompAuxNum', 'CompAuxLib',
  'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
] as const

export interface FecEntryInput {
  entryNumber: string
  date: Date | string
  description: string
  reference?: string | null
  isPosted: boolean
  /** Date de validation (à défaut : date de dernière modification d'une écriture validée). */
  validatedAt?: Date | string | null
  journal: { code: string; name: string }
  lines: {
    debit: number | string | { toString(): string }
    credit: number | string | { toString(): string }
    description?: string | null
    account: { accountNumber: string; name: string }
    auxNumber?: string | null
    auxName?: string | null
    letter?: string | null
    letterDate?: Date | string | null
  }[]
}

export interface FecResult {
  content: string
  lineCount: number
  entryCount: number
  totalDebit: number
  totalCredit: number
  balanced: boolean
  /** Numéros des écritures déséquilibrées (ne devrait pas arriver : contrôle de cohérence). */
  unbalancedEntries: string[]
}

const r3 = (n: number) => { const v = Math.round((Number(n) || 0) * 1000) / 1000; return Object.is(v, -0) ? 0 : v }

export function fecDate(d: Date | string | null | undefined): string {
  if (!d) return ''
  const x = new Date(d)
  if (Number.isNaN(x.getTime())) return ''
  return `${x.getUTCFullYear()}${String(x.getUTCMonth() + 1).padStart(2, '0')}${String(x.getUTCDate()).padStart(2, '0')}`
}

export function fecAmount(v: unknown): string {
  return r3(Number(String(v ?? 0))).toFixed(3).replace('.', ',')
}

/** Zone de texte : pas de tabulation ni de saut de ligne, espaces resserrés. */
export function fecText(v: unknown): string {
  return String(v ?? '').replace(/[\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

export function buildFec(entries: FecEntryInput[]): FecResult {
  const sorted = [...entries].sort((a, b) => {
    const da = new Date(a.date).getTime(), db = new Date(b.date).getTime()
    return da - db || a.journal.code.localeCompare(b.journal.code) || a.entryNumber.localeCompare(b.entryNumber)
  })
  const out: string[] = [FEC_COLUMNS.join('\t')]
  let totalDebit = 0, totalCredit = 0, lineCount = 0
  const unbalanced: string[] = []
  for (const e of sorted) {
    let d = 0, c = 0
    const validDate = e.isPosted ? fecDate(e.validatedAt ?? e.date) : ''
    for (const l of e.lines) {
      const debit = r3(Number(String(l.debit ?? 0)))
      const credit = r3(Number(String(l.credit ?? 0)))
      if (debit === 0 && credit === 0) continue
      d += debit; c += credit
      out.push([
        fecText(e.journal.code),
        fecText(e.journal.name),
        fecText(e.entryNumber),
        fecDate(e.date),
        fecText(l.account.accountNumber),
        fecText(l.account.name),
        fecText(l.auxNumber),
        fecText(l.auxName),
        fecText(e.reference || e.entryNumber),
        fecDate(e.date),
        fecText(l.description || e.description),
        fecAmount(debit),
        fecAmount(credit),
        fecText(l.letter),
        fecDate(l.letterDate ?? null),
        validDate,
        '',
        '',
      ].join('\t'))
      lineCount++
    }
    if (Math.abs(r3(d) - r3(c)) >= 0.001) unbalanced.push(e.entryNumber)
    totalDebit += d; totalCredit += c
  }
  totalDebit = r3(totalDebit); totalCredit = r3(totalCredit)
  return {
    content: out.join('\r\n') + '\r\n',
    lineCount,
    entryCount: sorted.length,
    totalDebit,
    totalCredit,
    balanced: Math.abs(totalDebit - totalCredit) < 0.001,
    unbalancedEntries: unbalanced,
  }
}

/** Nom normalisé : <identifiant fiscal>FEC<AAAAMMJJ de clôture>.txt (identifiant réduit aux lettres et chiffres). */
export function fecFileName(fiscalId: string | null | undefined, endDate: Date | string): string {
  const id = String(fiscalId ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase() || 'BELLOSUITE'
  return `${id}FEC${fecDate(endDate)}.txt`
}
