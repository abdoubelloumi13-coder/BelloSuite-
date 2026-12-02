/**
 * GET /api/billing — abonnement de l'entreprise : état (essai, payé, échu), facture mensuelle,
 * durées proposées avec leur montant, passerelles disponibles, historique des paiements.
 * Lecture pour tout utilisateur de l'entreprise ; paiement réservé à l'administrateur (checkout).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { accessState, BILLING_PERIODS, periodAmountMillimes, TRIAL_DAYS, GRACE_DAYS } from '@/lib/subscription'
import { availableGateways } from '@/lib/payment-gateways'
import { loadSubscription, tenantMonthly } from '@/services/subscription-service'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const [sub, invoice] = await Promise.all([loadSubscription(ctx.tenantId), tenantMonthly(ctx.tenantId)])
    const access = accessState(sub)
    return NextResponse.json({
      status: sub.status, trialEndsAt: sub.trialEndsAt ?? null, paidUntil: sub.paidUntil ?? null,
      access: access.state, daysLeft: access.daysLeft, due: access.due, trialDays: TRIAL_DAYS, graceDays: GRACE_DAYS,
      invoice,
      periods: Object.entries(BILLING_PERIODS).map(([m, p]) => ({
        months: Number(m), label: p.label, discountPercent: p.discountPercent,
        amount: invoice.totalTTC > 0 ? periodAmountMillimes(invoice.totalTTC, Number(m)) / 1000 : 0,
      })),
      gateways: availableGateways(),
      canPay: ctx.userRole === 'ADMIN' || ctx.userRole === 'SUPER_ADMIN',
      payments: sub.payments.map(({ payUrl: _u, gatewayRef: _g, ...p }) => p),
    })
  } catch (err) {
    return handleApiError(err, 'GET billing')
  }
}
