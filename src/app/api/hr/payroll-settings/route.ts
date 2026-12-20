import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { settingsSchema } from '@/lib/payroll-movements'
import { getHrSettings, hrPlusErrorResponse, parseInput } from '@/services/hr-plus'

/** GET /api/hr/payroll-settings — 13e mois, jours de congé acquis par mois, langue du bulletin. */
export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    return NextResponse.json(await getHrSettings(ctx.tenantId))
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
  try {
    await prisma.hrPayrollSettings.upsert({
      where: { tenantId: ctx.tenantId },
      create: { tenantId: ctx.tenantId, ...data },
      update: data,
    })
    return NextResponse.json(await getHrSettings(ctx.tenantId))
  } catch (e) {
    return hrPlusErrorResponse(e, 'Enregistrement des paramètres RH impossible')
  }
}
