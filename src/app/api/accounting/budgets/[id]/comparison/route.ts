/**
 * GET /api/accounting/budgets/:id/comparison?mode=YEAR|MONTH|YTD&month=1..12[&format=csv]
 * Budget vs réel (écritures validées de l'exercice) : écart et %.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { budgetComparisonToCsv, type BudgetCompareMode } from '@/lib/budgets'
import { getBudgetComparison } from '@/services/budgets'

export const runtime = 'nodejs'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const sp = new URL(req.url).searchParams
    const ctx = await getApiContext(req, sp.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    const m = sp.get('mode')
    const mode: BudgetCompareMode = m === 'MONTH' || m === 'YTD' ? m : 'YEAR'
    const month = Number(sp.get('month')) || null
    const result = await getBudgetComparison(ctx.tenantId, id, { mode, month })
    if (sp.get('format') === 'csv') {
      const csv = budgetComparisonToCsv(result, { budgetName: result.budget.name, periodName: result.period.name })
      const safe = `${result.budget.name}-${result.period.name}`.replace(/[^\w.-]+/g, '-').slice(0, 80)
      return new NextResponse(csv, {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="budget-vs-reel-${safe}.csv"`, 'Cache-Control': 'no-store' },
      })
    }
    return NextResponse.json(result)
  } catch (err) {
    return handleApiError(err, 'GET budget comparison')
  }
}
