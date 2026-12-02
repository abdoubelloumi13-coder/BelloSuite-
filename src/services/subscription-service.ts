/**
 * Abonnement : lecture/écriture en base, montant mensuel, confirmation des paiements.
 * Les règles sont dans src/lib/subscription.ts (pures, testées).
 */
import { prisma } from '@/lib/db'
import type { Prisma } from '@prisma/client'
import { tenantInvoice, withUserPricing, billingSettings } from '@/lib/super-admin/billing'
import { tenantModules, readModuleAccess, moduleUsage } from '@/lib/module-access'
import { readSubscription, writeSubscription, applyPayment, markPayment, type Subscription } from '@/lib/subscription'
import { verifyPayment, type Gateway } from '@/lib/payment-gateways'
import { invalidateModuleState } from '@/lib/module-guard'

export async function loadSubscription(tenantId: string): Promise<Subscription> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
  return readSubscription(t?.settings)
}

/** Lecture-modification-écriture dans une transaction (les autres réglages de l'entreprise sont conservés). */
export async function updateSubscription(tenantId: string, fn: (s: Subscription) => Subscription): Promise<Subscription> {
  const next = await prisma.$transaction(async tx => {
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
    if (!t) throw new Error('Entreprise introuvable')
    const sub = fn(readSubscription(t.settings))
    await tx.tenant.update({ where: { id: tenantId }, data: { settings: writeSubscription(t.settings, sub) as Prisma.InputJsonValue } })
    return sub
  })
  invalidateModuleState(tenantId)
  return next
}

/** Facture mensuelle de l'entreprise (mêmes règles que le tableau super admin). */
export async function tenantMonthly(tenantId: string) {
  const [tenant, modules, users] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { settings: true, modules: { include: { module: { select: { name: true } } } } } }),
    prisma.module.findMany({ orderBy: { name: 'asc' } }).then(ms => ms.map(withUserPricing)),
    prisma.user.findMany({ where: { tenantId, role: { not: 'SUPER_ADMIN' } }, select: { email: true, role: true, isActive: true } }),
  ])
  if (!tenant) throw new Error('Entreprise introuvable')
  const seatUsers = users.map(u => ({ email: u.email, role: String(u.role), isActive: u.isActive }))
  const enabled = tenantModules(tenant.modules.filter(m => m.isEnabled).map(m => m.module.name))
  const usage = moduleUsage(seatUsers, enabled, readModuleAccess(tenant.settings))
  const tms = tenant.modules.map(m => ({ moduleId: m.moduleId, isEnabled: m.isEnabled, ...billingSettings(m.settings) }))
  return tenantInvoice(modules, tms, seatUsers.filter(u => u.isActive).length, 0.19, usage)
}

/** Référence de commande : l'id de l'entreprise y figure (le webhook retrouve l'entreprise après vérification). */
export function newPaymentRef(tenantId: string): string {
  return `${tenantId}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
export function tenantIdFromRef(ref: string | null | undefined): string | null {
  const m = /^([0-9a-f-]{36})_[a-z0-9]+$/i.exec(ref || '')
  return m ? m[1] : null
}

/**
 * Confirme un paiement : statut ET montant revérifiés auprès de la passerelle, puis prolongation (idempotente).
 * `gatewayRef` : référence côté passerelle (webhook) ; à défaut, celle enregistrée pour `ref`.
 */
export async function confirmPayment(opts: { gateway: Gateway; gatewayRef?: string; ref?: string }): Promise<{ status: 'paid' | 'pending' | 'failed' | 'unknown'; tenantId?: string; applied?: boolean }> {
  let gatewayRef = opts.gatewayRef
  let tenantId = tenantIdFromRef(opts.ref)
  if (!gatewayRef && tenantId && opts.ref) {
    const sub = await loadSubscription(tenantId)
    gatewayRef = sub.payments.find(p => p.ref === opts.ref)?.gatewayRef
  }
  if (!gatewayRef) return { status: 'unknown' }
  const v = await verifyPayment(opts.gateway, gatewayRef)
  const ref = v.orderId || opts.ref || null
  tenantId = tenantIdFromRef(ref)
  if (!tenantId || !ref) return { status: 'unknown' }
  const sub = await loadSubscription(tenantId)
  const p = sub.payments.find(x => x.ref === ref && x.provider === opts.gateway)
  if (!p) return { status: 'unknown', tenantId }
  if (p.status === 'paid') return { status: 'paid', tenantId, applied: false }
  if (v.paid) {
    // Montant payé au moins égal au montant attendu (frais éventuels à la charge du payeur)
    if (v.amountMillimes !== null && v.amountMillimes < p.amount) {
      console.error('[billing] montant insuffisant', { ref, attendu: p.amount, recu: v.amountMillimes })
      return { status: 'failed', tenantId }
    }
    let applied = false
    await updateSubscription(tenantId, s => { const r = applyPayment(s, ref); applied = r.applied; return r.sub })
    return { status: 'paid', tenantId, applied }
  }
  if (v.final) {
    await updateSubscription(tenantId, s => markPayment(s, ref, 'failed'))
    return { status: 'failed', tenantId }
  }
  return { status: 'pending', tenantId }
}

/** E-mails des administrateurs actifs (relances). */
export async function tenantAdminEmails(tenantId: string): Promise<string[]> {
  const admins = await prisma.user.findMany({ where: { tenantId, role: 'ADMIN', isActive: true }, select: { email: true } })
  return admins.map(a => a.email)
}
