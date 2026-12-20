/**
 * POST /api/accounting/recurring-entries/generate { recurringId?, asOf? (AAAA-MM-JJ, défaut : aujourd'hui) }
 * « Générer les échéances dues » : crée en brouillon les échéances non encore générées (idempotent).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { parseDateParam } from '@/lib/ledger'
import { generateDueRecurring } from '@/services/entry-templates'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) ?? {}
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const asOf = body.asOf ? parseDateParam(String(body.asOf)) : new Date()
    if (!asOf) return NextResponse.json({ error: 'Date invalide' }, { status: 400 })
    const recurringId = typeof body.recurringId === 'string' && body.recurringId ? body.recurringId : undefined
    return NextResponse.json(await generateDueRecurring(ctx.tenantId, { asOf, recurringId }))
  } catch (err) {
    return handleApiError(err, 'POST generate recurring entries')
  }
}
