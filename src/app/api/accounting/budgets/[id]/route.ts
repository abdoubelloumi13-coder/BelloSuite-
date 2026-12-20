/** GET / PUT / DELETE /api/accounting/budgets/:id (PUT : remplace l'en-tête et toutes les lignes) */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { getBudget, updateBudget, deleteBudget, budgetSchema } from '@/services/budgets'

type P = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await getBudget(ctx.tenantId, id))
  } catch (err) {
    return handleApiError(err, 'GET budget')
  }
}

export async function PUT(req: NextRequest, { params }: P) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const data = parseBody(budgetSchema, body)
    if (data instanceof NextResponse) return data
    const { id } = await params
    return NextResponse.json(await updateBudget(ctx.tenantId, id, data))
  } catch (err) {
    return handleApiError(err, 'PUT budget')
  }
}

export async function DELETE(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const { id } = await params
    return NextResponse.json(await deleteBudget(ctx.tenantId, id))
  } catch (err) {
    return handleApiError(err, 'DELETE budget')
  }
}
