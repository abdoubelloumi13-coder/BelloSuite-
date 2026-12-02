/**
 * GET /api/billing/webhook/flouci?payment_id=…&success=… (webhook v1) — notification Flouci (sans authentification).
 * Rien n'est cru tel quel : le paiement est relu chez Flouci (statut + montant) avant toute prolongation.
 */
import { NextRequest, NextResponse } from 'next/server'
import { confirmPayment } from '@/services/subscription-service'
import { enforceRateLimits, clientIp } from '@/lib/rate-limit-persistent'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const limited = await enforceRateLimits([{ key: `billing:webhook:${clientIp(req)}`, max: 60, windowSeconds: 60 }])
  if (limited) return limited
  const gatewayRef = new URL(req.url).searchParams.get('payment_id') || ''
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(gatewayRef)) return NextResponse.json({ error: 'payment_id invalide' }, { status: 400 })
  try {
    const r = await confirmPayment({ gateway: 'flouci', gatewayRef })
    return NextResponse.json({ status: r.status })
  } catch (e) {
    console.error('[billing webhook flouci]', e)
    return NextResponse.json({ error: 'Vérification impossible' }, { status: 502 })
  }
}
