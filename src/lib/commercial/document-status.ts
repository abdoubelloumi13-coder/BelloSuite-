/**
 * Statuts de suivi des documents de vente (logique pure, partagée client / serveur).
 *
 * L'enum InvoiceStatus n'est PAS modifié : les statuts fins sont dérivés des statuts stockés
 * (DRAFT, PENDING, SENT, ACCEPTED, REJECTED, CONFIRMED, PAID, CANCELLED), du montant soldé
 * (Invoice.amountSettled, règlements partiels) et de l'échéance / date de validité (dueDate).
 *
 *   Devis   : DRAFT · PENDING (à envoyer) · SENT · ACCEPTED (dont converti = CONFIRMED) · REJECTED · EXPIRED · CANCELLED
 *   Facture : DRAFT · PENDING (à envoyer) · SENT · PARTIALLY_PAID · PAID · OVERDUE (impayée échue) · CANCELLED
 */

export const INVOICE_DOC_TYPES = ['INVOICE', 'INVOICE_SERVICE', 'INVOICE_HONORARY'] as const

export type QuoteTracking = 'DRAFT' | 'PENDING' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED'
export type InvoiceTracking = 'DRAFT' | 'PENDING' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED'
export type TrackingStatus = QuoteTracking | InvoiceTracking | string

export interface TrackableDoc {
  type: string
  status: string
  totalTTC?: unknown
  amountSettled?: unknown
  dueDate?: string | Date | null
  date?: string | Date | null
}

export const QUOTE_TABS: QuoteTracking[] = ['DRAFT', 'PENDING', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED']
export const INVOICE_TABS: InvoiceTracking[] = ['DRAFT', 'PENDING', 'SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED']

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const r3 = (v: number) => Math.round(v * 1000) / 1000

export function isInvoiceType(type: string): boolean {
  return (INVOICE_DOC_TYPES as readonly string[]).includes(type)
}

/** Début du jour (UTC) : les dates de document sont des jours « AAAA-MM-JJ ». */
function dayStart(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/** Échéance / validité dépassée (strictement avant aujourd'hui). */
export function isPastDue(dueDate: TrackableDoc['dueDate'], now: Date = new Date()): boolean {
  if (!dueDate) return false
  const d = new Date(dueDate)
  if (Number.isNaN(d.getTime())) return false
  return dayStart(d) < dayStart(now)
}

/** Montant soldé d'une facture (PAID sans montant soldé historique = soldée en totalité). */
export function settledAmount(doc: TrackableDoc): number {
  const total = n(doc.totalTTC)
  const settled = n(doc.amountSettled)
  if (doc.status === 'PAID' && settled <= 0) return total
  return Math.min(settled, total)
}

export function remainingAmount(doc: TrackableDoc): number {
  return Math.max(0, r3(n(doc.totalTTC) - settledAmount(doc)))
}

export function quoteTracking(doc: TrackableDoc, now: Date = new Date()): QuoteTracking {
  switch (doc.status) {
    case 'CANCELLED': return 'CANCELLED'
    case 'REJECTED': return 'REJECTED'
    case 'ACCEPTED':
    case 'CONFIRMED': // devis converti en BC / facture
    case 'PAID':
      return 'ACCEPTED'
  }
  if (isPastDue(doc.dueDate, now)) return 'EXPIRED'
  if (doc.status === 'SENT') return 'SENT'
  if (doc.status === 'DRAFT') return 'DRAFT'
  return 'PENDING'
}

export function invoiceTracking(doc: TrackableDoc, now: Date = new Date()): InvoiceTracking {
  if (doc.status === 'CANCELLED' || doc.status === 'REJECTED') return 'CANCELLED'
  if (doc.status === 'DRAFT') return 'DRAFT'
  const total = n(doc.totalTTC)
  const settled = settledAmount(doc)
  if (doc.status === 'PAID' || (total > 0 && settled >= total - 0.0005)) return 'PAID'
  if (isPastDue(doc.dueDate, now)) return 'OVERDUE'
  if (settled > 0) return 'PARTIALLY_PAID'
  if (doc.status === 'SENT') return 'SENT'
  return 'PENDING'
}

/** Statut de suivi affiché (badge). Autres types (BC, BL, avoir) : statut stocké. */
export function trackingStatus(doc: TrackableDoc, now: Date = new Date()): TrackingStatus {
  if (doc.type === 'QUOTE') return quoteTracking(doc, now)
  if (isInvoiceType(doc.type)) return invoiceTracking(doc, now)
  return doc.status
}

/**
 * Appartenance à un onglet de filtre. Les onglets ne sont pas exclusifs pour les factures :
 * une facture échue partiellement payée figure dans « Payée partiellement » ET « Impayée (échue) ».
 */
export function matchesTab(doc: TrackableDoc, tab: string, now: Date = new Date()): boolean {
  if (!tab || tab === 'ALL') return true
  if (isInvoiceType(doc.type)) {
    const st = invoiceTracking(doc, now)
    if (tab === 'PARTIALLY_PAID') return st !== 'PAID' && st !== 'CANCELLED' && settledAmount(doc) > 0
    if (tab === 'OVERDUE') return st === 'OVERDUE'
    if (tab === 'SENT') return doc.status === 'SENT' && st !== 'PAID' && st !== 'CANCELLED'
    return st === tab
  }
  return trackingStatus(doc, now) === tab
}

/** Compteurs par onglet (ALL inclus). */
export function countByTab(docs: TrackableDoc[], tabs: string[], now: Date = new Date()): Record<string, number> {
  const out: Record<string, number> = { ALL: docs.length }
  for (const t of tabs) out[t] = docs.filter(d => matchesTab(d, t, now)).length
  return out
}

/** Clé de mois « AAAA-MM » d'une date de document (UTC). */
export function monthKey(date: string | Date | null | undefined): string {
  const d = date ? new Date(date) : new Date(NaN)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export interface MonthGroup<T> { key: string; docs: T[]; totalTTC: number; count: number }

/** Regroupement par mois, du plus récent au plus ancien. */
export function groupByMonth<T extends TrackableDoc>(docs: T[]): MonthGroup<T>[] {
  const map = new Map<string, T[]>()
  for (const d of docs) {
    const k = monthKey(d.date)
    const arr = map.get(k) ?? []
    arr.push(d)
    map.set(k, arr)
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([key, list]) => ({ key, docs: list, count: list.length, totalTTC: r3(list.reduce((s, x) => s + n(x.totalTTC), 0)) }))
}

// ─── Transitions manuelles de statut ────────────────────────

export const STATUS_ACTIONS = ['MARK_SENT', 'ACCEPT', 'REJECT', 'CANCEL', 'REOPEN'] as const
export type StatusAction = (typeof STATUS_ACTIONS)[number]

const QUOTE_RULES: Record<StatusAction, { from: string[]; to: string }> = {
  MARK_SENT: { from: ['DRAFT', 'PENDING'], to: 'SENT' },
  ACCEPT: { from: ['DRAFT', 'PENDING', 'SENT'], to: 'ACCEPTED' },
  REJECT: { from: ['DRAFT', 'PENDING', 'SENT', 'ACCEPTED'], to: 'REJECTED' },
  CANCEL: { from: ['DRAFT', 'PENDING', 'SENT', 'ACCEPTED', 'REJECTED'], to: 'CANCELLED' },
  REOPEN: { from: ['REJECTED', 'CANCELLED'], to: 'PENDING' },
}

/** Factures : seul « envoyée » est manuel (paiements : règlement ; annulation : avoir). */
const INVOICE_RULES: Partial<Record<StatusAction, { from: string[]; to: string }>> = {
  MARK_SENT: { from: ['DRAFT', 'PENDING', 'CONFIRMED', 'SUBMITTED', 'ACCEPTED'], to: 'SENT' },
}

/** BC / BL : envoyé au client. */
const OTHER_RULES: Partial<Record<StatusAction, { from: string[]; to: string }>> = {
  MARK_SENT: { from: ['DRAFT', 'PENDING'], to: 'SENT' },
}

export type TransitionResult = { ok: true; to: string } | { ok: false; message: string }

export function resolveStatusAction(type: string, current: string, action: string): TransitionResult {
  if (!(STATUS_ACTIONS as readonly string[]).includes(action)) return { ok: false, message: `Action inconnue : ${action}` }
  const rules: Partial<Record<StatusAction, { from: string[]; to: string }>> =
    type === 'QUOTE' ? QUOTE_RULES : isInvoiceType(type) ? INVOICE_RULES : type === 'ORDER' || type === 'DELIVERY_NOTE' ? OTHER_RULES : {}
  const rule = rules[action as StatusAction]
  if (!rule) return { ok: false, message: `Action ${action} non disponible pour ce type de document (${type})` }
  if (!rule.from.includes(current)) {
    return { ok: false, message: current === 'CONFIRMED' && type === 'QUOTE'
      ? 'Devis déjà converti : statut figé'
      : `Transition impossible depuis le statut ${current}` }
  }
  return { ok: true, to: rule.to }
}

/** Actions proposées dans l'interface pour un document. */
export function availableActions(type: string, current: string): StatusAction[] {
  return STATUS_ACTIONS.filter(a => resolveStatusAction(type, current, a).ok)
}
