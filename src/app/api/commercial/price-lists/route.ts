import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { createPriceList, listPriceLists, priceListSchema } from '@/services/price-lists'

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listPriceLists(ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'GET price lists')
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = priceListSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    return NextResponse.json(await createPriceList(ctx.tenantId, parsed.data), { status: 201 })
  } catch (err) {
    return commercialApiError(err, 'POST price list')
  }
}
