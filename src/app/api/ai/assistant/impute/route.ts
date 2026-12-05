/**
 * POST /api/ai/assistant/impute — imputation comptable suggérée (module comptabilité) :
 * { description, amountTTC?, vatRate?, counterpart? } → { lines[{account, accountName, side, label, amount}], balanced, explanation, confidence, provider }.
 * Une proposition seulement : rien n'est enregistré.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { enforceAiLimits } from '@/lib/security/ai-limits'
import { loadTenantModuleState } from '@/lib/module-guard'
import { imputeSchema } from '@/lib/business-assistant'
import { suggestImputation } from '@/services/business-assistant'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { enabled } = await loadTenantModuleState(ctx.tenantId)
    if (!enabled.includes('accounting')) return NextResponse.json({ error: 'Module comptabilité non souscrit' }, { status: 403 })
    const data = parseBody(imputeSchema, await req.json().catch(() => null))
    if (data instanceof NextResponse) return data
    const limited = await enforceAiLimits(req, ctx, 'ai-business-impute', 40)
    if (limited) return limited
    return NextResponse.json(await suggestImputation(ctx.tenantId, data))
  } catch (err) { return handleApiError(err, 'POST ai assistant impute') }
}
