import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { cancelStockExit, getStockExit } from '@/services/stock-exits'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await getStockExit(id, ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'GET stock exit')
  }
}

// PATCH /api/commercial/stock-exits/:id { action: 'CANCEL' } — annulation (réintégration en stock)
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    if (body.action !== 'CANCEL') return NextResponse.json({ error: 'Action inconnue (CANCEL attendu)', field: 'action' }, { status: 400 })
    const { id } = await params
    return NextResponse.json(await cancelStockExit(id, ctx.tenantId, ctx.user?.id ?? null))
  } catch (err) {
    return commercialApiError(err, 'PATCH stock exit')
  }
}
