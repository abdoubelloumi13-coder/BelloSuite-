/**
 * GET  /api/accounting/recurring-entries — récurrences (prochaine échéance, nombre d'échéances dues)
 * POST /api/accounting/recurring-entries — crée une récurrence { templateId, name, frequency, startDate, endDate?, baseAmount? }
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { listRecurring, createRecurring, recurringSchema } from '@/services/entry-templates'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listRecurring(ctx.tenantId))
  } catch (err) {
    return handleApiError(err, 'GET recurring entries')
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const data = parseBody(recurringSchema, body)
    if (data instanceof NextResponse) return data
    return NextResponse.json(await createRecurring(ctx.tenantId, data), { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST recurring entry')
  }
}
