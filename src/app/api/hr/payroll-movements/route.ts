import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { loanInstallment, movementCreateSchema } from '@/lib/payroll-movements'
import { hrPlusErrorResponse, movementsWithRemaining, parseInput } from '@/services/hr-plus'

/**
 * Avances sur salaire et prêts au personnel.
 * GET    ?employeeId=  → liste avec reste dû (montant − retenues sur bulletins non annulés)
 * POST   { employeeId, type: ADVANCE|LOAN, amount, installments?, installmentAmount?, startMonth, startYear, label?, notes? }
 * PATCH  { id, status: ACTIVE|CANCELLED }   (annuler = ne plus retenir ; les retenues déjà faites restent)
 * DELETE ?id=  → seulement si aucune retenue n'a été appliquée
 */
export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    const employeeId = sp.get('employeeId') || undefined
    return NextResponse.json(await movementsWithRemaining(ctx.tenantId, employeeId ? { employeeId } : {}))
  } catch (e) {
    return hrPlusErrorResponse(e, 'Chargement des avances et prêts impossible')
  }
}

export async function POST(req: NextRequest) {
  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Requête invalide (JSON attendu)' }, { status: 400 }) }
  const ctx = await requireTenant(req, (body as { tenantId?: string } | null)?.tenantId)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(movementCreateSchema, body)
  if (data instanceof NextResponse) return data
  try {
    const employee = await prisma.employee.findFirst({ where: { id: data.employeeId, tenantId: ctx.tenantId }, select: { id: true } })
    if (!employee) return NextResponse.json({ error: 'Salarié introuvable' }, { status: 404 })
    const installments = data.type === 'ADVANCE' ? 1 : data.installments
    const grantedAt = data.grantedAt ? new Date(data.grantedAt) : new Date()
    if (Number.isNaN(grantedAt.getTime())) return NextResponse.json({ error: "Date d'octroi invalide" }, { status: 400 })
    const movement = await prisma.payrollMovement.create({
      data: {
        tenantId: ctx.tenantId,
        employeeId: data.employeeId,
        type: data.type,
        label: data.label ?? null,
        amount: data.amount,
        installments,
        installmentAmount: data.type === 'LOAN' ? loanInstallment(data.amount, installments, data.installmentAmount) : data.amount,
        startMonth: data.startMonth,
        startYear: data.startYear,
        grantedAt,
        notes: data.notes ?? null,
      },
    })
    return NextResponse.json(movement, { status: 201 })
  } catch (e) {
    return hrPlusErrorResponse(e, "Enregistrement de l'avance / du prêt impossible")
  }
}

const patchSchema = z.object({ id: z.string().min(1), status: z.enum(['ACTIVE', 'CANCELLED'], { message: 'Statut invalide' }) })

export async function PATCH(req: NextRequest) {
  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Requête invalide (JSON attendu)' }, { status: 400 }) }
  const ctx = await requireTenant(req, (body as { tenantId?: string } | null)?.tenantId)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(patchSchema, body)
  if (data instanceof NextResponse) return data
  try {
    const r = await prisma.payrollMovement.updateMany({ where: { id: data.id, tenantId: ctx.tenantId }, data: { status: data.status } })
    if (r.count === 0) return NextResponse.json({ error: 'Avance / prêt introuvable' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, "Mise à jour de l'avance / du prêt impossible")
  }
}

export async function DELETE(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const id = sp.get('id')
  if (!id) return NextResponse.json({ error: 'Identifiant requis' }, { status: 400 })
  try {
    const used = await prisma.paySlipLine.count({ where: { tenantId: ctx.tenantId, movementId: id } })
    if (used > 0) return NextResponse.json({ error: 'Des retenues ont déjà été faites sur des bulletins : annulez le prêt / l\'avance au lieu de le supprimer' }, { status: 409 })
    const r = await prisma.payrollMovement.deleteMany({ where: { id, tenantId: ctx.tenantId } })
    if (r.count === 0) return NextResponse.json({ error: 'Avance / prêt introuvable' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, "Suppression de l'avance / du prêt impossible")
  }
}
