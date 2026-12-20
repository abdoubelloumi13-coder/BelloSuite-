import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { buildLeaveBalances, leaveBalancesToCsv } from '@/lib/hr-leave'
import { csvResponse, getHrSettingsSafe, hrPlusErrorResponse } from '@/services/hr-plus'

/**
 * GET /api/hr/leaves?year=[&format=csv]
 * État des congés annuels des salariés actifs : acquis (mois de service × jours/mois), pris (congés payés
 * approuvés), solde. Année en cours : acquisition jusqu'au mois en cours ; année passée : 12 mois.
 */
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  const now = new Date()
  const y = parseInt(sp.get('year') || '', 10)
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.getFullYear()
  const uptoMonth = year < now.getFullYear() ? 12 : year > now.getFullYear() ? 0 : now.getMonth() + 1
  try {
    const { settings, available } = await getHrSettingsSafe(ctx.tenantId)
    const yearStart = new Date(Date.UTC(year, 0, 1))
    const nextYear = new Date(Date.UTC(year + 1, 0, 1))
    const [employees, absences] = await Promise.all([
      prisma.employee.findMany({
        where: { tenantId: ctx.tenantId, isActive: true },
        select: { id: true, employeeNumber: true, firstName: true, lastName: true, departement: true, hireDate: true },
      }),
      prisma.absence.findMany({
        where: { tenantId: ctx.tenantId, type: 'CONGE_PAYE', statut: 'APPROUVE', dateDebut: { lt: nextYear }, dateFin: { gte: yearStart } },
        select: { employeeId: true, type: true, statut: true, dateDebut: true, dateFin: true },
      }),
    ])
    const rows = buildLeaveBalances(employees, absences, { year, uptoMonth, daysPerMonth: settings.leaveDaysPerMonth })
    if (sp.get('format') === 'csv') return csvResponse(leaveBalancesToCsv(rows, year), `etat-conges-${year}.csv`)
    return NextResponse.json({ year, uptoMonth, daysPerMonth: settings.leaveDaysPerMonth, settingsAvailable: available, rows })
  } catch (e) {
    return hrPlusErrorResponse(e, 'État des congés indisponible')
  }
}
