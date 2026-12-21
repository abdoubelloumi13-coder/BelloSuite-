import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { settingsSchema } from '@/lib/payroll-movements'
import { getHrSettings, getStateCnssSupportStart, hrPlusErrorResponse, parseInput, setStateCnssSupportStart } from '@/services/hr-plus'
import { validateStateCnssSupportStart } from '@/lib/payroll'

/** GET /api/hr/payroll-settings — 13e mois, jours de congé acquis par mois, langue du bulletin. */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    const [s, stateCnssSupportStart] = await Promise.all([getHrSettings(ctx.tenantId), getStateCnssSupportStart(ctx.tenantId)])
    return NextResponse.json({ ...s, stateCnssSupportStart })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Lecture des paramètres RH impossible')
  }
}

/** PUT /api/hr/payroll-settings — mise à jour partielle (liste blanche zod). */
export async function PUT(req: NextRequest) {
  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Requête invalide (JSON attendu)' }, { status: 400 }) }
  const ctx = await requireTenant(req, (body as { tenantId?: string } | null)?.tenantId)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(settingsSchema, body)
  if (data instanceof NextResponse) return data
  // LF 2027 art. 14 : début d'activité (Tenant.settings.payroll), hors table des paramètres RH
  const rawStart = (body as { stateCnssSupportStart?: unknown } | null)?.stateCnssSupportStart
  const start = rawStart === undefined ? null : validateStateCnssSupportStart(rawStart)
  if (start && !start.ok) return NextResponse.json({ error: start.error }, { status: 400 })
  try {
    if (start?.ok) await setStateCnssSupportStart(ctx.tenantId, start.value)
    await prisma.hrPayrollSettings.upsert({
      where: { tenantId: ctx.tenantId },
      create: { tenantId: ctx.tenantId, ...data },
      update: data,
    })
    const [s, stateCnssSupportStart] = await Promise.all([getHrSettings(ctx.tenantId), getStateCnssSupportStart(ctx.tenantId)])
    return NextResponse.json({ ...s, stateCnssSupportStart })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Enregistrement des paramètres RH impossible')
  }
}
