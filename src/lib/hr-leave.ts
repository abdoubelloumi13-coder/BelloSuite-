/**
 * État des congés annuels (fonction pure) :
 *  - acquis = mois de service dans l'année (jusqu'au mois de référence) × jours par mois (paramètre, 1 par défaut,
 *    art. 113 du Code du travail) ;
 *  - pris = jours ouvrables (hors dimanches) des absences CONGE_PAYE APPROUVÉES tombant dans l'année ;
 *  - solde = acquis − pris (peut être négatif si le congé a été pris par anticipation).
 * Les reliquats des années précédentes ne sont pas repris automatiquement.
 */
import { roundMillime } from '@/lib/payroll'
import { absenceWorkingDaysInMonth } from '@/lib/hr-attendance'
import { monthsOfServiceInYear } from '@/lib/payroll-movements'
import { toCsv } from '@/lib/payroll-reports'

export interface LeaveEmployee {
  id: string
  employeeNumber: string
  firstName: string
  lastName: string
  departement?: string | null
  hireDate?: Date | string | null
}
export interface LeaveAbsence {
  employeeId: string
  type: string
  statut: string
  dateDebut: Date | string
  dateFin: Date | string
}
export interface LeaveRow {
  employeeId: string
  employeeNumber: string
  name: string
  department: string
  monthsOfService: number
  acquired: number
  taken: number
  balance: number
}

/** Jours ouvrables d'une absence compris dans l'année civile. */
export function absenceWorkingDaysInYear(a: Pick<LeaveAbsence, 'dateDebut' | 'dateFin'>, year: number): number {
  let total = 0
  for (let m = 1; m <= 12; m++) total += absenceWorkingDaysInMonth(a, m, year)
  return total
}

/**
 * @param uptoMonth mois de référence (inclus) pour l'acquisition : 12 pour une année close, le mois en cours sinon.
 */
export function buildLeaveBalances(
  employees: LeaveEmployee[],
  absences: LeaveAbsence[],
  opts: { year: number; uptoMonth: number; daysPerMonth: number },
): LeaveRow[] {
  const takenBy = new Map<string, number>()
  for (const a of absences) {
    if (a.type !== 'CONGE_PAYE' || a.statut !== 'APPROUVE') continue
    takenBy.set(a.employeeId, (takenBy.get(a.employeeId) ?? 0) + absenceWorkingDaysInYear(a, opts.year))
  }
  return employees
    .map(e => {
      const hire = e.hireDate ? new Date(e.hireDate) : null
      const notYetHired = hire && !Number.isNaN(hire.getTime()) && hire.getUTCFullYear() > opts.year
      const months = notYetHired ? 0 : monthsOfServiceInYear(e.hireDate, opts.year, opts.uptoMonth)
      const acquired = roundMillime(months * Math.max(0, opts.daysPerMonth))
      const taken = takenBy.get(e.id) ?? 0
      return {
        employeeId: e.id,
        employeeNumber: e.employeeNumber,
        name: `${e.lastName} ${e.firstName}`.trim(),
        department: e.departement ?? '',
        monthsOfService: months,
        acquired,
        taken,
        balance: roundMillime(acquired - taken),
      }
    })
    .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber, 'fr', { numeric: true }))
}

const d1 = (x: number) => String(roundMillime(x)).replace('.', ',')

export function leaveBalancesToCsv(rows: LeaveRow[], year: number): string {
  return toCsv(['Matricule', 'Nom et prénom', 'Département', `Mois de service ${year}`, 'Jours acquis', 'Jours pris', 'Solde'],
    rows.map(r => [r.employeeNumber, r.name, r.department, r.monthsOfService, d1(r.acquired), d1(r.taken), d1(r.balance)]))
}
