import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { deletePriceList, priceListSchema, updatePriceList } from '@/services/price-lists'

type Params = { params: Promise<{ id: string }> }

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = priceListSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    const { id } = await params
    return NextResponse.json(await updatePriceList(id, ctx.tenantId, parsed.data))
  } catch (err) {
    return commercialApiError(err, 'PUT price list')
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await deletePriceList(id, ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'DELETE price list')
  }
}
