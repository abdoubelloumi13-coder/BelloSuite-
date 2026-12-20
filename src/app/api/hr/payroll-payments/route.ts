import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { cashStatementToCsv, splitPayments, transferOrderToCsv } from '@/lib/payroll-reports'
import { getCompanyProfile } from '@/lib/company-profile'
import { csvResponse, hrPlusErrorResponse, periodFromSearch } from '@/services/hr-plus'

/**
 * GET /api/hr/payroll-payments?month=&year=[&format=csv&kind=transfer|cash]
 * Ordre de virement des salaires (salariés payés par virement : matricule, nom, CIN, RIB, montant, total)
 * et état de caisse (espèces / chèques) à partir des bulletins non annulés du mois.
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
      include: { employee: { select: { employeeNumber: true, firstName: true, lastName: true, cin: true, modePaie: true, banque: true, compteBancaire: true } } },
    })
    const split = splitPayments(payslips)
    const period = `${year}-${String(month).padStart(2, '0')}`
    if (sp.get('format') === 'csv') {
      return sp.get('kind') === 'cash'
        ? csvResponse(cashStatementToCsv([...split.cash, ...split.cheques]), `etat-caisse-salaires-${period}.csv`)
        : csvResponse(transferOrderToCsv(split.transfers), `ordre-virement-salaires-${period}.csv`)
    }
    const company = await getCompanyProfile(ctx.tenantId).catch(() => null)
    return NextResponse.json({ month, year, company, ...split })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Ordre de virement indisponible')
  }
}
