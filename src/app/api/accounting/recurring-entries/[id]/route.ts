/**
 * PUT    /api/accounting/recurring-entries/:id — modifie (corps complet) ou active / désactive ({ isActive } seul)
 * DELETE /api/accounting/recurring-entries/:id — supprime la planification (les écritures générées restent)
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { updateRecurring, deleteRecurring, setRecurringActive, recurringSchema } from '@/services/entry-templates'

type P = { params: Promise<{ id: string }> }

export async function PUT(req: NextRequest, { params }: P) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const { id } = await params
    const keys = Object.keys(body).filter(k => k !== 'tenantId')
    if (keys.length === 1 && keys[0] === 'isActive' && typeof body.isActive === 'boolean') {
      return NextResponse.json(await setRecurringActive(ctx.tenantId, id, body.isActive))
    }
    const data = parseBody(recurringSchema, body)
    if (data instanceof NextResponse) return data
    return NextResponse.json(await updateRecurring(ctx.tenantId, id, data))
  } catch (err) {
    return handleApiError(err, 'PUT recurring entry')
  }
}

export async function DELETE(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const { id } = await params
    return NextResponse.json(await deleteRecurring(ctx.tenantId, id))
  } catch (err) {
    return handleApiError(err, 'DELETE recurring entry')
  }
}
