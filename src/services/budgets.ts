/**
 * Budgets par exercice et comparaison budget / réel (écritures validées).
 * Tables : AccountingBudget, AccountingBudgetLine (migration 20261218100000_accounting_triodax_parity.sql).
 */
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { withAccountingPlusTables } from '@/lib/accounting-plus-errors'
import {
  BUDGET_GRANULARITIES, compareBudget, denormalizeBudgetRows, normalizeBudgetLines,
  type BudgetCompareMode, type BudgetGranularity, type BudgetRow,
} from '@/lib/budgets'
import { excludeOpeningEntries } from '@/lib/opening-entries'

const amount = z.preprocess(v => (v === '' || v == null ? 0 : v), z.coerce.number().finite())

export const budgetSchema = z.object({
  periodId: z.string().min(1, 'exercice requis'),
  name: z.string().trim().min(1, 'nom requis').max(120),
  granularity: z.enum(BUDGET_GRANULARITIES).default('ANNUAL'),
  notes: z.preprocess(v => (typeof v === 'string' && !v.trim() ? null : v), z.string().max(1000).nullable().optional()),
  lines: z.array(z.object({
    accountPrefix: z.string().trim().min(1, 'compte requis').max(10),
    label: z.preprocess(v => (typeof v === 'string' && !v.trim() ? null : v), z.string().max(200).nullable().optional()),
    annual: amount.optional(),
    months: z.array(amount).max(12).optional(),
  })).max(300),
})
export type BudgetData = z.infer<typeof budgetSchema>

const toRows = (lines: { accountPrefix: string; label: string | null; month: number; amount: unknown }[]): BudgetRow[] =>
  lines.map(l => ({ accountPrefix: l.accountPrefix, label: l.label, month: l.month, amount: Number(l.amount) }))

export function listBudgets(tenantId: string) {
  return withAccountingPlusTables(async () => {
    const rows = await prisma.accountingBudget.findMany({
      where: { tenantId },
      include: { period: { select: { id: true, name: true, startDate: true, endDate: true, isClosed: true } }, lines: { select: { accountPrefix: true, month: true, amount: true } } },
      orderBy: [{ period: { startDate: 'desc' } }, { name: 'asc' }],
    })
    return rows.map(({ lines, ...b }) => ({
      ...b,
      accountCount: new Set(lines.map(l => l.accountPrefix)).size,
      total: Math.round(lines.reduce((s, l) => s + Number(l.amount), 0) * 1000) / 1000,
    }))
  })
}

export function getBudget(tenantId: string, id: string) {
  return withAccountingPlusTables(async () => {
    const b = await prisma.accountingBudget.findFirst({
      where: { id, tenantId },
      include: { period: { select: { id: true, name: true, startDate: true, endDate: true, isClosed: true } }, lines: true },
    })
    if (!b) throw new BusinessError('Budget introuvable', 404)
    const { lines, ...rest } = b
    return { ...rest, lines: denormalizeBudgetRows(b.granularity as BudgetGranularity, toRows(lines)) }
  })
}

async function prepare(tenantId: string, data: BudgetData) {
  const period = await prisma.accountingPeriod.findFirst({ where: { id: data.periodId, tenantId }, select: { id: true } })
  if (!period) throw new BusinessError('Exercice introuvable', 404)
  const { rows, error } = normalizeBudgetLines(data.granularity, data.lines)
  if (error) throw new BusinessError(error, 400, { field: 'lines' })
  return rows
}

function conflict(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BusinessError('Un budget porte déjà ce nom pour cet exercice', 409)
  throw e
}

export function createBudget(tenantId: string, data: BudgetData) {
  return withAccountingPlusTables(async () => {
    const rows = await prepare(tenantId, data)
    try {
      return await prisma.accountingBudget.create({
        data: { tenantId, periodId: data.periodId, name: data.name, granularity: data.granularity, notes: data.notes ?? null, lines: { create: rows } },
        select: { id: true },
      })
    } catch (e) { return conflict(e) }
  })
}

export function updateBudget(tenantId: string, id: string, data: BudgetData) {
  return withAccountingPlusTables(async () => {
    const existing = await prisma.accountingBudget.findFirst({ where: { id, tenantId }, select: { id: true } })
    if (!existing) throw new BusinessError('Budget introuvable', 404)
    const rows = await prepare(tenantId, data)
    try {
      return await prisma.$transaction(async tx => {
        await tx.accountingBudgetLine.deleteMany({ where: { budgetId: id } })
        return tx.accountingBudget.update({
          where: { id },
          data: { periodId: data.periodId, name: data.name, granularity: data.granularity, notes: data.notes ?? null, lines: { create: rows } },
          select: { id: true },
        })
      })
    } catch (e) { return conflict(e) }
  })
}

export function deleteBudget(tenantId: string, id: string) {
  return withAccountingPlusTables(async () => {
    const res = await prisma.accountingBudget.deleteMany({ where: { id, tenantId } })
    if (res.count !== 1) throw new BusinessError('Budget introuvable', 404)
    return { deleted: true }
  })
}

/** Budget vs réel : écritures validées de l'exercice, hors clôture (CLOTURE:) et hors à-nouveaux. */
export function getBudgetComparison(tenantId: string, id: string, opts: { mode?: BudgetCompareMode; month?: number | null } = {}) {
  return withAccountingPlusTables(async () => {
    const b = await prisma.accountingBudget.findFirst({ where: { id, tenantId }, include: { period: true, lines: true } })
    if (!b) throw new BusinessError('Budget introuvable', 404)
    const prefixes = [...new Set(b.lines.map(l => l.accountPrefix))]
    const end = new Date(b.period.endDate.getTime() + 86_399_999)
    const actual = prefixes.length
      ? await prisma.journalEntryLine.findMany({
          where: {
            journalEntry: {
              tenantId, isPosted: true, date: { gte: b.period.startDate, lte: end },
              AND: [excludeOpeningEntries(), { OR: [{ reference: null }, { NOT: { reference: { startsWith: 'CLOTURE:' } } }] }],
            },
            account: { tenantId, OR: prefixes.map(p => ({ accountNumber: { startsWith: p } })) },
          },
          select: { debit: true, credit: true, account: { select: { accountNumber: true } }, journalEntry: { select: { date: true } } },
        })
      : []
    const comparison = compareBudget(
      { granularity: b.granularity as BudgetGranularity, rows: toRows(b.lines) },
      actual.map(l => ({ accountNumber: l.account.accountNumber, date: l.journalEntry.date, debit: Number(l.debit), credit: Number(l.credit) })),
      { periodStart: b.period.startDate, mode: opts.mode, month: opts.month },
    )
    return {
      budget: { id: b.id, name: b.name, granularity: b.granularity, notes: b.notes },
      period: { id: b.period.id, name: b.period.name, startDate: b.period.startDate, endDate: b.period.endDate, isClosed: b.period.isClosed },
      ...comparison,
    }
  })
}
