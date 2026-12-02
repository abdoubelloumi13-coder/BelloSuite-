/**
 * POST /api/billing/verify { ref } — au retour de la passerelle : revérifie le paiement et prolonge l'abonnement.
 * Le paiement doit appartenir à l'entreprise de la session.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { loadSubscription, confirmPayment, tenantIdFromRef } from '@/services/subscription-service'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const body = await req.json().catch(() => null) as { ref?: unknown } | null
    const ref = typeof body?.ref === 'string' ? body.ref : ''
    if (tenantIdFromRef(ref) !== ctx.tenantId) return NextResponse.json({ error: 'Paiement introuvable' }, { status: 404 })
    const p = (await loadSubscription(ctx.tenantId)).payments.find(x => x.ref === ref)
    if (!p || p.provider === 'manual') return NextResponse.json({ error: 'Paiement introuvable' }, { status: 404 })
    if (p.status !== 'pending') return NextResponse.json({ status: p.status })
    const r = await confirmPayment({ gateway: p.provider, ref })
    return NextResponse.json({ status: r.status })
  } catch (err) {
    return handleApiError(err, 'POST billing verify')
  }
}
