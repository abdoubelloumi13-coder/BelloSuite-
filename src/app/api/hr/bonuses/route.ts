import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { bonusCreateSchema } from '@/lib/payroll-movements'
import { hrPlusErrorResponse, parseInput } from '@/services/hr-plus'

/**
 * Primes récurrentes par salarié (imposable ou non, soumise CNSS ou non ; mensuelle ou annuelle).
 * GET ?employeeId= ; POST { … } ; PUT { id, … } ; DELETE ?id=
 */
const toDate = (v: string | null | undefined) => {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? undefined : d
}

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    const employeeId = sp.get('employeeId') || undefined
    const bonuses = await prisma.employeeBonus.findMany({
      where: { tenantId: ctx.tenantId, ...(employeeId ? { employeeId } : {}) },
      include: { employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true } } },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    })
    return NextResponse.json(bonuses)
  } catch (e) {
    return hrPlusErrorResponse(e, 'Chargement des primes impossible')
  }
}

async function save(req: NextRequest, mode: 'create' | 'update') {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Requête invalide (JSON attendu)' }, { status: 400 }) }
  const ctx = await requireTenant(req, body?.tenantId as string | undefined)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(bonusCreateSchema, body)
  if (data instanceof NextResponse) return data
  const startDate = toDate(data.startDate), endDate = toDate(data.endDate)
  if (startDate === undefined || endDate === undefined) return NextResponse.json({ error: 'Date de début / fin invalide' }, { status: 400 })
  if (startDate && endDate && endDate < startDate) return NextResponse.json({ error: 'La date de fin précède la date de début' }, { status: 400 })
  try {
    const employee = await prisma.employee.findFirst({ where: { id: data.employeeId, tenantId: ctx.tenantId }, select: { id: true } })
    if (!employee) return NextResponse.json({ error: 'Salarié introuvable' }, { status: 404 })
    const values = {
      employeeId: data.employeeId, label: data.label, amount: data.amount, taxable: data.taxable, cnss: data.cnss,
      frequency: data.frequency, month: data.frequency === 'ANNUAL' ? data.month ?? null : null, startDate, endDate, isActive: data.isActive,
    }
    if (mode === 'create') {
      return NextResponse.json(await prisma.employeeBonus.create({ data: { tenantId: ctx.tenantId, ...values } }), { status: 201 })
    }
    const id = typeof body.id === 'string' ? body.id : ''
    const r = await prisma.employeeBonus.updateMany({ where: { id, tenantId: ctx.tenantId }, data: values })
    if (r.count === 0) return NextResponse.json({ error: 'Prime introuvable' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Enregistrement de la prime impossible')
  }
}

export const POST = (req: NextRequest) => save(req, 'create')
export const PUT = (req: NextRequest) => save(req, 'update')

export async function DELETE(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const id = sp.get('id')
  if (!id) return NextResponse.json({ error: 'Identifiant requis' }, { status: 400 })
  try {
    // Les bulletins déjà générés gardent leurs lignes (montant figé) : la suppression vaut pour les mois suivants
    const r = await prisma.employeeBonus.deleteMany({ where: { id, tenantId: ctx.tenantId } })
    if (r.count === 0) return NextResponse.json({ error: 'Prime introuvable' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Suppression de la prime impossible')
  }
}
