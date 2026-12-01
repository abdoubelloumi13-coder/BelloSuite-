import { getUserAdminContext, actorPrismaId } from '@/lib/tenant-user-admin'
import { NextRequest, NextResponse } from 'next/server'
import { parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { prisma } from '@/lib/db'
import { tenantUpdateUserSchema, checkTenantUserChange, nextModuleAccess } from '@/services/tenant-users'
import { loadTenantModuleState, saveModuleAccess, loadSeatUsers } from '@/lib/module-guard'
import { userModules, moduleUsage, checkSeats, increasedModules } from '@/lib/module-access'
import { logAudit, clientIp } from '@/lib/super-admin-audit'
import { invalidateIdentityCache } from '@/lib/session-guard'

export const runtime = 'nodejs'

// PATCH /api/tenant/users/:id — nom, rôle (ADMIN/USER), activation
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getUserAdminContext(req)
    if (ctx instanceof NextResponse) return ctx
    const { id } = await params

    let body: unknown
    try { body = await req.json() } catch { return NextResponse.json({ error: 'Body JSON invalide' }, { status: 400 }) }
    const change = parseBody(tenantUpdateUserSchema, body)
    if (change instanceof NextResponse) return change

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true, role: true, isActive: true, tenantId: true } })
    if (!target || target.tenantId !== ctx.tenantId) return NextResponse.json({ error: 'Utilisateur introuvable' }, { status: 404 })
    const activeAdmins = await prisma.user.count({ where: { tenantId: ctx.tenantId, role: 'ADMIN', isActive: true } })
    const refused = checkTenantUserChange({ actorEmail: ctx.user.email, tenantId: ctx.tenantId, target, change, activeAdmins })
    if (refused) return NextResponse.json({ error: refused }, { status: 400 })

    // Droits par module et sièges : on simule l'état après modification et on contrôle les plafonds
    const { modules, ...userChange } = change
    const state = await loadTenantModuleState(ctx.tenantId, true)
    const newRole = userChange.role ?? target.role
    const access = nextModuleAccess(state.access, target.email, newRole, modules)
    const before = await loadSeatUsers(ctx.tenantId)
    const after = before.map(u => u.email.toLowerCase() === target.email.toLowerCase() ? { ...u, role: newRole, isActive: userChange.isActive ?? u.isActive } : u)
    const touched = increasedModules(moduleUsage(before, state.enabled, state.access), moduleUsage(after, state.enabled, access))
    const reactivates = userChange.isActive === true && !target.isActive
    const seatError = checkSeats({ users: after, enabled: state.enabled, access, seatLimit: state.seatLimit, moduleSeats: state.moduleSeats, touched, addsActiveUser: reactivates })
    if (seatError) return NextResponse.json({ error: seatError, code: 'SEAT_LIMIT' }, { status: 409 })

    const user = Object.keys(userChange).length ? await prisma.user.update({
      where: { id },
      data: userChange,
      select: { id: true, email: true, firstName: true, lastName: true, role: true, isActive: true, createdAt: true, updatedAt: true },
    }) : await prisma.user.findUniqueOrThrow({
      where: { id },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, isActive: true, createdAt: true, updatedAt: true },
    })
    const accessChanged = JSON.stringify(access) !== JSON.stringify(state.access)
    if (accessChanged) await saveModuleAccess(ctx.tenantId, access)
    invalidateIdentityCache({ email: user.email })
    const actorId = await actorPrismaId(ctx.user.email)
    if (actorId) {
      const ip = clientIp(req)
      if (change.isActive !== undefined && change.isActive !== target.isActive)
        await logAudit(actorId, change.isActive ? 'TENANT_USER_ACTIVATE' : 'TENANT_USER_DEACTIVATE', { target: 'user', targetId: id, tenantId: ctx.tenantId, ip })
      if (accessChanged && modules !== undefined)
        await logAudit(actorId, 'TENANT_USER_MODULES', { target: 'user', targetId: id, tenantId: ctx.tenantId, details: { modules: modules ?? 'all' }, ip })
      if (change.role !== undefined && change.role !== target.role)
        await logAudit(actorId, 'TENANT_USER_ROLE_CHANGE', { target: 'user', targetId: id, tenantId: ctx.tenantId, details: { from: target.role, to: change.role }, ip })
    }
    const effective = userModules({ role: String(user.role), email: user.email, enabled: state.enabled, access })
    return NextResponse.json({ ...user, modules: effective.modules, restricted: effective.restricted })
  } catch (err) {
    return handleApiError(err, 'PATCH tenant user')
  }
}
