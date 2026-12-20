/**
 * GET /api/accounting/aged-balance?kind=clients|suppliers&asOf=AAAA-MM-JJ[&format=csv&detail=0]
 * Balance âgée à une date : tranches Non échu, 0-30, 31-60, 61-90, +90 jours ; export CSV (Excel, « ; »).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { parseDateParam } from '@/lib/ledger'
import { agedBalanceToCsv } from '@/lib/aged-balance'
import { getAgedBalance } from '@/services/aged-balance'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams
    const ctx = await getApiContext(req, sp.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const kind = sp.get('kind') === 'suppliers' ? 'suppliers' : 'clients'
    const asOf = sp.get('asOf') ? parseDateParam(sp.get('asOf')) : new Date()
    if (!asOf) return NextResponse.json({ error: 'Date d\u2019arrêté invalide' }, { status: 400 })
    const term = Number(sp.get('supplierTermDays'))
    const result = await getAgedBalance(ctx.tenantId, kind, asOf, { supplierTermDays: Number.isInteger(term) && term >= 0 && term <= 365 ? term : undefined })
    if (sp.get('format') === 'csv') {
      const csv = agedBalanceToCsv(result, { kind, detail: sp.get('detail') !== '0' })
      const name = `balance-agee-${kind === 'clients' ? 'clients' : 'fournisseurs'}-${result.asOf}.csv`
      return new NextResponse(csv, {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' },
      })
    }
    return NextResponse.json(result)
  } catch (err) {
    return handleApiError(err, 'GET aged balance')
  }
}
