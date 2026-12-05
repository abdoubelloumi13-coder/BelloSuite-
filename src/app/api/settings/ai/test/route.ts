/** POST : teste un fournisseur IA (administrateur) ; 10 essais par heure. */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { enforceAiLimits } from '@/lib/security/ai-limits'
import { testProvider } from '@/services/ai-settings'
import { providerSchema } from '@/lib/llm/schema'

export const runtime = 'nodejs'
export const maxDuration = 40

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN']); if (denied) return denied
    const data = parseBody(providerSchema, await req.json().catch(() => ({})))
    if (data instanceof NextResponse) return data
    const limited = await enforceAiLimits(req, ctx, 'ai-provider-test', 10)
    if (limited) return limited
    return NextResponse.json(await testProvider(ctx.tenantId, data))
  } catch (err) { return handleApiError(err, 'POST settings ai test') }
}
