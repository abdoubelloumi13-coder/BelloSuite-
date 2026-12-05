/**
 * POST /api/ai/assistant/reminder — relance client rédigée (module commercial) :
 * { clientId, tone: cordial|firm|formal_notice, channel: email|sms|whatsapp, lang } → { subject, body, client, invoices, total, provider }.
 * Brouillon seulement : rien n'est envoyé.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { enforceAiLimits } from '@/lib/security/ai-limits'
import { loadTenantModuleState } from '@/lib/module-guard'
import { reminderSchema } from '@/lib/business-assistant'
import { draftReminder } from '@/services/business-assistant'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { enabled } = await loadTenantModuleState(ctx.tenantId)
    if (!enabled.includes('commercial')) return NextResponse.json({ error: 'Module commercial non souscrit' }, { status: 403 })
    const data = parseBody(reminderSchema, await req.json().catch(() => null))
    if (data instanceof NextResponse) return data
    const limited = await enforceAiLimits(req, ctx, 'ai-business-reminder', 40)
    if (limited) return limited
    return NextResponse.json(await draftReminder(ctx.tenantId, data))
  } catch (err) { return handleApiError(err, 'POST ai assistant reminder') }
}
