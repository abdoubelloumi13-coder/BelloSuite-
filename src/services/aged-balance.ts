/**
 * Balance âgée clients / fournisseurs à une date.
 *
 * Source : les DOCUMENTS (factures non soldées), plus fiables ici que les comptes 411 / 401 : BelloSuite
 * comptabilise les tiers sur des comptes collectifs (411, 401) sans compte auxiliaire ni lettrage, donc un
 * solde de compte ne dit ni quel client doit, ni depuis quand.
 *  - Clients : factures (INVOICE, INVOICE_SERVICE, INVOICE_HONORARY) émises au plus tard à la date, non
 *    brouillon / annulées / rejetées ; reste dû = TTC − montant soldé − avoirs liés datés ≤ date.
 *    Les règlements postérieurs à la date (écritures « PAY-<n° facture> ») sont réintégrés pour retrouver
 *    le reste dû à la date. Avoirs non rattachés à une facture : montant négatif (crédit du client).
 *  - Fournisseurs : factures d'achat validées, datées ≤ date ; une facture marquée payée après la date
 *    (date de dernière modification) est considérée comme encore due à la date (approximation : la date de
 *    paiement fournisseur n'est pas enregistrée). Échéance = date prévue, sinon date + délai (30 j).
 * Contrôle : solde comptable des comptes 411* (débiteur) / 401* (créditeur) à la date, écritures validées.
 */
import { prisma } from '@/lib/db'
import { PAYABLE_SALE_TYPES } from '@/lib/accounting-auto'
import { PURCHASE_INVOICE_TYPES } from '@/lib/firm-dashboard'
import { buildAgedBalance, invoiceNumberFromPaymentEntry, type AgedDocInput } from '@/lib/aged-balance'
import { excludeOpeningEntries } from '@/lib/opening-entries'

const DAY = 86_400_000
const n = (v: unknown) => Number(v ?? 0) || 0
const r3 = (x: number) => Math.round(x * 1000) / 1000
const EXCLUDED_SALE_STATUSES = ['DRAFT', 'CANCELLED', 'REJECTED'] as const

export type AgedKind = 'clients' | 'suppliers'

export async function getAgedBalance(tenantId: string, kind: AgedKind, asOf: Date, opts: { supplierTermDays?: number } = {}) {
  const asOfEnd = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate()) + 86_399_999)
  const docs: AgedDocInput[] = []
  const notes: string[] = []

  if (kind === 'clients') {
    const [invoices, credits] = await Promise.all([
      prisma.invoice.findMany({
        where: { tenantId, type: { in: PAYABLE_SALE_TYPES }, status: { notIn: [...EXCLUDED_SALE_STATUSES] }, date: { lte: asOfEnd } },
        select: { id: true, number: true, date: true, dueDate: true, status: true, totalTTC: true, amountSettled: true, clientId: true, client: { select: { name: true } } },
        take: 20000,
      }),
      prisma.invoice.findMany({
        where: { tenantId, type: 'CREDIT_NOTE', status: { notIn: [...EXCLUDED_SALE_STATUSES] }, date: { lte: asOfEnd } },
        select: { id: true, number: true, date: true, status: true, subtotalHT: true, totalFodec: true, totalVAT: true, originalInvoiceId: true, clientId: true, client: { select: { name: true } } },
        take: 20000,
      }),
    ])
    const numbers = new Set(invoices.map(i => i.number))
    // Règlements postérieurs à la date d'arrêté (crédit 411 des écritures PAY-…)
    const later = await prisma.journalEntryLine.findMany({
      where: {
        journalEntry: { tenantId, entryNumber: { startsWith: 'PAY-' }, date: { gt: asOfEnd } },
        account: { accountNumber: { startsWith: '411' } },
      },
      select: { credit: true, debit: true, journalEntry: { select: { entryNumber: true } } },
    })
    const paidAfter = new Map<string, number>()
    for (const l of later) {
      const num = invoiceNumberFromPaymentEntry(l.journalEntry.entryNumber, numbers)
      if (num) paidAfter.set(num, (paidAfter.get(num) ?? 0) + n(l.credit) - n(l.debit))
    }
    const creditedBy = new Map<string, number>()
    for (const c of credits) {
      const amount = n(c.subtotalHT) + n(c.totalFodec) + n(c.totalVAT)
      if (c.originalInvoiceId) creditedBy.set(c.originalInvoiceId, (creditedBy.get(c.originalInvoiceId) ?? 0) + amount)
      else if (c.status !== 'PAID') {
        docs.push({ partyId: c.clientId, partyName: c.client?.name || '—', documentId: c.id, number: c.number, date: c.date, dueDate: c.date, amount: -r3(amount) })
      }
    }
    for (const i of invoices) {
      const ttc = n(i.totalTTC)
      const settledNow = n(i.amountSettled) || (i.status === 'PAID' ? ttc : 0)
      const settledAtDate = Math.max(0, settledNow - (paidAfter.get(i.number) ?? 0))
      const rest = r3(ttc - settledAtDate - (creditedBy.get(i.id) ?? 0))
      if (rest <= 0.0005) continue
      docs.push({ partyId: i.clientId, partyName: i.client?.name || '—', documentId: i.id, number: i.number, date: i.date, dueDate: i.dueDate, amount: rest })
    }
  } else {
    const term = opts.supplierTermDays ?? 30
    const purchases = await prisma.purchaseOrder.findMany({
      where: { tenantId, type: { in: PURCHASE_INVOICE_TYPES }, date: { lte: asOfEnd }, status: { in: ['VALIDATED', 'PAID'] } },
      select: { id: true, number: true, supplierRef: true, date: true, expectedDate: true, status: true, total: true, updatedAt: true, supplierId: true, supplier: { select: { name: true } } },
      take: 20000,
    })
    let approx = 0
    for (const p of purchases) {
      if (p.status === 'PAID') {
        if (p.updatedAt <= asOfEnd) continue
        approx++
      }
      const amount = r3(n(p.total))
      if (amount <= 0) continue
      docs.push({
        partyId: p.supplierId ?? 'sans-fournisseur',
        partyName: p.supplier?.name || '—',
        documentId: p.id,
        number: p.supplierRef ? `${p.number} (${p.supplierRef})` : p.number,
        date: p.date,
        dueDate: p.expectedDate ?? new Date(new Date(p.date).getTime() + term * DAY),
        amount,
      })
    }
    if (approx) notes.push(`${approx} facture(s) payée(s) après la date d'arrêté : date de paiement estimée (dernière modification)`)
  }

  const prefix = kind === 'clients' ? '411' : '401'
  const ledger = await prisma.journalEntryLine.aggregate({
    where: { account: { tenantId, accountNumber: { startsWith: prefix } }, journalEntry: { tenantId, isPosted: true, date: { lte: asOfEnd }, AND: [excludeOpeningEntries()] } },
    _sum: { debit: true, credit: true },
  })
  const d = n(ledger._sum.debit), c = n(ledger._sum.credit)
  const ledgerBalance = r3(kind === 'clients' ? d - c : c - d)

  const result = buildAgedBalance(docs, asOf)
  return {
    kind,
    ...result,
    ledger: { accountPrefix: prefix, balance: ledgerBalance, difference: r3(result.totals.total - ledgerBalance) },
    notes,
  }
}
