/**
 * Données de la trésorerie prévisionnelle (90 jours) : trésorerie d'ouverture (comptes 53 à 58),
 * créances clients ouvertes, factures fournisseurs non payées, dernier mois de paie et TVA du mois précédent.
 * Chaque source n'est lue que si le module correspondant est souscrit.
 */
import { prisma } from '@/lib/db'
import { buildForecast, type PayrollBasis } from '@/lib/cash-forecast'
import { UNPAID_SALES_STATUSES } from '@/lib/anomalies'
import { PURCHASE_INVOICE_TYPES } from '@/lib/firm-dashboard'
import { vatDeadline } from '@/lib/executive'
import { excludeOpeningEntries } from '@/lib/opening-entries'
import { getVATDeclaration } from '@/services/accounting'
import type { ModuleKey } from '@/lib/module-access'

const DAY = 86_400_000
const CASH = ['53', '54', '55', '56', '57', '58']

export async function getCashForecast(tenantId: string, enabled: ModuleKey[], opts: { now?: Date; horizonDays?: number; supplierTermDays?: number } = {}) {
  const now = opts.now ?? new Date()
  const has = (m: ModuleKey) => enabled.includes(m)
  const supplierTerm = opts.supplierTermDays ?? 30

  const [cashLines, invoices, purchases] = await Promise.all([
    has('accounting')
      ? prisma.journalEntryLine.findMany({
          where: { journalEntry: { tenantId, isPosted: true, AND: [excludeOpeningEntries()] }, account: { OR: CASH.map(p => ({ accountNumber: { startsWith: p } })) } },
          select: { debit: true, credit: true },
        })
      : Promise.resolve([] as { debit: unknown; credit: unknown }[]),
    has('commercial')
      ? prisma.invoice.findMany({
          where: { tenantId, type: 'INVOICE', status: { in: UNPAID_SALES_STATUSES as never } },
          select: { number: true, totalTTC: true, amountSettled: true, dueDate: true, date: true, client: { select: { name: true } } },
        })
      : Promise.resolve([]),
    has('commercial') || has('stock') || has('accounting')
      ? prisma.purchaseOrder.findMany({
          where: { tenantId, type: { in: PURCHASE_INVOICE_TYPES }, status: { notIn: ['DRAFT', 'PAID', 'CANCELLED'] } },
          select: { number: true, total: true, date: true, expectedDate: true, supplier: { select: { name: true } } },
        })
      : Promise.resolve([]),
  ])

  let payroll: PayrollBasis | null = null
  let payrollMonth: { month: number; year: number } | null = null
  if (has('hr')) {
    const last = await prisma.paySlip.findFirst({ where: { tenantId, statut: { not: 'CANCELLED' } }, orderBy: [{ annee: 'desc' }, { mois: 'desc' }], select: { mois: true, annee: true } })
    if (last) {
      const slips = await prisma.paySlip.findMany({
        where: { tenantId, annee: last.annee, mois: last.mois, statut: { not: 'CANCELLED' } },
        select: { netAPayer: true, irpp: true, css: true, cnssSalaire: true, cnssPatronal: true },
      })
      const sum = (f: (s: typeof slips[number]) => unknown) => slips.reduce((t, s) => t + Number(f(s) ?? 0), 0)
      payroll = { net: sum(s => s.netAPayer), withholding: sum(s => s.irpp) + sum(s => s.css), cnss: sum(s => s.cnssSalaire) + sum(s => s.cnssPatronal) }
      payrollMonth = { month: last.mois, year: last.annee }
    }
  }

  let vat: { amount: number; dueDate: Date; month: number; year: number } | null = null
  if (has('commercial') || has('accounting')) {
    const d = vatDeadline(now)
    if (d.daysLeft >= 0) {
      try {
        const decl = await getVATDeclaration(d.month, d.year, tenantId)
        if (decl.totalToPay > 0) vat = { amount: decl.totalToPay, dueDate: d.deadline, month: d.month, year: d.year }
      } catch (e) { console.warn('[cash-forecast] TVA non calculée', (e as Error)?.message) }
    }
  }

  const opening = cashLines.reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0)
  const forecast = buildForecast({
    now,
    horizonDays: opts.horizonDays ?? 90,
    opening,
    receivables: invoices.map(i => ({
      label: `${i.number} · ${i.client?.name ?? '—'}`,
      amount: Math.max(0, Number(i.totalTTC) - Number(i.amountSettled ?? 0)),
      dueDate: i.dueDate,
    })),
    payables: purchases.map(p => ({
      label: `${p.number} · ${p.supplier?.name ?? '—'}`,
      amount: Number(p.total),
      dueDate: p.expectedDate ?? new Date(new Date(p.date).getTime() + supplierTerm * DAY),
    })),
    payroll,
    vat,
  })

  return {
    ...forecast,
    sources: {
      openingFromAccounting: has('accounting'),
      receivables: invoices.length,
      payables: purchases.length,
      payrollMonth,
      vat: vat ? { month: vat.month, year: vat.year } : null,
      supplierTermDays: supplierTerm,
    },
  }
}
