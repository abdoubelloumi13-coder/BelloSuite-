import {
  tenantModules, readModuleAccess, readSeatLimit, userModules, modulesForApiPath, moduleForPagePath,
  checkApiModuleAccess, moduleUsage, checkSeats, increasedModules,
} from '@/lib/module-access'
import { nextModuleAccess, tenantCreateUserSchema, tenantUpdateUserSchema } from '@/services/tenant-users'
import { tenantInvoice } from '@/lib/super-admin/billing'

describe('modules de l\'entreprise', () => {
  it('inclut la caisse avec le commercial ou le stock, le CRM avec le commercial', () => {
    expect(tenantModules(['commercial'])).toEqual(['commercial', 'pos', 'crm'])
    expect(tenantModules(['stock'])).toEqual(['stock', 'pos'])
    expect(tenantModules(['HR'])).toEqual(['hr'])
    expect(tenantModules([])).toEqual([])
  })
  it('lit les réglages JSON en ignorant le reste', () => {
    expect(readModuleAccess({ moduleAccess: { 'A@B.tn': ['pos', 'bidon', 'pos'], x: 'non' } })).toEqual({ 'a@b.tn': ['pos'] })
    expect(readModuleAccess(null)).toEqual({})
    expect(readSeatLimit({ billing: { seatLimit: 5 } })).toBe(5)
    expect(readSeatLimit({ billing: { seatLimit: 0 } })).toBeNull()
    expect(readSeatLimit({})).toBeNull()
  })
})

describe('droits par utilisateur', () => {
  const enabled = tenantModules(['commercial', 'stock', 'accounting'])
  const access = { 'caisse@x.tn': ['pos' as const], 'compta@x.tn': ['accounting' as const, 'hr' as const] }
  it('ADMIN et USER sans restriction voient tout', () => {
    expect(userModules({ role: 'ADMIN', email: 'caisse@x.tn', enabled, access })).toEqual({ modules: enabled, restricted: false })
    expect(userModules({ role: 'USER', email: 'autre@x.tn', enabled, access }).restricted).toBe(false)
  })
  it('USER restreint : seulement ses modules, et seulement s\'ils sont souscrits', () => {
    expect(userModules({ role: 'USER', email: 'CAISSE@x.tn', enabled, access })).toEqual({ modules: ['pos'], restricted: true })
    expect(userModules({ role: 'USER', email: 'compta@x.tn', enabled, access }).modules).toEqual(['accounting'])
  })
})

describe('routes API', () => {
  it('associe chaque préfixe à son module', () => {
    expect(modulesForApiPath('/api/hr/payslips')).toEqual(['hr'])
    expect(modulesForApiPath('/api/pos/orders', 'POST')).toEqual(['pos'])
    expect(modulesForApiPath('/api/dashboard/kpis')).toBeNull()
    expect(modulesForApiPath('/api/hrx')).toBeNull()
    expect(modulesForApiPath('/api/tenant/users')).toBeNull()
  })
  it('les données de référence sont lisibles par les modules qui en dépendent, pas modifiables', () => {
    expect(modulesForApiPath('/api/stock/products', 'GET')).toEqual(expect.arrayContaining(['stock', 'commercial', 'pos', 'gpao']))
    expect(modulesForApiPath('/api/stock/products', 'POST')).toEqual(['stock'])
    expect(modulesForApiPath('/api/commercial/clients/123', 'GET')).toContain('crm')
  })
  it('refuse un module non souscrit puis un module non autorisé', () => {
    const enabled = tenantModules(['commercial'])
    expect(checkApiModuleAccess({ pathname: '/api/hr/payroll', method: 'GET', enabled, allowed: enabled })?.error).toMatch(/non souscrit/)
    expect(checkApiModuleAccess({ pathname: '/api/commercial/invoices', method: 'POST', enabled, allowed: ['pos'] })?.error).toMatch(/administrateur/)
    expect(checkApiModuleAccess({ pathname: '/api/stock/products', method: 'GET', enabled: tenantModules(['commercial', 'stock']), allowed: ['pos'] })).toBeNull()
    expect(checkApiModuleAccess({ pathname: '/api/dashboard/kpis', method: 'GET', enabled: [], allowed: [] })).toBeNull()
  })
  it('associe les pages, avec ou sans locale', () => {
    expect(moduleForPagePath('/fr/hr/paie')).toBe('hr')
    expect(moduleForPagePath('/pos')).toBe('pos')
    expect(moduleForPagePath('/dashboard')).toBeNull()
    expect(moduleForPagePath('/stockage')).toBeNull()
  })
})

describe('sièges', () => {
  const enabled = tenantModules(['commercial', 'stock'])
  const users = [
    { email: 'admin@x.tn', role: 'ADMIN', isActive: true },
    { email: 'caisse@x.tn', role: 'USER', isActive: true },
    { email: 'ancien@x.tn', role: 'USER', isActive: false },
  ]
  const access = { 'caisse@x.tn': ['pos' as const] }
  it('compte les utilisateurs actifs par module', () => {
    const u = moduleUsage(users, enabled, access)
    expect(u.pos).toBe(2)
    expect(u.commercial).toBe(1)
    expect(u.hr).toBe(0)
  })
  it('bloque l\'ajout au-delà du plafond d\'utilisateurs actifs', () => {
    const after = [...users, { email: 'new@x.tn', role: 'USER', isActive: true }]
    expect(checkSeats({ users: after, enabled, access, seatLimit: 2, moduleSeats: {}, addsActiveUser: true })).toMatch(/Plafond atteint/)
    expect(checkSeats({ users: after, enabled, access, seatLimit: 3, moduleSeats: {}, addsActiveUser: true })).toBeNull()
    expect(checkSeats({ users: after, enabled, access, seatLimit: null, moduleSeats: {}, addsActiveUser: true })).toBeNull()
  })
  it('bloque un accès au-delà des sièges du module, seulement sur les modules touchés', () => {
    const next = { ...access, 'new@x.tn': ['pos' as const] }
    const after = [...users, { email: 'new@x.tn', role: 'USER', isActive: true }]
    expect(checkSeats({ users: after, enabled, access: next, seatLimit: null, moduleSeats: { pos: 2 }, touched: ['pos'] })).toMatch(/Caisse/)
    expect(checkSeats({ users: after, enabled, access: next, seatLimit: null, moduleSeats: { pos: 2 }, touched: ['stock'] })).toBeNull()
    const before = moduleUsage(users, enabled, access)
    expect(increasedModules(before, moduleUsage(after, enabled, next))).toEqual(['pos'])
  })
})

describe('gestion des droits par l\'admin', () => {
  it('ajoute, retire et ignore pour un ADMIN', () => {
    expect(nextModuleAccess({}, 'A@x.tn', 'USER', ['pos', 'pos'])).toEqual({ 'a@x.tn': ['pos'] })
    expect(nextModuleAccess({ 'a@x.tn': ['pos'] }, 'a@x.tn', 'USER', null)).toEqual({})
    expect(nextModuleAccess({ 'a@x.tn': ['pos'] }, 'a@x.tn', 'USER', undefined)).toEqual({ 'a@x.tn': ['pos'] })
    expect(nextModuleAccess({ 'a@x.tn': ['pos'] }, 'a@x.tn', 'ADMIN', undefined)).toEqual({})
  })
  it('valide les modules envoyés', () => {
    expect(tenantCreateUserSchema.safeParse({ email: 'a@b.tn', password: '0123456789', modules: ['pos'] }).success).toBe(true)
    expect(tenantCreateUserSchema.safeParse({ email: 'a@b.tn', password: '0123456789', modules: ['inconnu'] }).success).toBe(false)
    expect(tenantUpdateUserSchema.safeParse({ modules: null }).success).toBe(true)
  })
})

describe('facturation selon les droits', () => {
  it('facture les utilisateurs qui ont accès au module', () => {
    const modules = [{ id: 'm1', name: 'pos', displayName: 'POS', monthlyPrice: 7.5, includedUsers: 1, pricePerUser: 5 }]
    const inv = tenantInvoice(modules, [{ moduleId: 'm1', isEnabled: true, seats: 0 }], 10, 0.19, { pos: 3 })
    expect(inv.lines[0].users).toBe(3)
    expect(inv.totalHT).toBe(17.5)
    expect(tenantInvoice(modules, [{ moduleId: 'm1', isEnabled: true, seats: 0 }], 10).lines[0].users).toBe(10)
  })
})
