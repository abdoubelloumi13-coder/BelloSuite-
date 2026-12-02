/**
 * PUT /api/super-admin/tenants/[id]/subscription — gestion manuelle de l'abonnement (super admin, journalisé).
 *  { action: 'trial', trialEndsAt }           : (re)met en essai jusqu'à une date
 *  { action: 'paid', months, note? }          : enregistre un règlement hors ligne (virement, espèces) et prolonge
 *  { action: 'paid_until', paidUntil }        : fixe la date de fin de période payée
 *  { action: 'manual' }                       : hors abonnement (jamais bloquée, facturation manuelle)
 */
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperAdmin } from '@/lib/api-auth'
import { parseBody } from '@/lib/api'
import { logAudit, clientIp } from '@/lib/super-admin-audit'
import { addPayment, applyPayment, periodAmountMillimes } from '@/lib/subscription'
import { updateSubscription, tenantMonthly, newPaymentRef } from '@/services/subscription-service'

const iso = z.string().refine(v => !Number.isNaN(Date.parse(v)), { message: 'Date invalide' })
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('trial'), trialEndsAt: iso }).strict(),
  z.object({ action: z.literal('paid'), months: z.number().int().min(1).max(36), note: z.string().trim().max(200).optional() }).strict(),
  z.object({ action: z.literal('paid_until'), paidUntil: iso }).strict(),
  z.object({ action: z.literal('manual') }).strict(),
])

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  try {
    const { id } = await params
    let body: unknown
    try { body = await req.json() } catch { return NextResponse.json({ error: 'Body JSON invalide' }, { status: 400 }) }
    const data = parseBody(schema, body)
    if (data instanceof NextResponse) return data

    let amount = 0
    if (data.action === 'paid') {
      const inv = await tenantMonthly(id)
      amount = Math.round(inv.totalTTC * data.months * 1000)
      if ([1, 3, 12].includes(data.months) && inv.totalTTC > 0) amount = periodAmountMillimes(inv.totalTTC, data.months)
    }
    const sub = await updateSubscription(id, s => {
      if (data.action === 'trial') return { ...s, status: 'trial', trialEndsAt: new Date(data.trialEndsAt).toISOString() }
      if (data.action === 'paid_until') return { ...s, status: 'active', paidUntil: new Date(data.paidUntil).toISOString() }
      if (data.action === 'manual') return { ...s, status: 'manual' }
      const ref = newPaymentRef(id)
      const withP = addPayment(s, { ref, provider: 'manual', amount, months: data.months, status: 'pending', createdAt: new Date().toISOString(), note: data.note })
      return applyPayment(withP, ref).sub
    })
    await logAudit(auth.id, 'TENANT_SUBSCRIPTION_UPDATE', { target: 'tenant', targetId: id, tenantId: id, details: { ...data, amount }, ip: clientIp(req) })
    return NextResponse.json({ status: sub.status, trialEndsAt: sub.trialEndsAt ?? null, paidUntil: sub.paidUntil ?? null })
  } catch (err) {
    if ((err as Error)?.message === 'Entreprise introuvable') return NextResponse.json({ error: 'Entreprise introuvable' }, { status: 404 })
    console.error('[super-admin] PUT subscription', err)
    return NextResponse.json({ error: 'Mise à jour de l\'abonnement impossible' }, { status: 500 })
  }
}
