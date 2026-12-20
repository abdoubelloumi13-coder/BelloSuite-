import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { createSupplierQuote, createSupplierQuoteSchema, listSupplierQuotes } from '@/services/supplier-quotes'

// GET /api/commercial/supplier-quotes?status= — devis fournisseurs / demandes de prix (DF)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await requireTenant(req, searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listSupplierQuotes(ctx.tenantId, searchParams.get('status')))
  } catch (err) {
    return commercialApiError(err, 'GET supplier quotes')
  }
}

// POST /api/commercial/supplier-quotes — numéro DF attribué par le serveur, montants recalculés
export async function POST(req: NextRequest) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = createSupplierQuoteSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    return NextResponse.json(await createSupplierQuote(ctx.tenantId, parsed.data, ctx.user?.id ?? null), { status: 201 })
  } catch (err) {
    return commercialApiError(err, 'POST supplier quote')
  }
}
