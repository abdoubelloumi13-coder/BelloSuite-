import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { commercialApiError, invalidJson, readJsonBody } from '@/lib/commercial/api-helpers'
import { getDocumentSettings, saveDocumentSettings } from '@/services/document-settings'

// GET /api/commercial/document-settings — numérotation, modèle de facture, cachet, montant en lettres, langue
export async function GET(req: NextRequest) {
  try {
    const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await getDocumentSettings(ctx.tenantId))
  } catch (err) {
    return commercialApiError(err, 'GET document settings')
  }
}

// PUT /api/commercial/document-settings — mise à jour partielle (administrateur)
export async function PUT(req: NextRequest) {
  try {
    const body = await readJsonBody(req)
    if (!body) return invalidJson()
    const ctx = await requireTenant(req, typeof body.tenantId === 'string' ? body.tenantId : null)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'settings:write')
    if (denied) return denied
    const { tenantId: _ignored, ...patch } = body
    void _ignored
    return NextResponse.json(await saveDocumentSettings(ctx.tenantId, patch))
  } catch (err) {
    return commercialApiError(err, 'PUT document settings')
  }
}
