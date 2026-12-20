/**
 * Rapprochement bancaire : import des relevés, rapprochement automatique avec les écritures de banque,
 * lettrage des encaissements avec les factures clients, comptabilisation des frais et agios.
 *
 * Règles :
 *  - une même opération (date, montant, libellé) n'est importée qu'une fois, même si deux fichiers se chevauchent ;
 *  - le rapprochement automatique ne retient que les couples sans ambiguïté (voir lib/bank-statement.autoMatch) ;
 *  - le lettrage avec une facture passe le règlement par la voie habituelle (postPaymentToAccounting : écriture
 *    BQ, reste dû, statut PAID, retenue à la source subie), puis rapproche la ligne du relevé avec cette écriture.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import {
  autoMatch, suggestInvoices, suggestAccount, scoreJournalMatch, lineFingerprint, statementAmount, journalAmount, r3,
  type ParsedLine, type JournalLineRef, type StatementLineRef,
} from '@/lib/bank-statement'
import { UNPAID_SALES_STATUSES } from '@/lib/anomalies'
import { ensureAccount, ensureJournal, ensurePeriodFor, postPaymentToAccounting } from '@/services/accounting'
import { nextEntryNumber } from '@/lib/journal-entry-logic'
import { TN_ACCOUNTS } from '@/lib/tunisian-chart-of-accounts'
import { excludeOpeningEntries } from '@/lib/opening-entries'

const DAY = 86_400_000

async function getBankAccount(tenantId: string, bankAccountId: string) {
  const acc = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, tenantId }, include: { accountingAccount: { select: { id: true, accountNumber: true } } } })
  if (!acc) throw new BusinessError('Compte bancaire introuvable', 404)
  return acc
}

/** Lignes d'écriture de banque candidates : compte du compte bancaire, ou comptes 532. */
function bankLedgerWhere(tenantId: string, acc: { accountingAccountId: string | null }): Prisma.JournalEntryLineWhereInput {
  return {
    journalEntry: { tenantId, isPosted: true, AND: [excludeOpeningEntries()] },
    OR: [
      ...(acc.accountingAccountId ? [{ accountId: acc.accountingAccountId }] : []),
      { account: { accountNumber: { startsWith: TN_ACCOUNTS.BANK } } },
    ],
  }
}

async function unreconciledJournalLines(tenantId: string, acc: { accountingAccountId: string | null }, range?: { from: Date; to: Date }): Promise<JournalLineRef[]> {
  const rows = await prisma.journalEntryLine.findMany({
    where: {
      ...bankLedgerWhere(tenantId, acc),
      reconciliations: { none: {} },
      matchedStatementLine: null,
      ...(range ? { journalEntry: { tenantId, isPosted: true, date: { gte: range.from, lte: range.to }, AND: [excludeOpeningEntries()] } } : {}),
    },
    select: { id: true, debit: true, credit: true, description: true, journalEntry: { select: { date: true, entryNumber: true, reference: true, description: true } } },
    take: 3000,
  })
  return rows.map(r => ({
    id: r.id, date: r.journalEntry.date, debit: Number(r.debit), credit: Number(r.credit),
    text: [r.journalEntry.entryNumber, r.journalEntry.reference, r.journalEntry.description, r.description].filter(Boolean).join(' '),
  }))
}

async function openInvoices(tenantId: string) {
  const inv = await prisma.invoice.findMany({
    where: { tenantId, type: 'INVOICE', status: { in: UNPAID_SALES_STATUSES as never } },
    select: { id: true, number: true, totalTTC: true, amountSettled: true, client: { select: { name: true } } },
    take: 3000,
  })
  return inv.map(i => ({ id: i.id, number: i.number, clientName: i.client?.name ?? '', remaining: r3(Number(i.totalTTC) - Number(i.amountSettled ?? 0)) }))
}

function rangeAround(lines: { date: Date | string }[], marginDays = 45) {
  const ts = lines.map(l => new Date(l.date).getTime())
  return { from: new Date(Math.min(...ts) - marginDays * DAY), to: new Date(Math.max(...ts) + marginDays * DAY) }
}

async function linkLine(tx: Prisma.TransactionClient, tenantId: string, line: { id: string; statementId: string; debit: unknown; credit: unknown }, bankAccountId: string, journalLineId: string, userId?: string, notes?: string) {
  await tx.bankReconciliation.create({
    data: {
      tenantId, bankStatementId: line.statementId, bankAccountId, statementLineId: line.id, journalEntryLineId: journalLineId,
      amount: Math.abs(statementAmount(line)), matchedBy: userId ?? null, notes: notes ?? null,
    },
  })
  const upd = await tx.bankStatementLine.updateMany({ where: { id: line.id, status: { in: ['OPEN', 'UNMATCHED'] } }, data: { status: 'MATCHED', matchedEntryLineId: journalLineId } })
  if (upd.count !== 1) throw new BusinessError('Ligne déjà rapprochée', 409)
}

async function refreshStatementTotals(statementId: string) {
  const lines = await prisma.bankStatementLine.findMany({ where: { statementId }, select: { debit: true, credit: true, status: true } })
  const abs = (l: { debit: unknown; credit: unknown }) => Math.abs(statementAmount(l))
  await prisma.bankStatement.update({
    where: { id: statementId },
    data: {
      reconciledAmount: r3(lines.filter(l => l.status === 'MATCHED').reduce((s, l) => s + abs(l), 0)),
      unreconciledAmount: r3(lines.filter(l => l.status !== 'MATCHED').reduce((s, l) => s + abs(l), 0)),
    },
  })
}

// ─── Import ──────────────────────────────────────────────────────────────────

export async function importStatement(tenantId: string, bankAccountId: string, parsed: ParsedLine[], filename: string | null, userId?: string) {
  const acc = await getBankAccount(tenantId, bankAccountId)
  if (!parsed.length) throw new BusinessError('Aucune opération à importer', 400)
  if (parsed.length > 5000) throw new BusinessError('Fichier trop volumineux (5 000 opérations au plus)', 400)

  const dates = parsed.map(l => l.date.getTime())
  const minD = new Date(Math.min(...dates)), maxD = new Date(Math.max(...dates))
  const existing = await prisma.bankStatementLine.findMany({
    where: { statement: { tenantId, bankAccountId }, lineDate: { gte: new Date(minD.getTime() - DAY), lte: new Date(maxD.getTime() + DAY) } },
    select: { lineDate: true, debit: true, credit: true, label: true },
  })
  const seen = new Map<string, number>()
  for (const e of existing) { const k = lineFingerprint({ date: e.lineDate, debit: e.debit, credit: e.credit, label: e.label }); seen.set(k, (seen.get(k) ?? 0) + 1) }
  const fresh: ParsedLine[] = []
  let duplicates = 0
  for (const l of parsed) {
    const k = lineFingerprint(l)
    const c = seen.get(k) ?? 0
    if (c > 0) { seen.set(k, c - 1); duplicates++ } else fresh.push(l)
  }

  // Soldes lus sur le relevé (colonne Solde), sinon inconnus (0)
  const withBalance = parsed.filter(l => l.balance !== null)
  const lastDated = withBalance.filter(l => l.date.getTime() === Math.max(...withBalance.map(x => x.date.getTime())))
  const firstDated = withBalance.filter(l => l.date.getTime() === Math.min(...withBalance.map(x => x.date.getTime())))
  const endBalance = lastDated.length ? Number(lastDated[lastDated.length - 1].balance) : null
  const first = firstDated[0]
  const startBalance = first ? r3(Number(first.balance) - statementAmount(first)) : null

  const statementDate = new Date(Date.UTC(maxD.getUTCFullYear(), maxD.getUTCMonth(), maxD.getUTCDate(), 12))
  const statement = await prisma.bankStatement.upsert({
    where: { tenantId_bankAccountId_statementDate: { tenantId, bankAccountId, statementDate } },
    update: { importStatus: 'IMPORTED', filename, ...(endBalance !== null ? { endBalance } : {}) },
    create: {
      tenantId, bankAccountId, statementDate, filename, currency: acc.currency, importStatus: 'IMPORTED',
      startBalance: startBalance ?? 0, endBalance: endBalance ?? 0,
    },
  })
  if (fresh.length) {
    await prisma.bankStatementLine.createMany({
      data: fresh.map(l => ({
        statementId: statement.id, lineDate: l.date, label: l.label.slice(0, 500), reference: l.reference?.slice(0, 120) ?? null,
        debit: l.debit, credit: l.credit, balance: l.balance ?? 0,
      })),
    })
  }
  const auto = await runAutoMatch(tenantId, bankAccountId, userId)
  await refreshStatementTotals(statement.id)
  return { statementId: statement.id, imported: fresh.length, duplicates, autoMatched: auto.matched, endBalance }
}

// ─── Rapprochement automatique ──────────────────────────────────────────────

export async function runAutoMatch(tenantId: string, bankAccountId: string, userId?: string) {
  const acc = await getBankAccount(tenantId, bankAccountId)
  const open = await prisma.bankStatementLine.findMany({
    where: { statement: { tenantId, bankAccountId }, status: 'OPEN' },
    select: { id: true, statementId: true, lineDate: true, label: true, reference: true, debit: true, credit: true },
    take: 3000,
  })
  if (!open.length) return { matched: 0 }
  const refs: StatementLineRef[] = open.map(l => ({ id: l.id, date: l.lineDate, label: l.label, reference: l.reference, debit: Number(l.debit), credit: Number(l.credit) }))
  const journal = await unreconciledJournalLines(tenantId, acc, rangeAround(refs))
  const pairs = autoMatch(refs, journal)
  let matched = 0
  const touched = new Set<string>()
  for (const p of pairs) {
    const line = open.find(l => l.id === p.statementLineId)!
    try {
      await prisma.$transaction(tx => linkLine(tx, tenantId, line, bankAccountId, p.journalLineId, userId, `Automatique (score ${p.score})`))
      matched++
      touched.add(line.statementId)
    } catch (e) {
      // une écriture déjà prise entre-temps (rapprochement simultané) : on passe
      if (!(e instanceof BusinessError) && !(e instanceof Prisma.PrismaClientKnownRequestError)) throw e
    }
  }
  for (const s of touched) await refreshStatementTotals(s)
  return { matched }
}

// ─── Vue de travail ─────────────────────────────────────────────────────────

export async function getReconciliationWorkspace(tenantId: string, bankAccountId: string) {
  const acc = await getBankAccount(tenantId, bankAccountId)
  const [open, ignored, matched, lastStatement, bookAgg] = await Promise.all([
    prisma.bankStatementLine.findMany({
      where: { statement: { tenantId, bankAccountId }, status: 'OPEN' },
      select: { id: true, lineDate: true, label: true, reference: true, debit: true, credit: true },
      orderBy: { lineDate: 'asc' }, take: 500,
    }),
    prisma.bankStatementLine.findMany({
      where: { statement: { tenantId, bankAccountId }, status: 'UNMATCHED' },
      select: { id: true, lineDate: true, label: true, reference: true, debit: true, credit: true },
      orderBy: { lineDate: 'desc' }, take: 100,
    }),
    prisma.bankStatementLine.findMany({
      where: { statement: { tenantId, bankAccountId }, status: 'MATCHED' },
      select: { id: true, lineDate: true, label: true, debit: true, credit: true, matchedEntryLine: { select: { journalEntry: { select: { entryNumber: true, description: true, date: true } } } } },
      orderBy: { lineDate: 'desc' }, take: 50,
    }),
    prisma.bankStatement.findFirst({ where: { tenantId, bankAccountId }, orderBy: { statementDate: 'desc' }, select: { statementDate: true, endBalance: true, filename: true } }),
    acc.accountingAccountId
      ? prisma.journalEntryLine.aggregate({ where: { accountId: acc.accountingAccountId, journalEntry: { tenantId, isPosted: true, AND: [excludeOpeningEntries()] } }, _sum: { debit: true, credit: true } })
      : prisma.journalEntryLine.aggregate({ where: { account: { tenantId, accountNumber: { startsWith: TN_ACCOUNTS.BANK } }, journalEntry: { tenantId, isPosted: true, AND: [excludeOpeningEntries()] } }, _sum: { debit: true, credit: true } }),
  ])

  const refs: StatementLineRef[] = open.map(l => ({ id: l.id, date: l.lineDate, label: l.label, reference: l.reference, debit: Number(l.debit), credit: Number(l.credit) }))
  const [journal, invoices] = refs.length
    ? await Promise.all([unreconciledJournalLines(tenantId, acc, rangeAround(refs)), openInvoices(tenantId)])
    : [[], []]
  const invSugg = suggestInvoices(refs, invoices)

  const lines = refs.map(s => {
    const candidates = journal
      .map(j => ({ j, score: scoreJournalMatch(s, j) }))
      .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3)
      .map(({ j, score }) => ({ id: j.id, date: j.date, amount: journalAmount(j), text: j.text, score }))
    return {
      id: s.id, date: s.date, label: s.label, reference: s.reference ?? null, amount: statementAmount(s),
      candidates,
      invoices: invSugg.filter(x => x.statementLineId === s.id),
      account: candidates.length ? null : suggestAccount(s),
    }
  })

  return {
    bankAccount: { id: acc.id, label: acc.label, bankName: acc.bankName, accountingAccount: acc.accountingAccount?.accountNumber ?? TN_ACCOUNTS.BANK },
    lastStatement: lastStatement ? { date: lastStatement.statementDate, endBalance: Number(lastStatement.endBalance), filename: lastStatement.filename } : null,
    bookBalance: r3(Number(bookAgg._sum.debit ?? 0) - Number(bookAgg._sum.credit ?? 0)),
    open: lines,
    ignored: ignored.map(l => ({ id: l.id, date: l.lineDate, label: l.label, amount: statementAmount(l) })),
    matched: matched.map(l => ({ id: l.id, date: l.lineDate, label: l.label, amount: statementAmount(l), entry: l.matchedEntryLine?.journalEntry ?? null })),
  }
}

// ─── Actions manuelles ──────────────────────────────────────────────────────

async function getLine(tenantId: string, lineId: string) {
  const line = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, statement: { tenantId } },
    select: { id: true, statementId: true, lineDate: true, label: true, debit: true, credit: true, status: true, statement: { select: { bankAccountId: true } } },
  })
  if (!line) throw new BusinessError('Ligne de relevé introuvable', 404)
  return line
}

export async function matchLine(tenantId: string, lineId: string, journalLineId: string, userId?: string) {
  const line = await getLine(tenantId, lineId)
  if (line.status === 'MATCHED') throw new BusinessError('Cette ligne est déjà rapprochée', 409)
  const jl = await prisma.journalEntryLine.findFirst({
    where: { id: journalLineId, journalEntry: { tenantId, isPosted: true } },
    select: { id: true, debit: true, credit: true, _count: { select: { reconciliations: true } }, matchedStatementLine: { select: { id: true } } },
  })
  if (!jl) throw new BusinessError('Ligne d\u2019écriture introuvable', 404)
  if (jl._count.reconciliations || jl.matchedStatementLine) throw new BusinessError('Cette écriture est déjà rapprochée', 409)
  if (Math.abs(statementAmount(line) - journalAmount(jl)) > 0.0005) {
    throw new BusinessError(`Montants différents : relevé ${statementAmount(line).toFixed(3)} DT, écriture ${journalAmount(jl).toFixed(3)} DT`, 400)
  }
  await prisma.$transaction(tx => linkLine(tx, tenantId, line, line.statement.bankAccountId, jl.id, userId, 'Manuel'))
  await refreshStatementTotals(line.statementId)
  return { ok: true }
}

export async function unmatchLine(tenantId: string, lineId: string) {
  const line = await getLine(tenantId, lineId)
  await prisma.$transaction(async tx => {
    await tx.bankReconciliation.deleteMany({ where: { tenantId, statementLineId: line.id } })
    await tx.bankStatementLine.update({ where: { id: line.id }, data: { status: 'OPEN', matchedEntryLineId: null } })
  })
  await refreshStatementTotals(line.statementId)
  return { ok: true }
}

export async function setIgnored(tenantId: string, lineId: string, ignored: boolean) {
  const line = await getLine(tenantId, lineId)
  if (line.status === 'MATCHED') throw new BusinessError('Ligne rapprochée : annulez d\u2019abord le rapprochement', 409)
  await prisma.bankStatementLine.update({ where: { id: line.id }, data: { status: ignored ? 'UNMATCHED' : 'OPEN' } })
  return { ok: true }
}

/** Encaissement du relevé = règlement d'une facture client : écriture de règlement puis rapprochement. */
export async function settleInvoiceFromLine(tenantId: string, lineId: string, invoiceId: string, rsAmount = 0, userId?: string) {
  const line = await getLine(tenantId, lineId)
  if (line.status === 'MATCHED') throw new BusinessError('Cette ligne est déjà rapprochée', 409)
  const amount = statementAmount(line)
  if (amount <= 0) throw new BusinessError('Seul un encaissement peut régler une facture client', 400)
  const entry = await postPaymentToAccounting(invoiceId, tenantId, { method: 'BANK', amount, rsAmount: rsAmount > 0 ? r3(rsAmount) : null, date: line.lineDate.toISOString().slice(0, 10) })
  const bankLine = entry.lines.find(l => Number(l.debit) > 0 && Math.abs(Number(l.debit) - amount) <= 0.0005)
  if (!bankLine) throw new BusinessError('Écriture de règlement sans ligne de banque', 500)
  await prisma.$transaction(tx => linkLine(tx, tenantId, line, line.statement.bankAccountId, bankLine.id, userId, `Lettrage facture (${entry.entryNumber})`))
  await refreshStatementTotals(line.statementId)
  return { ok: true, entryNumber: entry.entryNumber, remaining: entry.settlement.remaining }
}

/** Opération sans pièce (frais, agios, intérêts) : écriture BQ contre le compte choisi, puis rapprochement. */
export async function postEntryFromLine(tenantId: string, lineId: string, accountNumber: string, userId?: string) {
  const acc = String(accountNumber ?? '').trim()
  if (!/^[1-7]\d{1,9}$/.test(acc) || /^5[3-8]/.test(acc)) throw new BusinessError('Compte de contrepartie invalide', 400, { field: 'accountNumber' })
  const line = await getLine(tenantId, lineId)
  if (line.status === 'MATCHED') throw new BusinessError('Cette ligne est déjà rapprochée', 409)
  const bank = await getBankAccount(tenantId, line.statement.bankAccountId)
  const amount = statementAmount(line)
  const abs = Math.abs(amount)
  const result = await prisma.$transaction(async tx => {
    const journal = await ensureJournal(tx, tenantId, 'BQ')
    const period = await ensurePeriodFor(tx, tenantId, line.lineDate)
    const bankAcc = bank.accountingAccountId ? { id: bank.accountingAccountId } : await ensureAccount(tx, tenantId, TN_ACCOUNTS.BANK)
    const counter = await ensureAccount(tx, tenantId, acc)
    const year = line.lineDate.getFullYear()
    const existing = await tx.journalEntry.findMany({ where: { tenantId, entryNumber: { startsWith: `BQ-${year}-` } }, select: { entryNumber: true } })
    const entry = await tx.journalEntry.create({
      data: {
        tenantId, journalId: journal.id, periodId: period.id, date: line.lineDate, isPosted: true,
        entryNumber: nextEntryNumber('BQ', year, existing.map(e => e.entryNumber)),
        reference: `RELEVE:${line.id}`,
        description: line.label.slice(0, 250),
        lines: {
          create: [
            { accountId: bankAcc.id, debit: amount > 0 ? abs : 0, credit: amount < 0 ? abs : 0, description: line.label.slice(0, 250) },
            { accountId: counter.id, debit: amount < 0 ? abs : 0, credit: amount > 0 ? abs : 0, description: line.label.slice(0, 250) },
          ],
        },
      },
      include: { lines: true },
    })
    const bl = entry.lines.find(l => l.accountId === bankAcc.id)!
    await linkLine(tx, tenantId, line, bank.id, bl.id, userId, `Comptabilisé en ${acc}`)
    return entry
  })
  await refreshStatementTotals(line.statementId)
  return { ok: true, entryNumber: result.entryNumber }
}
