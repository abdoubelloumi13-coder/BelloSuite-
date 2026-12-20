/**
 * GET  /api/accounting/entry-templates — modèles de saisie du tenant
 * POST /api/accounting/entry-templates — crée un modèle (journal + lignes : compte, libellé, sens, montant / % / solde)
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { listTemplates, createTemplate, templateSchema } from '@/services/entry-templates'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await listTemplates(ctx.tenantId))
  } catch (err) {
    return handleApiError(err, 'GET entry templates')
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
    const data = parseBody(templateSchema, body)
    if (data instanceof NextResponse) return data
    return NextResponse.json(await createTemplate(ctx.tenantId, data), { status: 201 })
  } catch (err) {
    return handleApiError(err, 'POST entry template')
  }
}
