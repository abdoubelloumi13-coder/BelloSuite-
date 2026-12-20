/**
 * GET  /api/accounting/budgets — budgets du tenant (exercice, nombre de comptes, total)
 * POST /api/accounting/budgets — { periodId, name, granularity: ANNUAL|MONTHLY, notes?, lines: [{ accountPrefix, label?, annual? | months[12] }] }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { listBudgets, createBudget, budgetSchema } from '@/services/budgets'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listBudgets(ctx.tenantId))
  } catch (err) {
    return handleApiError(err, 'GET budgets')
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const data = parseBody(budgetSchema, body)
    if (data instanceof NextResponse) return data
    return NextResponse.json(await createBudget(ctx.tenantId, data), { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST budget')
  }
}
