/**
 * Tableau de bord facturation : bloc « À faire » (factures non soldées, factures fournisseur à régler,
 * devis en attente de réponse, brouillons) et Top 5 clients de la période.
 */
import { prisma } from '@/lib/db'
import { computeBillingTodo, topClients, type SaleRow } from '@/lib/commercial/billing-dashboard'

export interface DashboardPeriod { year?: number | null; month?: number | null }

function periodRange(p: DashboardPeriod): { gte: Date; lt: Date } | null {
  if (!p.year) return null
  if (p.month) return { gte: new Date(Date.UTC(p.year, p.month - 1, 1)), lt: new Date(Date.UTC(p.year, p.month, 1)) }
  return { gte: new Date(Date.UTC(p.year, 0, 1)), lt: new Date(Date.UTC(p.year + 1, 0, 1)) }
}

export async function getBillingDashboard(tenantId: string, period: DashboardPeriod = {}) {
  const now = new Date()
  const [sales, purchases, supplierQuoteDrafts] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        tenantId,
        OR: [
          { status: { notIn: ['PAID', 'CANCELLED', 'REJECTED'] } },
          // pour le Top clients : documents payés de la période aussi
          ...(periodRange(period) ? [{ date: periodRange(period)! }] : [{ status: 'PAID' as const }]),
        ],
      },
      select: {
        id: true, number: true, type: true, status: true, date: true, dueDate: true,
        subtotalHT: true, totalTTC: true, amountSettled: true, clientId: true,
        client: { select: { name: true } },
      },
      orderBy: { date: 'desc' },
      take: 5000,
    }),
    prisma.purchaseOrder.findMany({
      where: { tenantId, status: { notIn: ['PAID', 'CANCELLED'] } },
      select: { id: true, number: true, type: true, status: true, total: true, date: true, supplier: { select: { name: true } } },
      take: 2000,
    }),
    // Table additive : absente tant que la migration n'est pas jouée → bloc sans devis fournisseur
    prisma.supplierQuote.findMany({
      where: { tenantId, status: 'DRAFT' },
      select: { id: true, number: true, total: true, date: true, supplier: { select: { name: true } } },
      take: 500,
    }).catch(() => []),
  ])

  const rows: Array<SaleRow & { subtotalHT: unknown }> = sales.map(s => ({
    id: s.id, number: s.number, type: s.type, status: s.status, date: s.date, dueDate: s.dueDate,
    subtotalHT: s.subtotalHT, totalTTC: s.totalTTC, amountSettled: s.amountSettled,
    clientId: s.clientId, clientName: s.client?.name ?? null,
  }))

  const todo = computeBillingTodo(
    rows,
    purchases.map(p => ({ id: p.id, number: p.number, type: p.type, status: p.status, total: p.total, date: p.date, supplierName: p.supplier?.name ?? null })),
    { now, supplierQuoteDrafts: supplierQuoteDrafts.map(q => ({ id: q.id, number: q.number, total: q.total, date: q.date, supplierName: q.supplier?.name ?? null })) },
  )

  const range = periodRange(period)
  const inPeriod = range ? rows.filter(r => { const d = new Date(r.date as Date); return d >= range.gte && d < range.lt }) : rows
  return { todo, topClients: topClients(inPeriod, 5), period: { year: period.year ?? null, month: period.month ?? null }, generatedAt: now.toISOString() }
}
