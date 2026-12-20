import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError } from '@/lib/commercial/api-helpers'
import { convertSupplierQuoteSchema, convertSupplierQuoteToOrder } from '@/services/supplier-quotes'

// POST /api/commercial/supplier-quotes/:id/convert — devis fournisseur → bon de commande fournisseur (brouillon)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) ?? {}
    const ctx = await requireTenant(req, typeof body?.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = convertSupplierQuoteSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    const { id } = await params
    return NextResponse.json(await convertSupplierQuoteToOrder(id, ctx.tenantId, parsed.data), { status: 201 })
  } catch (err) {
    return commercialApiError(err, 'CONVERT supplier quote')
  }
}
