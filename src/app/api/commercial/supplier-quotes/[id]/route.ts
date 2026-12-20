import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import {
  changeSupplierQuoteStatus, deleteSupplierQuote, getSupplierQuote, supplierQuoteActionSchema,
  updateSupplierQuote, updateSupplierQuoteSchema,
} from '@/services/supplier-quotes'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await getSupplierQuote(id, ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'GET supplier quote')
  }
}

// PATCH /api/commercial/supplier-quotes/:id — { action } (statut) ou champs / lignes (modification)
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    if (body.action !== undefined) {
      const parsed = supplierQuoteActionSchema.safeParse(body)
      if (!parsed.success) return zodErrorResponse(parsed.error)
      return NextResponse.json(await changeSupplierQuoteStatus(id, ctx.tenantId, parsed.data.action))
    }
    const parsed = updateSupplierQuoteSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    return NextResponse.json(await updateSupplierQuote(id, ctx.tenantId, parsed.data))
  } catch (err) {
    return commercialApiError(err, 'PATCH supplier quote')
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await deleteSupplierQuote(id, ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'DELETE supplier quote')
  }
}
