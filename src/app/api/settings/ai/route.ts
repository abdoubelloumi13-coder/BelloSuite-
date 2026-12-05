/**
 * Fournisseurs IA de l'entreprise. GET : configuration (clés masquées). PUT : administrateur seulement.
 * Les clés sont chiffrées au repos (ASP_ENCRYPTION_KEY) et ne sont jamais renvoyées.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { getAiSettingsView, saveAiSettings } from '@/services/ai-settings'
import { aiSettingsSchema as schema } from '@/lib/llm/schema'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await getAiSettingsView(ctx.tenantId))
  } catch (err) { return handleApiError(err, 'GET settings ai') }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN']); if (denied) return denied
    const data = parseBody(schema, await req.json().catch(() => ({})))
    if (data instanceof NextResponse) return data
    return NextResponse.json(await saveAiSettings(ctx.tenantId, data))
  } catch (err) { return handleApiError(err, 'PUT settings ai') }
}
