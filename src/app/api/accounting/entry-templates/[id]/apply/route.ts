/**
 * POST /api/accounting/entry-templates/:id/apply — « Utiliser ce modèle » : crée une écriture BROUILLON
 * { date, baseAmount?, description?, reference?, lines? } (lines : montants ajustés par l'utilisateur).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { applyTemplate, applyTemplateSchema } from '@/services/entry-templates'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 })
    const ctx = await getApiContext(req, body.tenantId)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const data = parseBody(applyTemplateSchema, body)
    if (data instanceof NextResponse) return data
    const { id } = await params
    return NextResponse.json(await applyTemplate(ctx.tenantId, id, data), { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST apply entry template')
  }
}
