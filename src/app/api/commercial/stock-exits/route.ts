import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { createStockExit, createStockExitSchema, listStockExits } from '@/services/stock-exits'

const day = (v: string | null, end = false) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  return new Date(`${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z`)
}

// GET /api/commercial/stock-exits?from=AAAA-MM-JJ&to=AAAA-MM-JJ — bons de sortie (BS)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await requireTenant(req, searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listStockExits(ctx.tenantId, { from: day(searchParams.get('from')), to: day(searchParams.get('to'), true) }))
  } catch (err) {
    return commercialApiError(err, 'GET stock exits')
  }
}

// POST /api/commercial/stock-exits — sortie de stock sans facture (mouvements EXIT, numéro BS)
export async function POST(req: NextRequest) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = createStockExitSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    return NextResponse.json(await createStockExit(ctx.tenantId, parsed.data, ctx.user?.id ?? null), { status: 201 })
  } catch (err) {
    return commercialApiError(err, 'POST stock exit')
  }
}
