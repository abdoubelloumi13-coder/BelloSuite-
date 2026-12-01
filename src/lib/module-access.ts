/**
 * Droits par module (pur, testable sans base).
 *
 * Deux niveaux :
 *  1. Entreprise : un module n'est utilisable que s'il est activé (TenantModule.isEnabled). La caisse (pos)
 *     est incluse avec le commercial ou le stock, le CRM avec le commercial (même règle que l'ancienne sidebar).
 *  2. Utilisateur : l'ADMIN a tous les modules de l'entreprise. Un USER sans restriction aussi (compatibilité).
 *     Un USER restreint n'a que les modules listés dans Tenant.settings.moduleAccess[email].
 *
 * Sièges :
 *  - Tenant.settings.billing.seatLimit : plafond d'utilisateurs actifs de l'entreprise (0 / absent = illimité).
 *  - TenantModule.settings.billing.seats : plafond d'utilisateurs ayant accès au module (0 = illimité).
 *
 * Aucun stockage nouveau en base : tout vit dans des colonnes JSON existantes (déploiement sans migration).
 */

export const MODULE_KEYS = ['stock', 'commercial', 'pos', 'crm', 'accounting', 'hr', 'gmao', 'gpao'] as const
export type ModuleKey = typeof MODULE_KEYS[number]

export const MODULE_LABELS: Record<ModuleKey, string> = {
  stock: 'Stock', commercial: 'Commercial', pos: 'Caisse (POS)', crm: 'CRM',
  accounting: 'Comptabilité', hr: 'RH & Paie', gmao: 'GMAO', gpao: 'GPAO',
}

/** Modules dont l'activation suffit à ouvrir un autre module (offre groupée). */
export const INCLUDED_WITH: Partial<Record<ModuleKey, ModuleKey[]>> = {
  pos: ['commercial', 'stock'],
  crm: ['commercial'],
}

export const isModuleKey = (v: unknown): v is ModuleKey => typeof v === 'string' && (MODULE_KEYS as readonly string[]).includes(v)

/** Modules utilisables par l'entreprise, à partir des noms activés en base. */
export function tenantModules(enabledNames: string[]): ModuleKey[] {
  const on = new Set(enabledNames.map(n => n.toLowerCase()))
  return MODULE_KEYS.filter(k => on.has(k) || (INCLUDED_WITH[k] ?? []).some(m => on.has(m)))
}

export type ModuleAccessMap = Record<string, ModuleKey[]>

/** Lit Tenant.settings.moduleAccess en ignorant les valeurs invalides. Clé = e-mail en minuscules. */
export function readModuleAccess(settings: unknown): ModuleAccessMap {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).moduleAccess : null
  if (!raw || typeof raw !== 'object') return {}
  const out: ModuleAccessMap = {}
  for (const [email, list] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(list)) out[email.trim().toLowerCase()] = [...new Set(list.filter(isModuleKey))]
  }
  return out
}

/** Plafond d'utilisateurs actifs de l'entreprise (null = illimité). */
export function readSeatLimit(settings: unknown): number | null {
  const billing = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).billing : null
  const n = Number(billing && typeof billing === 'object' ? (billing as Record<string, unknown>).seatLimit : 0)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/**
 * Modules accessibles à un utilisateur.
 * restricted = false : l'utilisateur voit tous les modules de l'entreprise.
 */
export function userModules(opts: { role: string; email: string; enabled: ModuleKey[]; access: ModuleAccessMap }): { modules: ModuleKey[]; restricted: boolean } {
  const { role, email, enabled, access } = opts
  if (role === 'SUPER_ADMIN' || role === 'ADMIN') return { modules: enabled, restricted: false }
  const list = access[(email || '').trim().toLowerCase()]
  if (!list) return { modules: enabled, restricted: false }
  return { modules: enabled.filter(m => list.includes(m)), restricted: true }
}

// ---------------------------------------------------------------------------
// Correspondance route API → module
// ---------------------------------------------------------------------------

/** Préfixe d'API → module propriétaire. */
const API_PREFIX: Array<[string, ModuleKey[]]> = [
  ['/api/stock', ['stock']],
  ['/api/pos', ['pos']],
  ['/api/crm', ['crm']],
  ['/api/commercial', ['commercial']],
  ['/api/scan', ['commercial', 'accounting']],
  ['/api/accounting', ['accounting']],
  ['/api/hr', ['hr']],
  ['/api/gmao', ['gmao']],
  ['/api/gpao', ['gpao']],
]

/** Données de référence lues (GET) par d'autres modules : qui d'autre peut les lire. */
const SHARED_READS: Array<[string, ModuleKey[]]> = [
  ['/api/stock/products', ['commercial', 'pos', 'gpao']],
  ['/api/stock/warehouses', ['commercial', 'pos', 'gpao']],
  ['/api/stock/categories', ['commercial', 'pos', 'gpao']],
  ['/api/stock/units', ['commercial', 'pos', 'gpao']],
  ['/api/stock/settings', ['commercial', 'pos', 'gpao']],
  ['/api/commercial/clients', ['pos', 'crm', 'accounting']],
  ['/api/commercial/suppliers', ['stock', 'accounting', 'gpao']],
]

const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + '/')

/**
 * Modules dont l'un suffit pour appeler cette route, ou null si la route n'appartient à aucun module
 * (tableau de bord, authentification, paramètres, projets…).
 */
export function modulesForApiPath(pathname: string, method = 'GET'): ModuleKey[] | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  const owner = API_PREFIX.find(([p]) => under(path, p))
  if (!owner) return null
  const mods = new Set(owner[1])
  if (method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD') {
    for (const [p, extra] of SHARED_READS) if (under(path, p)) extra.forEach(m => mods.add(m))
  }
  return [...mods]
}

/** Page de l'application → module (pour rediriger une URL tapée à la main). */
export function moduleForPagePath(pathname: string): ModuleKey | null {
  const path = pathname.replace(/^\/(fr|en|ar)(?=\/|$)/, '') || '/'
  for (const k of MODULE_KEYS) if (under(path, '/' + k)) return k
  return null
}

/**
 * Vérifie l'accès à une route. Renvoie null si autorisé, sinon { error, status }.
 * enabled = modules de l'entreprise ; allowed = modules de l'utilisateur.
 */
export function checkApiModuleAccess(opts: { pathname: string; method: string; enabled: ModuleKey[]; allowed: ModuleKey[] }): { error: string; status: number } | null {
  const need = modulesForApiPath(opts.pathname, opts.method)
  if (!need) return null
  if (!need.some(m => opts.enabled.includes(m))) {
    return { error: `Module non souscrit : ${MODULE_LABELS[need[0]]}. Contactez-nous pour l'activer.`, status: 403 }
  }
  if (!need.some(m => opts.allowed.includes(m))) {
    return { error: `Accès refusé : vous n'avez pas accès au module ${MODULE_LABELS[need[0]]}. Demandez-le à votre administrateur.`, status: 403 }
  }
  return null
}

// ---------------------------------------------------------------------------
// Sièges
// ---------------------------------------------------------------------------

export interface SeatUser { email: string; role: string; isActive: boolean }

/** Nombre d'utilisateurs actifs ayant accès à chaque module. */
export function moduleUsage(users: SeatUser[], enabled: ModuleKey[], access: ModuleAccessMap): Record<ModuleKey, number> {
  const out = Object.fromEntries(MODULE_KEYS.map(k => [k, 0])) as Record<ModuleKey, number>
  for (const u of users) {
    if (!u.isActive || u.role === 'SUPER_ADMIN') continue
    for (const m of userModules({ role: u.role, email: u.email, enabled, access }).modules) out[m]++
  }
  return out
}

/**
 * Vérifie que l'état proposé (utilisateurs + droits) respecte les plafonds.
 * Renvoie un message de refus ou null.
 */
export function checkSeats(opts: {
  users: SeatUser[]
  enabled: ModuleKey[]
  access: ModuleAccessMap
  seatLimit: number | null
  moduleSeats: Partial<Record<ModuleKey, number>>
  /** Modules dont l'usage a augmenté avec ce changement : seuls eux sont contrôlés (un dépassement existant ne bloque pas le reste). */
  touched?: ModuleKey[]
  /** true si le nombre d'utilisateurs actifs augmente avec ce changement. */
  addsActiveUser?: boolean
}): string | null {
  const active = opts.users.filter(u => u.isActive && u.role !== 'SUPER_ADMIN').length
  if (opts.addsActiveUser && opts.seatLimit !== null && active > opts.seatLimit) {
    return `Plafond atteint : votre offre comprend ${opts.seatLimit} utilisateur${opts.seatLimit > 1 ? 's' : ''} actif${opts.seatLimit > 1 ? 's' : ''}. Désactivez un compte ou demandez un siège supplémentaire.`
  }
  const usage = moduleUsage(opts.users, opts.enabled, opts.access)
  for (const m of opts.touched ?? MODULE_KEYS) {
    const cap = opts.moduleSeats[m] ?? 0
    if (cap > 0 && usage[m] > cap) {
      return `Plafond du module ${MODULE_LABELS[m]} atteint : ${cap} siège${cap > 1 ? 's' : ''} souscrit${cap > 1 ? 's' : ''}. Retirez l'accès à un autre utilisateur ou demandez un siège supplémentaire.`
    }
  }
  return null
}

/** Modules dont l'usage augmente entre deux états. */
export function increasedModules(before: Record<ModuleKey, number>, after: Record<ModuleKey, number>): ModuleKey[] {
  return MODULE_KEYS.filter(k => after[k] > before[k])
}
