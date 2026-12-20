import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { buildPayrollJournal, journalToCsv } from '@/lib/payroll-reports'
import { hrPlusSchemaError } from '@/lib/payroll-movements'
import { getCompanyProfile } from '@/lib/company-profile'
import { csvResponse, hrPlusErrorResponse, periodFromSearch } from '@/services/hr-plus'

/**
 * GET /api/hr/payroll-journal?month=&year=[&format=csv]
 * Journal de paie du mois : une ligne par bulletin non annulé + totaux.
 * Le détail avances / prêts vient des lignes de bulletin (migration 20261218110000) ; sans elles, il est à 0
 * et le total des retenues reste dans « autres retenues ».
 */
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  const { month, year } = periodFromSearch(sp)
  try {
    const payslips = await prisma.paySlip.findMany({
      where: { tenantId: ctx.tenantId, mois: month, annee: year },
      include: { employee: { select: { employeeNumber: true, firstName: true, lastName: true, departement: true } } },
    })
    let lines: Array<{ payslipId: string; kind: string; amount: unknown }> = []
    let migrationWarning: string | null = null
    try {
      lines = await prisma.paySlipLine.findMany({
        where: { tenantId: ctx.tenantId, mois: month, annee: year, kind: { in: ['ADVANCE', 'LOAN'] } },
        select: { payslipId: true, kind: true, amount: true },
      })
    } catch (e) {
      migrationWarning = hrPlusSchemaError(e)
      if (!migrationWarning) throw e
    }
    const journal = buildPayrollJournal(payslips, lines)
    if (sp.get('format') === 'csv') {
      return csvResponse(journalToCsv(journal.rows, journal.totals), `journal-paie-${year}-${String(month).padStart(2, '0')}.csv`)
    }
    const company = await getCompanyProfile(ctx.tenantId).catch(() => null)
    return NextResponse.json({ month, year, company, ...journal, warning: migrationWarning })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Journal de paie indisponible')
  }
}
