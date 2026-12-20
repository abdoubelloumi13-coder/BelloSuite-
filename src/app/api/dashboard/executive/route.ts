/**
 * GET /api/dashboard/executive — vue dirigeant (administrateur de l'entreprise uniquement) :
 * CA HT du mois vs mois précédent, impayés par ancienneté, trésorerie, TVA à payer et date limite,
 * alertes de stock, encaissements attendus à 30 jours. Chaque bloc n'apparaît que si le module est souscrit.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getApiContext } from '@/lib/api'
import { handleApiError } from '@/lib/errors'
import { requireTenantRole } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { loadTenantModuleState } from '@/lib/module-guard'
import { getVATDeclaration } from '@/services/accounting'
import { revenueHT, changePercent, receivables, cashBalance, vatDeadline, stockAlerts, buildAlerts } from '@/lib/executive'
import { excludeOpeningEntries } from '@/lib/opening-entries'
import { EXCLUDED_SALE_STATUSES } from '@/lib/vat-declaration'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const ctx = await getApiContext(req, new URL(req.url).searchParams.get('tenantId'))
    if (ctx instanceof NextResponse) return ctx
    const denied = requireTenantRole(ctx, ['ADMIN'])
    if (denied) return denied
    const tenantId = ctx.tenantId
    const { enabled } = await loadTenantModuleState(tenantId)
    const has = (m: string) => enabled.includes(m as never)
    const now = new Date()
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const startPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const endPrevSameDay = new Date(startPrev.getFullYear(), startPrev.getMonth(), Math.min(now.getDate(), new Date(now.getFullYear(), now.getMonth(), 0).getDate()), 23, 59, 59)

    const sales = has('commercial') || has('pos')
    const [invoices, pos, open, cashLines, products] = await Promise.all([
      has('commercial') ? prisma.invoice.findMany({ where: { tenantId, type: { in: ['INVOICE', 'CREDIT_NOTE'] }, status: { notIn: [...EXCLUDED_SALE_STATUSES] }, date: { gte: startPrev } }, select: { type: true, subtotalHT: true, date: true } }) : [],
      has('pos') ? prisma.pOSOrder.findMany({ where: { tenantId, status: { not: 'CANCELLED' }, createdAt: { gte: startPrev } }, select: { type: true, subtotalHT: true, createdAt: true } }) : [],
      has('commercial') ? prisma.invoice.findMany({ where: { tenantId, type: 'INVOICE', status: { in: ['PENDING', 'CONFIRMED', 'SENT', 'ACCEPTED'] } }, select: { totalTTC: true, amountSettled: true, dueDate: true, client: { select: { name: true } } } }) : [],
      has('accounting') ? prisma.journalEntryLine.findMany({ where: { journalEntry: { tenantId, AND: [excludeOpeningEntries()] }, account: { accountNumber: { startsWith: '5' } } }, select: { debit: true, credit: true, account: { select: { accountNumber: true } } } }) : [],
      has('stock') ? prisma.product.findMany({ where: { tenantId }, select: { name: true, currentStock: true, minStock: true } }) : [],
    ])

    const current = revenueHT(invoices, pos, startMonth, now)
    // Comparaison à date égale (du 1er au même jour du mois précédent) : un début de mois n'est pas une chute
    const previous = revenueHT(invoices, pos, startPrev, endPrevSameDay)
    const rec = has('commercial') ? receivables(open.map(i => ({ totalTTC: i.totalTTC, amountSettled: i.amountSettled, dueDate: i.dueDate, clientName: i.client?.name || '—' })), now) : null
    const cash = has('accounting') ? cashBalance(cashLines.map(l => ({ accountNumber: l.account.accountNumber, debit: l.debit, credit: l.credit }))) : null
    const stock = has('stock') ? stockAlerts(products) : null

    let vat: { month: number; year: number; deadline: Date; daysLeft: number; totalToPay: number; vatCredit: number; status: string } | null = null
    if (has('commercial') || has('accounting')) {
      const d = vatDeadline(now)
      try {
        const decl = await getVATDeclaration(d.month, d.year, tenantId)
        vat = { ...d, totalToPay: decl.totalToPay, vatCredit: decl.vatCredit, status: decl.status }
      } catch (e) { console.warn('[executive] TVA non calculée', (e as Error)?.message) }
    }

    return NextResponse.json({
      generatedAt: now,
      revenue: sales ? { ...current, previous: previous.total, change: changePercent(current.total, previous.total) } : null,
      receivables: rec, cash, vat, stock,
      alerts: buildAlerts({ vat, receivables: rec, stock, cash }),
    })
  } catch (err) {
    return handleApiError(err, 'GET dashboard executive')
  }
}
