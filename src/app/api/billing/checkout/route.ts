/**
 * POST /api/billing/checkout { months: 1 | 3 | 12, gateway: 'konnect' | 'flouci' }
 * L'administrateur paie l'abonnement : montant calculé côté serveur (jamais envoyé par le client),
 * paiement « pending » enregistré, puis redirection vers la page de paiement de la passerelle.
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getApiContext, parseBody } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { enforceRateLimits } from '@/lib/rate-limit-persistent'
import { prisma } from '@/lib/db'
import { addPayment, periodAmountMillimes, BILLING_PERIODS } from '@/lib/subscription'
import { initPayment, gatewayConfigured } from '@/lib/payment-gateways'
import { tenantMonthly, updateSubscription, newPaymentRef } from '@/services/subscription-service'
import { logAudit, clientIp } from '@/lib/super-admin-audit'
import { actorPrismaId } from '@/lib/tenant-user-admin'

export const runtime = 'nodejs'

const schema = z.object({
  months: z.number().int().refine(m => m in BILLING_PERIODS, { message: 'Durée non proposée' }),
  gateway: z.enum(['konnect', 'flouci']),
}).strict()

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN'])
    if (denied) return denied
    if (ctx.user?.firmId) return NextResponse.json({ error: 'Le paiement est réservé à l\'administrateur de l\'entreprise' }, { status: 403 })
    const limited = await enforceRateLimits([{ key: `billing:checkout:${ctx.tenantId}`, max: 10, windowSeconds: 60 * 60 }])
    if (limited) return limited

    let body: unknown
    try { body = await req.json() } catch { return NextResponse.json({ error: 'Body JSON invalide' }, { status: 400 }) }
    const data = parseBody(schema, body)
    if (data instanceof NextResponse) return data
    if (!gatewayConfigured(data.gateway)) {
      return NextResponse.json({ error: 'Ce moyen de paiement n\'est pas encore disponible. Contactez-nous pour un règlement par virement.' }, { status: 503 })
    }
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')
    if (!appUrl) return NextResponse.json({ error: 'Configuration serveur incomplète (NEXT_PUBLIC_APP_URL)' }, { status: 500 })

    const invoice = await tenantMonthly(ctx.tenantId)
    if (invoice.totalTTC <= 0) return NextResponse.json({ error: 'Aucun module facturable : rien à payer' }, { status: 400 })
    const amount = periodAmountMillimes(invoice.totalTTC, data.months)
    const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { name: true, email: true } })
    const ref = newPaymentRef(ctx.tenantId)

    const { payUrl, gatewayRef } = await initPayment(data.gateway, {
      amountMillimes: amount, orderId: ref, appUrl,
      description: `BelloSuite ${tenant?.name ?? ''} : abonnement ${BILLING_PERIODS[data.months].label}`.slice(0, 120),
      email: ctx.user.email || tenant?.email, firstName: ctx.user.firstName,
    })
    await updateSubscription(ctx.tenantId, s => addPayment(s, {
      ref, provider: data.gateway, amount, months: data.months, status: 'pending', createdAt: new Date().toISOString(), payUrl, gatewayRef,
    }))
    const actorId = await actorPrismaId(ctx.user.email)
    if (actorId) await logAudit(actorId, 'BILLING_CHECKOUT', { target: 'tenant', targetId: ctx.tenantId, tenantId: ctx.tenantId, details: { ref, gateway: data.gateway, months: data.months, amount }, ip: clientIp(req) })
    return NextResponse.json({ payUrl, ref })
  } catch (err) {
    return handleApiError(err, 'POST billing checkout')
  }
}
