/**
 * GET /api/treasury/forecast?days=90 — trésorerie prévisionnelle par semaine (administrateur de l'entreprise).
 * Lit les modules souscrits : compta (ouverture), commercial (clients, fournisseurs, TVA), RH (paie).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { loadTenantModuleState } from '@/lib/module-guard'
import { getCashForecast } from '@/services/cash-forecast'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams
    const ctx = await getApiContext(req, sp.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN'])
    if (denied) return denied
    const days = Math.min(180, Math.max(14, Number(sp.get('days')) || 90))
    const { enabled } = await loadTenantModuleState(ctx.tenantId)
    if (!enabled.some(m => ['accounting', 'commercial', 'hr'].includes(m))) {
      return NextResponse.json({ error: 'Module Commercial, Comptabilité ou RH requis' }, { status: 403 })
    }
    return NextResponse.json(await getCashForecast(ctx.tenantId, enabled, { horizonDays: days }))
  } catch (err) {
    return handleApiError(err, 'GET treasury forecast')
  }
}
