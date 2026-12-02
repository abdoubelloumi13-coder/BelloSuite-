import {
  readSubscription, newTrial, accessState, blockedBySubscription, periodAmountMillimes, applyPayment, addPayment,
  markPayment, reminderDue, withReminder, reminderText, TRIAL_DAYS,
} from '@/lib/subscription'
import { tenantIdFromRef } from '@/services/subscription-service'
import { availableGateways } from '@/lib/payment-gateways'

jest.mock('@/lib/db', () => ({ prisma: {} }))

const D = 86_400_000
const now = new Date('2026-12-02T10:00:00Z')
const at = (days: number) => new Date(now.getTime() + days * D).toISOString()

describe('abonnement', () => {
  it('sans abonnement : manuel, jamais bloqué', () => {
    const s = readSubscription({})
    expect(s.status).toBe('manual')
    expect(accessState(s, now).state).toBe('ok')
  })
  it('essai de 14 jours', () => {
    const s = newTrial(now)
    expect(accessState(s, now)).toMatchObject({ state: 'ok', daysLeft: TRIAL_DAYS })
  })
  it('états selon l\'échéance', () => {
    const st = (d: number) => accessState({ status: 'trial', trialEndsAt: at(d), payments: [] }, now).state
    expect(st(10)).toBe('ok')
    expect(st(5)).toBe('due_soon')
    expect(st(-1)).toBe('grace')
    expect(st(-4)).toBe('locked')
  })
  it('lecture seule : lectures et paiement permis, écritures refusées', () => {
    expect(blockedBySubscription('locked', '/api/commercial/invoices', 'POST')).toBe(true)
    expect(blockedBySubscription('locked', '/api/commercial/invoices', 'GET')).toBe(false)
    expect(blockedBySubscription('locked', '/api/billing/checkout', 'POST')).toBe(false)
    expect(blockedBySubscription('grace', '/api/commercial/invoices', 'POST')).toBe(false)
  })
  it('montants : remise 3 et 12 mois, en millimes', () => {
    expect(periodAmountMillimes(100, 1)).toBe(100000)
    expect(periodAmountMillimes(100, 3)).toBe(285000)
    expect(periodAmountMillimes(100, 12)).toBe(1000000)
    expect(() => periodAmountMillimes(100, 5)).toThrow()
  })
  it('paiement : prolonge depuis l\'échéance future, une seule fois', () => {
    const base = addPayment({ status: 'trial', trialEndsAt: at(5), payments: [] }, { ref: 'r1', provider: 'konnect', amount: 1, months: 1, status: 'pending', createdAt: now.toISOString() })
    const { sub, applied } = applyPayment(base, 'r1', now)
    expect(applied).toBe(true)
    expect(sub.status).toBe('active')
    expect(new Date(sub.paidUntil!).getTime()).toBeGreaterThan(new Date(at(30)).getTime())
    expect(applyPayment(sub, 'r1', now).applied).toBe(false)
    expect(applyPayment(base, 'inconnu', now).applied).toBe(false)
  })
  it('paiement après échéance : prolonge depuis aujourd\'hui', () => {
    const base = addPayment({ status: 'active', paidUntil: at(-10), payments: [] }, { ref: 'r', provider: 'flouci', amount: 1, months: 3, status: 'pending', createdAt: now.toISOString() })
    const { sub } = applyPayment(base, 'r', now)
    const until = new Date(sub.paidUntil!)
    expect(until.getUTCMonth()).toBe(2)
    expect(markPayment(base, 'r', 'failed').payments[0].status).toBe('failed')
  })
  it('relances J-7, J-3, J-1, J0 et passage en lecture seule, une seule fois', () => {
    const s = { status: 'trial' as const, trialEndsAt: at(7), payments: [] }
    const r = reminderDue(s, now)
    expect(r?.daysLeft).toBe(7)
    expect(reminderDue(withReminder(s, r!.key), now)).toBeNull()
    expect(reminderDue({ ...s, trialEndsAt: at(5) }, now)).toBeNull()
    expect(reminderDue({ ...s, trialEndsAt: at(-3) }, now)?.daysLeft).toBe(-3)
    expect(reminderText('ACME', true, 3, 50, 'https://x').subject).toMatch(/dans 3 jours/)
  })
  it('référence de paiement liée à l\'entreprise', () => {
    expect(tenantIdFromRef('0b6f1c2e-1111-4222-8333-944455556666_abc123')).toBe('0b6f1c2e-1111-4222-8333-944455556666')
    expect(tenantIdFromRef('bidon')).toBeNull()
  })
  it('passerelles disponibles selon la configuration', () => {
    expect(availableGateways({})).toEqual([])
    expect(availableGateways({ KONNECT_API_KEY: 'k', KONNECT_WALLET_ID: 'w', FLOUCI_PUBLIC_KEY: 'p' })).toEqual(['konnect'])
  })
})
