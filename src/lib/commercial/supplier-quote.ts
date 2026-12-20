/**
 * Devis fournisseur / demande de prix (DF) — logique pure.
 */
export const SUPPLIER_QUOTE_STATUSES = ['DRAFT', 'SENT', 'RECEIVED', 'ACCEPTED', 'REJECTED', 'CONVERTED', 'CANCELLED'] as const
export type SupplierQuoteStatus = (typeof SUPPLIER_QUOTE_STATUSES)[number]

export const SUPPLIER_QUOTE_ACTIONS = ['MARK_SENT', 'MARK_RECEIVED', 'ACCEPT', 'REJECT', 'CANCEL', 'REOPEN'] as const
export type SupplierQuoteAction = (typeof SUPPLIER_QUOTE_ACTIONS)[number]

const RULES: Record<SupplierQuoteAction, { from: SupplierQuoteStatus[]; to: SupplierQuoteStatus }> = {
  MARK_SENT: { from: ['DRAFT'], to: 'SENT' },
  MARK_RECEIVED: { from: ['DRAFT', 'SENT'], to: 'RECEIVED' },
  ACCEPT: { from: ['DRAFT', 'SENT', 'RECEIVED'], to: 'ACCEPTED' },
  REJECT: { from: ['DRAFT', 'SENT', 'RECEIVED', 'ACCEPTED'], to: 'REJECTED' },
  CANCEL: { from: ['DRAFT', 'SENT', 'RECEIVED', 'ACCEPTED', 'REJECTED'], to: 'CANCELLED' },
  REOPEN: { from: ['REJECTED', 'CANCELLED'], to: 'DRAFT' },
}

export function resolveSupplierQuoteAction(current: string, action: string): { ok: true; to: SupplierQuoteStatus } | { ok: false; message: string } {
  const rule = RULES[action as SupplierQuoteAction]
  if (!rule) return { ok: false, message: `Action inconnue : ${action}` }
  if (current === 'CONVERTED') return { ok: false, message: 'Devis fournisseur déjà converti en commande' }
  if (!(rule.from as string[]).includes(current)) return { ok: false, message: `Transition impossible depuis le statut ${current}` }
  return { ok: true, to: rule.to }
}

export function supplierQuoteActions(current: string): SupplierQuoteAction[] {
  return SUPPLIER_QUOTE_ACTIONS.filter(a => resolveSupplierQuoteAction(current, a).ok)
}

/** Conversion en bon de commande possible ? (pas annulé, refusé ni déjà converti) */
export function canConvertSupplierQuote(status: string): boolean {
  return ['DRAFT', 'SENT', 'RECEIVED', 'ACCEPTED'].includes(status)
}

/** Modification des lignes possible tant que l'offre n'est ni acceptée ni convertie. */
export function canEditSupplierQuote(status: string): boolean {
  return ['DRAFT', 'SENT', 'RECEIVED'].includes(status)
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** Totaux HT / TVA / TTC au millime, TVA calculée par ligne. */
export function supplierQuoteTotals(items: Array<{ quantity: number; unitPrice: number; vatRate?: number | null }>) {
  let subtotal = 0, tax = 0
  const lines = items.map(i => {
    const total = r3(Number(i.quantity) * Number(i.unitPrice))
    const vat = r3(total * (Number(i.vatRate ?? 0) / 100))
    subtotal += total
    tax += vat
    return { total, vat }
  })
  subtotal = r3(subtotal)
  tax = r3(tax)
  return { lines, subtotal, taxAmount: tax, total: r3(subtotal + tax) }
}
