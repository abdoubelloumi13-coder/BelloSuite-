/**
 * Passerelles de paiement tunisiennes pour l'abonnement BelloSuite (côté serveur uniquement).
 *
 *  Konnect (carte bancaire, wallet Konnect, e-DINAR) — docs.konnect.network
 *    KONNECT_API_KEY, KONNECT_WALLET_ID, KONNECT_ENV=sandbox|production (défaut sandbox)
 *  Flouci (wallet Flouci, carte) — docs.flouci.com
 *    FLOUCI_PUBLIC_KEY, FLOUCI_PRIVATE_KEY
 *
 * Le webhook ne fait jamais foi seul : le statut est toujours revérifié auprès de la passerelle
 * (montant compris) avant de prolonger l'abonnement.
 */
import { fetchWithTimeout } from './fetch-timeout'

export type Gateway = 'konnect' | 'flouci'
type Env = Record<string, string | undefined>

export function gatewayConfigured(g: Gateway, env: Env = process.env): boolean {
  return g === 'konnect' ? !!(env.KONNECT_API_KEY && env.KONNECT_WALLET_ID) : !!(env.FLOUCI_PUBLIC_KEY && env.FLOUCI_PRIVATE_KEY)
}

export function availableGateways(env: Env = process.env): Gateway[] {
  return (['konnect', 'flouci'] as Gateway[]).filter(g => gatewayConfigured(g, env))
}

const konnectBase = (env: Env) => (env.KONNECT_ENV === 'production' ? 'https://api.konnect.network/api/v2' : 'https://api.sandbox.konnect.network/api/v2')
const FLOUCI_BASE = 'https://developers.flouci.com/api/v2'

export interface InitInput {
  amountMillimes: number
  orderId: string
  description: string
  email?: string | null
  firstName?: string | null
  lastName?: string | null
  /** URL publique de l'application (NEXT_PUBLIC_APP_URL), sans « / » final. */
  appUrl: string
}

export interface InitResult { payUrl: string; gatewayRef: string }

export async function initPayment(g: Gateway, input: InitInput, env: Env = process.env): Promise<InitResult> {
  if (!gatewayConfigured(g, env)) throw new Error('Passerelle non configurée')
  if (g === 'konnect') {
    const res = await fetchWithTimeout(`${konnectBase(env)}/payments/init-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': env.KONNECT_API_KEY! },
      body: JSON.stringify({
        receiverWalletId: env.KONNECT_WALLET_ID, token: 'TND', amount: input.amountMillimes, type: 'immediate',
        description: input.description, acceptedPaymentMethods: ['wallet', 'bank_card', 'e-DINAR'], lifespan: 60,
        checkoutForm: false, addPaymentFeesToAmount: false, orderId: input.orderId,
        email: input.email || undefined, firstName: input.firstName || undefined, lastName: input.lastName || undefined,
        webhook: `${input.appUrl}/api/billing/webhook/konnect`,
        successUrl: `${input.appUrl}/billing?ref=${encodeURIComponent(input.orderId)}`,
        failUrl: `${input.appUrl}/billing?ref=${encodeURIComponent(input.orderId)}&echec=1`,
      }),
    }, 15_000)
    const j = await res.json().catch(() => null) as { payUrl?: string; paymentRef?: string } | null
    if (!res.ok || !j?.payUrl || !j.paymentRef) throw new Error(`Konnect : initialisation refusée (${res.status})`)
    return { payUrl: j.payUrl, gatewayRef: j.paymentRef }
  }
  const res = await fetchWithTimeout(`${FLOUCI_BASE}/generate_payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.FLOUCI_PUBLIC_KEY}:${env.FLOUCI_PRIVATE_KEY}` },
    body: JSON.stringify({
      amount: String(input.amountMillimes), accept_card: true, session_timeout_secs: 3600,
      developer_tracking_id: input.orderId,
      success_link: `${input.appUrl}/billing?ref=${encodeURIComponent(input.orderId)}`,
      fail_link: `${input.appUrl}/billing?ref=${encodeURIComponent(input.orderId)}&echec=1`,
      webhook: `${input.appUrl}/api/billing/webhook/flouci`,
    }),
  }, 15_000)
  const j = await res.json().catch(() => null) as { result?: { success?: boolean; payment_id?: string; link?: string } } | null
  if (!res.ok || !j?.result?.success || !j.result.link || !j.result.payment_id) throw new Error(`Flouci : initialisation refusée (${res.status})`)
  return { payUrl: j.result.link, gatewayRef: j.result.payment_id }
}

export interface VerifyResult { paid: boolean; final: boolean; amountMillimes: number | null; orderId: string | null }

/** Statut réel d'un paiement, interrogé auprès de la passerelle. */
export async function verifyPayment(g: Gateway, gatewayRef: string, env: Env = process.env): Promise<VerifyResult> {
  if (!gatewayConfigured(g, env)) throw new Error('Passerelle non configurée')
  if (g === 'konnect') {
    const res = await fetchWithTimeout(`${konnectBase(env)}/payments/${encodeURIComponent(gatewayRef)}`, { headers: { 'x-api-key': env.KONNECT_API_KEY! } }, 15_000)
    const j = await res.json().catch(() => null) as { payment?: { status?: string; amount?: number; orderId?: string; expirationDate?: string } } | null
    if (!res.ok || !j?.payment) throw new Error(`Konnect : vérification impossible (${res.status})`)
    const paid = j.payment.status === 'completed'
    const expired = !!j.payment.expirationDate && Date.parse(j.payment.expirationDate) < Date.now()
    return { paid, final: paid || expired, amountMillimes: typeof j.payment.amount === 'number' ? j.payment.amount : null, orderId: j.payment.orderId ?? null }
  }
  const res = await fetchWithTimeout(`${FLOUCI_BASE}/verify_payment/${encodeURIComponent(gatewayRef)}`, { headers: { Authorization: `Bearer ${env.FLOUCI_PUBLIC_KEY}:${env.FLOUCI_PRIVATE_KEY}` } }, 15_000)
  const j = await res.json().catch(() => null) as { success?: boolean; result?: { status?: string; amount?: number; developer_tracking_id?: string } } | null
  if (!res.ok || !j?.success || !j.result) throw new Error(`Flouci : vérification impossible (${res.status})`)
  const st = j.result.status
  return { paid: st === 'SUCCESS', final: st !== 'PENDING', amountMillimes: typeof j.result.amount === 'number' ? j.result.amount : null, orderId: j.result.developer_tracking_id ?? null }
}
