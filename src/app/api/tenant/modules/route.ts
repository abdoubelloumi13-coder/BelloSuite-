import { requireTenant } from '@/lib/api-auth'
import { NextResponse } from 'next/server'
import { sessionModules } from '@/lib/module-guard'

/**
 * GET /api/tenant/modules — modules accessibles à l'utilisateur connecté :
 * souscrits par l'entreprise (caisse incluse avec commercial/stock, CRM avec commercial)
 * ET autorisés pour lui (droits par module gérés par l'admin de l'entreprise).
 */
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const ctx = await requireTenant(req, searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    if (!ctx.tenantId) return NextResponse.json([], { status: 200 })
    const modules = await sessionModules(ctx.tenantId, { email: ctx.user.email, role: ctx.userRole, firmId: ctx.user.firmId })
    return NextResponse.json(modules)
  } catch (error) {
    console.error('Error fetching tenant modules:', error)
    return NextResponse.json([], { status: 200 })
  }
}
