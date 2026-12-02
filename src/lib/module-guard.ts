/**
 * Contrôle des modules côté serveur (lecture en base, cache court par instance).
 * Appelé par requireTenant : toute route API d'un module refuse l'accès si l'entreprise n'a pas souscrit
 * le module ou si l'utilisateur n'y a pas droit. La logique est dans module-access.ts (pure, testée).
 */
import { prisma } from './db'
import {
  tenantModules, readModuleAccess, readSeatLimit, userModules, checkApiModuleAccess,
  isModuleKey, type ModuleKey, type ModuleAccessMap,
} from './module-access'
import { billingSettings } from './super-admin/billing'
import { readSubscription, accessState, blockedBySubscription, type AccessState } from './subscription'

export interface TenantModuleState {
  enabled: ModuleKey[]
  access: ModuleAccessMap
  seatLimit: number | null
  moduleSeats: Partial<Record<ModuleKey, number>>
  /** État de l'abonnement (essai, payé, échu) : « locked » = lecture seule. */
  subscription: AccessState
}

const TTL_MS = 30_000
const cache = new Map<string, { at: number; value: TenantModuleState }>()

export function invalidateModuleState(tenantId?: string) {
  if (tenantId) cache.delete(tenantId); else cache.clear()
}

export async function loadTenantModuleState(tenantId: string, fresh = false): Promise<TenantModuleState> {
  const hit = cache.get(tenantId)
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.value
  const [tenant, tms] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } }),
    prisma.tenantModule.findMany({ where: { tenantId }, select: { isEnabled: true, settings: true, module: { select: { name: true } } } }),
  ])
  const enabledNames = tms.filter(t => t.isEnabled).map(t => t.module.name)
  const moduleSeats: Partial<Record<ModuleKey, number>> = {}
  for (const t of tms) {
    const key = t.module.name.toLowerCase()
    if (t.isEnabled && isModuleKey(key)) moduleSeats[key] = billingSettings(t.settings).seats
  }
  const value: TenantModuleState = {
    enabled: tenantModules(enabledNames),
    access: readModuleAccess(tenant?.settings),
    seatLimit: readSeatLimit(tenant?.settings),
    moduleSeats,
    subscription: accessState(readSubscription(tenant?.settings)).state,
  }
  if (cache.size > 5000) cache.clear()
  cache.set(tenantId, { at: Date.now(), value })
  return value
}

/** Modules accessibles à l'utilisateur de la session dans ce tenant. */
export async function sessionModules(tenantId: string, user: { email: string; role: string; firmId?: string | null }): Promise<ModuleKey[]> {
  const state = await loadTenantModuleState(tenantId)
  // Collaborateur de cabinet : pas de restriction individuelle (ce n'est pas un utilisateur de l'entreprise)
  if (user.firmId) return state.enabled
  return userModules({ role: user.role, email: user.email, enabled: state.enabled, access: state.access }).modules
}

/**
 * null si la requête est autorisée, sinon { error, status }.
 * SUPER_ADMIN et session démo ne sont pas restreints. Base indisponible → on laisse passer (fail-open) :
 * le contrôle d'identité, lui, a déjà échoué fermé plus haut.
 */
export async function checkRequestModule(
  req: Request | undefined,
  ctx: { tenantId: string; userRole: string; user: { email: string; firmId?: string | null; demo?: boolean } }
): Promise<{ error: string; status: number } | null> {
  if (!req?.url || ctx.userRole === 'SUPER_ADMIN' || ctx.user?.demo) return null
  let pathname: string
  try { pathname = new URL(req.url).pathname } catch { return null }
  if (!pathname.startsWith('/api/') || pathname.startsWith('/api/super-admin/')) return null
  try {
    const state = await loadTenantModuleState(ctx.tenantId)
    if (blockedBySubscription(state.subscription, pathname, req.method || 'GET')) {
      return { error: 'Abonnement échu : votre espace est en lecture seule. Réglez votre abonnement (menu Abonnement) pour continuer à saisir.', status: 402 }
    }
    const allowed = ctx.user.firmId
      ? state.enabled
      : userModules({ role: ctx.userRole, email: ctx.user.email, enabled: state.enabled, access: state.access }).modules
    return checkApiModuleAccess({ pathname, method: req.method || 'GET', enabled: state.enabled, allowed })
  } catch (e) {
    console.warn('[module-guard] contrôle des modules ignoré (base indisponible ?)', (e as Error)?.message)
    return null
  }
}

/** Enregistre la carte des droits par module dans Tenant.settings.moduleAccess (autres réglages conservés). */
export async function saveModuleAccess(tenantId: string, access: ModuleAccessMap): Promise<void> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
  const cur = (t?.settings && typeof t.settings === 'object' ? t.settings : {}) as Record<string, unknown>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await prisma.tenant.update({ where: { id: tenantId }, data: { settings: { ...cur, moduleAccess: access } as any } })
  invalidateModuleState(tenantId)
}

/** Utilisateurs de l'entreprise pour le calcul des sièges (hors SUPER_ADMIN). */
export async function loadSeatUsers(tenantId: string) {
  const users = await prisma.user.findMany({ where: { tenantId, role: { not: 'SUPER_ADMIN' } }, select: { email: true, role: true, isActive: true } })
  return users.map(u => ({ email: u.email, role: String(u.role), isActive: u.isActive }))
}
