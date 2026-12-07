import { readApproval, isPendingApproval, pendingSettings, approvedSettings } from '@/lib/tenant-approval'
import { readSubscription } from '@/lib/subscription'

describe('validation des entreprises', () => {
  const now = new Date('2026-12-07T10:00:00Z')
  it('demande en attente : statut, modules, pas d\u2019essai', () => {
    const s = pendingSettings(['Stock', 'Commercial'], now)
    expect(isPendingApproval(s)).toBe(true)
    expect(readApproval(s)).toEqual({ status: 'pending', requestedAt: now.toISOString(), requestedModules: ['Stock', 'Commercial'] })
    expect((s as Record<string, unknown>).subscription).toBeUndefined()
  })
  it('validation : essai de 14 jours à partir de la validation, réglages conservés', () => {
    const later = new Date('2026-12-10T10:00:00Z')
    const s = approvedSettings({ ...pendingSettings(['Stock'], now), moduleAccess: { 'a@b.tn': ['stock'] } }, 'sa@x.tn', later)
    expect(readApproval(s)).toMatchObject({ status: 'approved', decidedBy: 'sa@x.tn', requestedModules: ['Stock'] })
    expect(isPendingApproval(s)).toBe(false)
    expect(readSubscription(s).status).toBe('trial')
    expect(readSubscription(s).trialEndsAt).toBe('2026-12-24T10:00:00.000Z')
    expect((s as Record<string, unknown>).moduleAccess).toEqual({ 'a@b.tn': ['stock'] })
  })
  it('entreprises existantes (sans clé approval) non concernées', () => {
    expect(readApproval({})).toBeNull()
    expect(readApproval(null)).toBeNull()
    expect(isPendingApproval({ approval: { status: 'bizarre' } })).toBe(false)
  })
})
