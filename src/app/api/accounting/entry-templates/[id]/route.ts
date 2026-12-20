/** GET / PUT / DELETE /api/accounting/entry-templates/:id */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { getTemplate, updateTemplate, deleteTemplate, templateSchema } from '@/services/entry-templates'

type P = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await getTemplate(ctx.tenantId, id))
  } catch (err) {
    return handleApiError(err, 'GET entry template')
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
    const data = parseBody(templateSchema, body)
    if (data instanceof NextResponse) return data
    const { id } = await params
    return NextResponse.json(await updateTemplate(ctx.tenantId, id, data))
  } catch (err) {
    return handleApiError(err, 'PUT entry template')
  }
}

export async function DELETE(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const { id } = await params
    return NextResponse.json(await deleteTemplate(ctx.tenantId, id))
  } catch (err) {
    return handleApiError(err, 'DELETE entry template')
  }
}
