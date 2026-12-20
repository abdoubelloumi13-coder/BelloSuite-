import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { hrPlusErrorResponse, parseInput } from '@/services/hr-plus'

/**
 * Départements et postes gérés (référentiel) — la fiche salarié garde le libellé (Employee.departement / poste).
 * GET → { departments, positions } avec le nombre de salariés actifs par libellé
 * POST { kind: department|position, name, code?, departmentId? } ; PUT { kind, id, name, … } (renomme aussi les fiches)
 * DELETE ?kind=&id=
 */
const createSchema = z.object({
  kind: z.enum(['department', 'position'], { message: 'Type invalide' }),
  name: z.string().trim().min(1, 'Libellé requis').max(100, 'Libellé : 100 caractères au plus'),
  code: z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(20).nullable().optional()),
  departmentId: z.preprocess(v => (v === '' ? null : v), z.string().nullable().optional()),
})
const updateSchema = createSchema.extend({ id: z.string().min(1, 'Identifiant requis') })

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req, new URL(req.url).searchParams.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    const [departments, positions, employees] = await Promise.all([
      prisma.hrDepartment.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { name: 'asc' } }),
      prisma.hrPosition.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { name: 'asc' } }),
      prisma.employee.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, select: { departement: true, poste: true } }),
    ])
    const count = (k: 'departement' | 'poste', name: string) => employees.filter(e => (e[k] ?? '').trim() === name).length
    return NextResponse.json({
      departments: departments.map(d => ({ ...d, employees: count('departement', d.name) })),
      positions: positions.map(p => ({ ...p, employees: count('poste', p.name) })),
    })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Chargement des départements et postes impossible')
  }
}

async function readBody(req: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  try { return await req.json() } catch { return NextResponse.json({ error: 'Requête invalide (JSON attendu)' }, { status: 400 }) }
}

async function checkDepartment(tenantId: string, departmentId?: string | null) {
  if (!departmentId) return true
  return Boolean(await prisma.hrDepartment.findFirst({ where: { id: departmentId, tenantId }, select: { id: true } }))
}

export async function POST(req: NextRequest) {
  const body = await readBody(req)
  if (body instanceof NextResponse) return body
  const ctx = await requireTenant(req, body.tenantId as string | undefined)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(createSchema, body)
  if (data instanceof NextResponse) return data
  try {
    if (data.kind === 'department') {
      return NextResponse.json(await prisma.hrDepartment.create({ data: { tenantId: ctx.tenantId, name: data.name, code: data.code ?? null } }), { status: 201 })
    }
    if (!(await checkDepartment(ctx.tenantId, data.departmentId))) return NextResponse.json({ error: 'Département introuvable' }, { status: 404 })
    return NextResponse.json(await prisma.hrPosition.create({ data: { tenantId: ctx.tenantId, name: data.name, departmentId: data.departmentId ?? null } }), { status: 201 })
  } catch (e) {
    return hrPlusErrorResponse(e, data.kind === 'department' ? 'Création du département impossible' : 'Création du poste impossible')
  }
}

export async function PUT(req: NextRequest) {
  const body = await readBody(req)
  if (body instanceof NextResponse) return body
  const ctx = await requireTenant(req, body.tenantId as string | undefined)
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const data = parseInput(updateSchema, body)
  if (data instanceof NextResponse) return data
  try {
    if (data.kind === 'department') {
      const cur = await prisma.hrDepartment.findFirst({ where: { id: data.id, tenantId: ctx.tenantId } })
      if (!cur) return NextResponse.json({ error: 'Département introuvable' }, { status: 404 })
      await prisma.$transaction([
        prisma.hrDepartment.update({ where: { id: cur.id }, data: { name: data.name, code: data.code ?? null } }),
        prisma.employee.updateMany({ where: { tenantId: ctx.tenantId, departement: cur.name }, data: { departement: data.name } }),
      ])
    } else {
      const cur = await prisma.hrPosition.findFirst({ where: { id: data.id, tenantId: ctx.tenantId } })
      if (!cur) return NextResponse.json({ error: 'Poste introuvable' }, { status: 404 })
      if (!(await checkDepartment(ctx.tenantId, data.departmentId))) return NextResponse.json({ error: 'Département introuvable' }, { status: 404 })
      await prisma.$transaction([
        prisma.hrPosition.update({ where: { id: cur.id }, data: { name: data.name, departmentId: data.departmentId ?? null } }),
        prisma.employee.updateMany({ where: { tenantId: ctx.tenantId, poste: cur.name }, data: { poste: data.name } }),
      ])
    }
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Modification impossible')
  }
}

export async function DELETE(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:write')
  if (denied) return denied
  const id = sp.get('id')
  const kind = sp.get('kind')
  if (!id || (kind !== 'department' && kind !== 'position')) return NextResponse.json({ error: 'Type et identifiant requis' }, { status: 400 })
  try {
    // Les fiches salariés gardent leur libellé (texte) : seule l'entrée du référentiel est retirée
    const r = kind === 'department'
      ? await prisma.hrDepartment.deleteMany({ where: { id, tenantId: ctx.tenantId } })
      : await prisma.hrPosition.deleteMany({ where: { id, tenantId: ctx.tenantId } })
    if (r.count === 0) return NextResponse.json({ error: 'Élément introuvable' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (e) {
    return hrPlusErrorResponse(e, 'Suppression impossible')
  }
}
