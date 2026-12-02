/**
 * Abonnement SaaS d'une entreprise (pur, testable sans base).
 *
 * Stockage : Tenant.settings.subscription (JSON, aucune migration).
 *   { status: 'trial' | 'active' | 'manual', trialEndsAt?, paidUntil?, payments: SubscriptionPayment[], reminders?: string[] }
 *
 *  - Pas d'objet subscription (entreprises créées avant cette fonctionnalité) : « manual », jamais bloquée.
 *    Le super admin peut la passer en abonnement payant à tout moment.
 *  - Nouvelle entreprise (onboarding) : essai gratuit de TRIAL_DAYS jours.
 *  - Échéance = fin d'essai ou date payée. Après l'échéance : GRACE_DAYS jours de grâce (bandeau),
 *    puis LECTURE SEULE : consultation et export permis, aucune écriture tant que le paiement n'est pas fait.
 *    L'entreprise n'est jamais désactivée automatiquement (Tenant.isActive reste la décision du super admin).
 */

export const TRIAL_DAYS = 14
export const GRACE_DAYS = 3
export const REMINDER_DAYS = [7, 3, 1, 0] as const
const DAY = 86_400_000

export type SubscriptionStatus = 'trial' | 'active' | 'manual'
export type PaymentProvider = 'konnect' | 'flouci' | 'manual'

export interface SubscriptionPayment {
  ref: string
  provider: PaymentProvider
  /** Montant TTC en millimes. */
  amount: number
  months: number
  status: 'pending' | 'paid' | 'failed'
  createdAt: string
  paidAt?: string
  payUrl?: string
  /** Référence du paiement chez la passerelle (Konnect paymentRef, Flouci payment_id). */
  gatewayRef?: string
  note?: string
}

export interface Subscription {
  status: SubscriptionStatus
  trialEndsAt?: string
  paidUntil?: string
  payments: SubscriptionPayment[]
  /** Relances déjà envoyées, clé « <échéance>:<jours> » (dédoublonnage du cron). */
  reminders?: string[]
}

export type AccessState = 'ok' | 'due_soon' | 'grace' | 'locked'

export function readSubscription(settings: unknown): Subscription {
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).subscription : null
  if (!raw || typeof raw !== 'object') return { status: 'manual', payments: [] }
  const r = raw as Record<string, unknown>
  const status: SubscriptionStatus = r.status === 'trial' || r.status === 'active' ? r.status : 'manual'
  const date = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined)
  return {
    status,
    trialEndsAt: date(r.trialEndsAt),
    paidUntil: date(r.paidUntil),
    payments: Array.isArray(r.payments) ? (r.payments as SubscriptionPayment[]).filter(p => p && typeof p.ref === 'string') : [],
    reminders: Array.isArray(r.reminders) ? (r.reminders as unknown[]).filter((x): x is string => typeof x === 'string') : [],
  }
}

export function newTrial(now = new Date()): Subscription {
  return { status: 'trial', trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY).toISOString(), payments: [] }
}

/** Échéance courante (fin d'essai ou fin de période payée), null pour « manual ». */
export function dueDate(sub: Subscription): Date | null {
  if (sub.status === 'manual') return null
  const iso = sub.status === 'trial' ? sub.trialEndsAt : sub.paidUntil
  return iso ? new Date(iso) : null
}

export function accessState(sub: Subscription, now = new Date()): { state: AccessState; daysLeft: number | null; due: Date | null } {
  const due = dueDate(sub)
  if (!due) return { state: 'ok', daysLeft: null, due: null }
  const daysLeft = Math.ceil((due.getTime() - now.getTime()) / DAY)
  if (daysLeft > 7) return { state: 'ok', daysLeft, due }
  if (daysLeft > 0) return { state: 'due_soon', daysLeft, due }
  if (daysLeft > -GRACE_DAYS) return { state: 'grace', daysLeft, due }
  return { state: 'locked', daysLeft, due }
}

/** Routes toujours permises en lecture seule (payer, se connecter, se déconnecter). */
const ALWAYS_ALLOWED = ['/api/billing', '/api/auth', '/api/tenant/modules']

/** true si la requête doit être refusée parce que l'abonnement est échu (écriture en lecture seule). */
export function blockedBySubscription(state: AccessState, pathname: string, method: string): boolean {
  if (state !== 'locked') return false
  const m = method.toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false
  return !ALWAYS_ALLOWED.some(p => pathname === p || pathname.startsWith(p + '/'))
}

/** Durées proposées et remise (3 mois : -5 % ; 12 mois : 2 mois offerts, 10 payés). */
export const BILLING_PERIODS: Record<number, { label: string; payMonths: number; discountPercent: number }> = {
  1: { label: '1 mois', payMonths: 1, discountPercent: 0 },
  3: { label: '3 mois', payMonths: 2.85, discountPercent: 5 },
  12: { label: '12 mois', payMonths: 10, discountPercent: 16.7 },
}

/** Montant TTC en millimes pour `months` mois à partir du total mensuel TTC (dinars). */
export function periodAmountMillimes(monthlyTTC: number, months: number): number {
  const p = BILLING_PERIODS[months]
  if (!p) throw new Error('Durée non proposée')
  return Math.round(monthlyTTC * p.payMonths * 1000)
}

/**
 * Applique un paiement réussi : prolonge à partir de l'échéance si elle est future, sinon d'aujourd'hui.
 * Idempotent : un paiement déjà « paid » ne prolonge pas deux fois.
 */
export function applyPayment(sub: Subscription, ref: string, now = new Date()): { sub: Subscription; applied: boolean } {
  const p = sub.payments.find(x => x.ref === ref)
  if (!p || p.status === 'paid') return { sub, applied: false }
  const due = dueDate(sub)
  const start = due && due.getTime() > now.getTime() ? due : now
  const until = new Date(start)
  until.setMonth(until.getMonth() + p.months)
  return {
    applied: true,
    sub: {
      ...sub,
      status: 'active',
      paidUntil: until.toISOString(),
      payments: sub.payments.map(x => (x.ref === ref ? { ...x, status: 'paid', paidAt: now.toISOString() } : x)),
    },
  }
}

export function addPayment(sub: Subscription, p: SubscriptionPayment): Subscription {
  // On garde les 36 derniers paiements (historique lisible, JSON borné)
  return { ...sub, payments: [p, ...sub.payments.filter(x => x.ref !== p.ref)].slice(0, 36) }
}

export function markPayment(sub: Subscription, ref: string, status: 'failed'): Subscription {
  return { ...sub, payments: sub.payments.map(x => (x.ref === ref && x.status === 'pending' ? { ...x, status } : x)) }
}

/** Relance à envoyer aujourd'hui (J-7, J-3, J-1, J0), ou null. Clé de dédoublonnage incluse. */
export function reminderDue(sub: Subscription, now = new Date()): { key: string; daysLeft: number } | null {
  const { due, daysLeft } = accessState(sub, now)
  if (!due || daysLeft === null) return null
  // J-7, J-3, J-1, J0, puis le jour du passage en lecture seule
  const steps: number[] = [...REMINDER_DAYS, -GRACE_DAYS]
  if (!steps.includes(daysLeft)) return null
  const step = daysLeft
  const key = `${due.toISOString().slice(0, 10)}:${step}`
  if (sub.reminders?.includes(key)) return null
  return { key, daysLeft: step }
}

export function withReminder(sub: Subscription, key: string): Subscription {
  return { ...sub, reminders: [...(sub.reminders ?? []), key].slice(-20) }
}

export function writeSubscription(settings: unknown, sub: Subscription): Record<string, unknown> {
  const cur = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  return { ...cur, subscription: sub }
}

/** Texte de la relance e-mail (J-7 … lecture seule). */
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export function reminderText(name: string, trial: boolean, daysLeft: number, monthlyTTC: number, url: string) {
  const what = trial ? 'Votre essai gratuit de BelloSuite' : 'Votre abonnement BelloSuite'
  const when = daysLeft > 1 ? `se termine dans ${daysLeft} jours` : daysLeft === 1 ? 'se termine demain' : daysLeft === 0 ? 'se termine aujourd\'hui' : 'est échu : votre espace est passé en lecture seule'
  const subject = `${what} ${when}`
  const body = `Bonjour,\n\n${what} (${name}) ${when}.\n` +
    (monthlyTTC > 0 ? `Montant mensuel : ${monthlyTTC.toFixed(3)} DT TTC.\n` : '') +
    `Réglez en ligne par carte, Konnect, Flouci ou e-DINAR depuis le menu Abonnement :\n${url}\n\n` +
    `Vos données restent conservées et consultables.\n\nL'équipe BelloSuite`
  return { subject, text: body, html: `<p>${esc(body).replace(/\n/g, '<br>')}</p>` }
}

