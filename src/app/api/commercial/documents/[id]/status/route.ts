import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api-auth'
import { zodErrorResponse } from '@/lib/zod-errors'
import { commercialApiError } from '@/lib/commercial/api-helpers'
import { STATUS_ACTIONS } from '@/lib/commercial/document-status'
import { changeDocumentStatus } from '@/services/document-status'

const schema = z.object({ tenantId: z.string().optional(), action: z.enum(STATUS_ACTIONS) })

// POST /api/commercial/documents/:id/status { action: MARK_SENT | ACCEPT | REJECT | CANCEL | REOPEN }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await req.json().catch(() => null)
    const parsed = schema.safeParse(body ?? {})
    if (!parsed.success) return zodErrorResponse(parsed.error)
    const ctx = await requireTenant(req, parsed.data.tenantId ?? null)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await changeDocumentStatus(id, ctx.tenantId, parsed.data.action))
  } catch (err) {
    return commercialApiError(err, 'POST document status')
  }
}
