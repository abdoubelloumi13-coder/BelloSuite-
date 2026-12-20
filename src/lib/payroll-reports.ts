/**
 * États de paie du mois (fonctions pures) :
 *  - journal de paie par salarié (base, brut, CNSS salarié, imposable, IRPP, CSS, avances, prêts, net,
 *    CNSS employeur, coût employeur) avec totaux ;
 *  - ordre de virement des salaires (salariés payés par virement) et état de caisse (espèces / chèque) ;
 *  - exports CSV compatibles Excel FR (« ; », BOM UTF-8, montants à 3 décimales avec virgule).
 */
import { roundMillime } from '@/lib/payroll'
import { isValidRib, normalizeRib } from '@/lib/matricule'

const n = (v: unknown) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

// ─── CSV ────────────────────────────────────────────────────────────────

const BOM = '\uFEFF'
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  // Neutralise les formules (=, +, -, @) dans les champs texte
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
export const csvAmount = (v: unknown) => roundMillime(n(v)).toFixed(3).replace('.', ',')
export function toCsv(header: string[], rows: unknown[][]): string {
  return BOM + [header, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n') + '\r\n'
}

// ─── Journal de paie ────────────────────────────────────────────────────

export interface JournalPayslip {
  id: string
  statut?: string | null
  salaireBase: unknown
  brutGlobal: unknown
  cnssSalaire: unknown
  salaireImposable: unknown
  irpp: unknown
  css?: unknown
  cnssPatronal?: unknown
  autresDeductions?: unknown
  netAPayer: unknown
  employee: { employeeNumber: string; firstName: string; lastName: string; departement?: string | null }
}
export interface JournalLineRef { payslipId: string; kind: string; amount: unknown }

export interface JournalRow {
  payslipId: string
  employeeNumber: string
  name: string
  department: string
  base: number
  gross: number
  cnssEmployee: number
  taxable: number
  irpp: number
  css: number
  advances: number
  loans: number
  otherDeductions: number
  net: number
  cnssEmployer: number
  employerCost: number
}
export type JournalTotals = Omit<JournalRow, 'payslipId' | 'employeeNumber' | 'name' | 'department'> & { count: number }

const AMOUNT_KEYS = ['base', 'gross', 'cnssEmployee', 'taxable', 'irpp', 'css', 'advances', 'loans', 'otherDeductions', 'net', 'cnssEmployer', 'employerCost'] as const

/**
 * Journal du mois : bulletins annulés exclus, tri par matricule.
 * Avances et prêts viennent des lignes du bulletin ; « autres retenues » = autresDeductions − avances − prêts.
 */
export function buildPayrollJournal(payslips: JournalPayslip[], lines: JournalLineRef[] = []): { rows: JournalRow[]; totals: JournalTotals } {
  const byPayslip = new Map<string, { advances: number; loans: number }>()
  for (const l of lines) {
    const cur = byPayslip.get(l.payslipId) ?? { advances: 0, loans: 0 }
    if (l.kind === 'ADVANCE') cur.advances += n(l.amount)
    if (l.kind === 'LOAN') cur.loans += n(l.amount)
    byPayslip.set(l.payslipId, cur)
  }
  const rows: JournalRow[] = payslips
    .filter(p => p.statut !== 'CANCELLED')
    .map(p => {
      const d = byPayslip.get(p.id) ?? { advances: 0, loans: 0 }
      const gross = roundMillime(n(p.brutGlobal))
      const cnssEmployer = roundMillime(n(p.cnssPatronal))
      const advances = roundMillime(d.advances)
      const loans = roundMillime(d.loans)
      return {
        payslipId: p.id,
        employeeNumber: p.employee.employeeNumber,
        name: `${p.employee.lastName} ${p.employee.firstName}`.trim(),
        department: p.employee.departement ?? '',
        base: roundMillime(n(p.salaireBase)),
        gross,
        cnssEmployee: roundMillime(n(p.cnssSalaire)),
        taxable: roundMillime(n(p.salaireImposable)),
        irpp: roundMillime(n(p.irpp)),
        css: roundMillime(n(p.css)),
        advances,
        loans,
        otherDeductions: roundMillime(Math.max(0, n(p.autresDeductions) - advances - loans)),
        net: roundMillime(n(p.netAPayer)),
        cnssEmployer,
        employerCost: roundMillime(gross + cnssEmployer),
      }
    })
    .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber, 'fr', { numeric: true }))

  const totals = { count: rows.length } as JournalTotals
  for (const k of AMOUNT_KEYS) totals[k] = roundMillime(rows.reduce((s, r) => s + r[k], 0))
  return { rows, totals }
}

export function journalToCsv(rows: JournalRow[], totals: JournalTotals): string {
  const header = ['Matricule', 'Nom et prénom', 'Département', 'Salaire de base', 'Brut', 'CNSS salarié', 'Imposable', 'IRPP', 'CSS', 'Avances', 'Prêts', 'Autres retenues', 'Net à payer', 'CNSS employeur', 'Coût employeur']
  const line = (r: Pick<JournalRow, typeof AMOUNT_KEYS[number]>) => AMOUNT_KEYS.map(k => csvAmount(r[k]))
  return toCsv(header, [
    ...rows.map(r => [r.employeeNumber, r.name, r.department, ...line(r)]),
    ['TOTAL', `${totals.count} salarié(s)`, '', ...line(totals)],
  ])
}

// ─── Ordre de virement / état de caisse ─────────────────────────────────

export interface PaymentPayslip {
  id: string
  statut?: string | null
  netAPayer: unknown
  employee: {
    employeeNumber: string
    firstName: string
    lastName: string
    cin?: string | null
    modePaie?: string | null
    banque?: string | null
    compteBancaire?: string | null
  }
}

export interface PaymentRow {
  payslipId: string
  employeeNumber: string
  name: string
  cin: string
  bank: string
  rib: string
  ribValid: boolean
  amount: number
  mode: 'VIREMENT' | 'CHEQUE' | 'ESPECE'
}

/** Bulletins non annulés à net positif, répartis par mode de paiement. RIB normalisé et contrôlé (20 chiffres). */
export function splitPayments(payslips: PaymentPayslip[]) {
  const rows: PaymentRow[] = payslips
    .filter(p => p.statut !== 'CANCELLED' && n(p.netAPayer) > 0)
    .map(p => {
      const mode = p.employee.modePaie === 'CHEQUE' || p.employee.modePaie === 'ESPECE' ? p.employee.modePaie : 'VIREMENT'
      const rib = normalizeRib(p.employee.compteBancaire)
      return {
        payslipId: p.id,
        employeeNumber: p.employee.employeeNumber,
        name: `${p.employee.lastName} ${p.employee.firstName}`.trim(),
        cin: p.employee.cin ?? '',
        bank: p.employee.banque ?? '',
        rib,
        ribValid: isValidRib(rib),
        amount: roundMillime(n(p.netAPayer)),
        mode: mode as PaymentRow['mode'],
      }
    })
    .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber, 'fr', { numeric: true }))
  const pick = (m: PaymentRow['mode']) => rows.filter(r => r.mode === m)
  const sum = (rs: PaymentRow[]) => roundMillime(rs.reduce((s, r) => s + r.amount, 0))
  const transfers = pick('VIREMENT')
  const cash = pick('ESPECE')
  const cheques = pick('CHEQUE')
  return {
    transfers,
    cash,
    cheques,
    totals: { transfers: sum(transfers), cash: sum(cash), cheques: sum(cheques), all: sum(rows) },
    /** Salariés payés par virement sans RIB valide : à corriger avant d'envoyer l'ordre à la banque */
    invalidRib: transfers.filter(r => !r.ribValid).map(r => `${r.employeeNumber} ${r.name}`),
  }
}

export function transferOrderToCsv(rows: PaymentRow[]): string {
  const total = roundMillime(rows.reduce((s, r) => s + r.amount, 0))
  return toCsv(['Matricule', 'Nom et prénom', 'CIN', 'Banque', 'RIB', 'Montant'], [
    ...rows.map(r => [r.employeeNumber, r.name, r.cin, r.bank, r.rib, csvAmount(r.amount)]),
    ['TOTAL', `${rows.length} salarié(s)`, '', '', '', csvAmount(total)],
  ])
}

export function cashStatementToCsv(rows: PaymentRow[]): string {
  const total = roundMillime(rows.reduce((s, r) => s + r.amount, 0))
  return toCsv(['Matricule', 'Nom et prénom', 'CIN', 'Mode', 'Montant', 'Signature'], [
    ...rows.map(r => [r.employeeNumber, r.name, r.cin, r.mode === 'ESPECE' ? 'Espèces' : 'Chèque', csvAmount(r.amount), '']),
    ['TOTAL', `${rows.length} salarié(s)`, '', '', csvAmount(total), ''],
  ])
}
