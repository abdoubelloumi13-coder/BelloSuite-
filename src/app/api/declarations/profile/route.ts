/** Profil déclaratif de l'entreprise. GET : lecture. PUT : administrateur seulement. */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { getDeclarationProfile, saveDeclarationProfile } from '@/services/declarations'
import { declarationsContext } from '../_guard'

export const runtime = 'nodejs'
const NEED = ['accounting', 'commercial', 'hr'] as const

const schema = z.object({
  legalForm: z.enum(['PM', 'PP']).optional(),
  teledeclaration: z.boolean().optional(),
  cnssEmployer: z.string().trim().regex(/^\d{10}$|^$/, 'N° employeur CNSS : 10 chiffres (matricule 8 + clé 2)').optional(),
  cnssCode: z.string().trim().regex(/^\d{1,4}$/, 'Code d\u2019exploitation : 4 chiffres').optional(),
  activity: z.string().trim().max(40).optional(),
  tfpRate: z.coerce.number().min(0).max(10).optional(),
  foprolosRate: z.coerce.number().min(0).max(10).optional(),
  tclRate: z.coerce.number().min(0).max(10).optional(),
  payrollTaxes: z.boolean().optional(),
  reminders: z.boolean().optional(),
})

export async function GET(req: NextRequest) {
  try {
    const g = await declarationsContext(req, [...NEED], 'Comptabilité, Commercial ou RH')
    if (g instanceof NextResponse) return g
    return NextResponse.json(await getDeclarationProfile(g.ctx.tenantId))
  } catch (err) { return handleApiError(err, 'GET declarations profile') }
}

export async function PUT(req: NextRequest) {
  try {
    const g = await declarationsContext(req, [...NEED], 'Comptabilité, Commercial ou RH')
    if (g instanceof NextResponse) return g
    const denied = requireTenantRole(g.ctx, ['ADMIN']); if (denied) return denied
    const data = parseBody(schema, await req.json().catch(() => ({})))
    if (data instanceof NextResponse) return data
    return NextResponse.json({ profile: await saveDeclarationProfile(g.ctx.tenantId, data) })
  } catch (err) { return handleApiError(err, 'PUT declarations profile') }
}
