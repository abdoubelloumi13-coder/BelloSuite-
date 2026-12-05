/**
 * POST /api/ai/assistant/ask — assistant de gestion : { question, history? } → { answer, provider, lang, asOf }.
 * Réservé aux administrateurs (l'instantané contient CA, créances, trésorerie, paie). 30 questions / heure.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { enforceAiLimits } from '@/lib/security/ai-limits'
import { loadTenantModuleState } from '@/lib/module-guard'
import { askSchema } from '@/lib/business-assistant'
import { askBusiness } from '@/services/business-assistant'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN']); if (denied) return denied
    const data = parseBody(askSchema, await req.json().catch(() => null))
    if (data instanceof NextResponse) return data
    const limited = await enforceAiLimits(req, ctx, 'ai-business-ask', 30)
    if (limited) return limited
    const { enabled } = await loadTenantModuleState(ctx.tenantId)
    return NextResponse.json(await askBusiness(ctx.tenantId, enabled, data.question, data.history))
  } catch (err) { return handleApiError(err, 'POST ai assistant ask') }
}
