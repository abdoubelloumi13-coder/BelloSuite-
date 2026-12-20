import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { clientGroupSchema, deleteClientGroup, updateClientGroup } from '@/services/price-lists'

type Params = { params: Promise<{ id: string }> }

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const parsed = clientGroupSchema.safeParse(body)
    if (!parsed.success) return zodErrorResponse(parsed.error)
    const { id } = await params
    return NextResponse.json(await updateClientGroup(id, ctx.tenantId, parsed.data))
  } catch (err) {
    return commercialApiError(err, 'PUT client group')
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await deleteClientGroup(id, ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'DELETE client group')
  }
}
