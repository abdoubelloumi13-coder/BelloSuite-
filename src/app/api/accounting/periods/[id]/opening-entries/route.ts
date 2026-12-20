/**
 * GET  /api/accounting/periods/:id/opening-entries?mode=REPORT|KEEP — aperçu des à-nouveaux de l'exercice suivant
 * POST /api/accounting/periods/:id/opening-entries { mode? } — génère (ou recalcule) l'écriture d'à-nouveaux en brouillon
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireAccess } from '@/lib/rbac'
import { getOpeningPreview, generateOpeningEntries } from '@/services/opening-entries'

type P = { params: Promise<{ id: string }> }
const modeOf = (v: unknown) => (v === 'KEEP' ? 'KEEP' : 'REPORT') as 'KEEP' | 'REPORT'

export async function GET(req: NextRequest, { params }: P) {
  try {
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params
    return NextResponse.json(await getOpeningPreview(ctx.tenantId, id, modeOf(new URL(req.url).searchParams.get('mode'))))
  } catch (err) {
    return handleApiError(err, 'opening entries preview')
  }
}

export async function POST(req: NextRequest, { params }: P) {
  try {
    const body = (await req.json().catch(() => ({}))) ?? {}
    const ctx = await getApiContext(req)
    if (ctx instanceof NextResponse) return ctx
    const denied = requireAccess(ctx, 'accounting:write')
    if (denied) return denied
    const { id } = await params
    return NextResponse.json(await generateOpeningEntries(ctx.tenantId, id, modeOf(body.mode)))
  } catch (err) {
    return handleApiError(err, 'generate opening entries')
  }
}
