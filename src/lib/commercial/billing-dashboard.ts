/**
 * Tableau de bord facturation — bloc « À faire » et Top 5 clients (logique pure).
 */
import { invoiceTracking, isInvoiceType, quoteTracking, remainingAmount, type TrackableDoc } from '@/lib/commercial/document-status'

export interface SaleRow extends TrackableDoc {
  id: string
  number: string
  clientId: string
  clientName?: string | null
}

export interface PurchaseRow {
  id: string
  number: string
  type: string
  status: string
  total: unknown
  supplierName?: string | null
  date?: string | Date | null
}

export interface TodoBucket { count: number; amount: number; items: Array<{ id: string; number: string; party: string | null; amount: number; date: string | null; kind: string }> }

export interface BillingTodo {
  unpaidInvoices: TodoBucket & { overdueCount: number; overdueAmount: number }
  supplierInvoicesToPay: TodoBucket
  quotesAwaitingAnswer: TodoBucket
  drafts: TodoBucket
}

export interface TopClient { clientId: string; name: string; revenueHT: number; revenueTTC: number; invoices: number }

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const r3 = (v: number) => Math.round(v * 1000) / 1000
const iso = (d: unknown) => { if (!d) return null; const x = new Date(d as string); return Number.isNaN(x.getTime()) ? null : x.toISOString().slice(0, 10) }

function bucket(rows: Array<{ id: string; number: string; party: string | null; amount: number; date: string | null; kind: string }>, limit: number): TodoBucket {
  const sorted = [...rows].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  return { count: rows.length, amount: r3(rows.reduce((s, r) => s + r.amount, 0)), items: sorted.slice(0, limit) }
}

export function computeBillingTodo(
  sales: SaleRow[],
  purchases: PurchaseRow[],
  opts: { now?: Date; limit?: number; supplierQuoteDrafts?: Array<{ id: string; number: string; total: unknown; supplierName?: string | null; date?: string | Date | null }> } = {},
): BillingTodo {
  const now = opts.now ?? new Date()
  const limit = opts.limit ?? 5

  const unpaid = sales.filter(d => isInvoiceType(d.type) && !['PAID', 'CANCELLED', 'DRAFT'].includes(invoiceTracking(d, now)))
  const overdue = unpaid.filter(d => invoiceTracking(d, now) === 'OVERDUE')
  const unpaidRows = unpaid.map(d => ({ id: d.id, number: d.number, party: d.clientName ?? null, amount: remainingAmount(d), date: iso(d.dueDate ?? d.date), kind: d.type }))

  // Factures fournisseur validées non réglées (PAID / CANCELLED / DRAFT exclus)
  const toPay = purchases.filter(p => p.type === 'INVOICE' && !['PAID', 'CANCELLED', 'DRAFT'].includes(p.status))
  const toPayRows = toPay.map(p => ({ id: p.id, number: p.number, party: p.supplierName ?? null, amount: r3(n(p.total)), date: iso(p.date), kind: 'SUPPLIER_INVOICE' }))

  // Devis envoyés / à envoyer, ni acceptés, ni refusés, ni expirés
  const awaiting = sales.filter(d => d.type === 'QUOTE' && ['SENT', 'PENDING'].includes(quoteTracking(d, now)))
  const awaitingRows = awaiting.map(d => ({ id: d.id, number: d.number, party: d.clientName ?? null, amount: r3(n(d.totalTTC)), date: iso(d.dueDate ?? d.date), kind: 'QUOTE' }))

  const draftRows = [
    ...sales.filter(d => d.status === 'DRAFT').map(d => ({ id: d.id, number: d.number, party: d.clientName ?? null, amount: r3(n(d.totalTTC)), date: iso(d.date), kind: d.type })),
    ...purchases.filter(p => p.status === 'DRAFT').map(p => ({ id: p.id, number: p.number, party: p.supplierName ?? null, amount: r3(n(p.total)), date: iso(p.date), kind: p.type === 'INVOICE' ? 'SUPPLIER_INVOICE' : 'SUPPLIER_ORDER' })),
    ...(opts.supplierQuoteDrafts ?? []).map(q => ({ id: q.id, number: q.number, party: q.supplierName ?? null, amount: r3(n(q.total)), date: iso(q.date), kind: 'SUPPLIER_QUOTE' })),
  ]

  return {
    unpaidInvoices: {
      ...bucket(unpaidRows, limit),
      overdueCount: overdue.length,
      overdueAmount: r3(overdue.reduce((s, d) => s + remainingAmount(d), 0)),
    },
    supplierInvoicesToPay: bucket(toPayRows, limit),
    quotesAwaitingAnswer: bucket(awaitingRows, limit),
    drafts: bucket(draftRows, limit),
  }
}

/**
 * Top clients par chiffre d'affaires HT facturé (factures non annulées, avoirs déduits).
 */
export function topClients(
  sales: Array<SaleRow & { subtotalHT?: unknown }>,
  limit = 5,
): TopClient[] {
  const map = new Map<string, TopClient>()
  for (const d of sales) {
    const isCredit = d.type === 'CREDIT_NOTE'
    if (!isInvoiceType(d.type) && !isCredit) continue
    if (['CANCELLED', 'REJECTED', 'DRAFT'].includes(d.status)) continue
    const sign = isCredit ? -1 : 1
    const cur = map.get(d.clientId) ?? { clientId: d.clientId, name: d.clientName ?? '—', revenueHT: 0, revenueTTC: 0, invoices: 0 }
    cur.revenueHT = r3(cur.revenueHT + sign * n(d.subtotalHT))
    cur.revenueTTC = r3(cur.revenueTTC + sign * n(d.totalTTC))
    if (!isCredit) cur.invoices += 1
    map.set(d.clientId, cur)
  }
  return [...map.values()].filter(c => c.revenueHT > 0).sort((a, b) => b.revenueHT - a.revenueHT).slice(0, limit)
}
