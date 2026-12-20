/**
 * À-nouveaux : après la clôture de l'exercice N (écriture CLO qui solde les classes 6/7 vers 131 / 135),
 * génère dans l'exercice N+1 une écriture BROUILLON au journal « AN » qui reprend les soldes des classes
 * 1 à 5 à la fin de N ; le résultat (13x) est porté en 121 « Résultats reportés » (mode REPORT, défaut).
 *
 * Idempotent : une seule écriture par exercice source (référence ANOUVEAU:<id de N>). Tant qu'elle est en
 * brouillon, un nouvel appel la recalcule (mêmes numéro et date) ; une fois validée, elle n'est plus modifiée.
 * L'exercice N+1 est créé (12 mois à partir du lendemain de la clôture) s'il n'existe pas encore.
 */
import { JournalType } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { ensureAccount } from '@/services/accounting'
import { nextEntryNumber } from '@/lib/journal-entry-logic'
import { balancesByAccount } from '@/lib/financial-statements'
import {
  OPENING_JOURNAL_CODE, OPENING_JOURNAL_NAME, buildOpeningLines, excludeOpeningEntries, nextPeriodBounds, openingReference,
  type OpeningResultMode,
} from '@/lib/opening-entries'

type Db = Parameters<Parameters<typeof prisma.$transaction>[0]>[0] | typeof prisma
const endOfDay = (d: Date) => new Date(d.getTime() + 86_399_999)

async function analyse(db: Db, tenantId: string, periodId: string, mode: OpeningResultMode) {
  const period = await db.accountingPeriod.findFirst({ where: { id: periodId, tenantId } })
  if (!period) throw new BusinessError('Exercice introuvable', 404)
  const next = await db.accountingPeriod.findFirst({ where: { tenantId, startDate: { gt: period.endDate } }, orderBy: { startDate: 'asc' } })
  const rows = await db.journalEntryLine.findMany({
    where: { journalEntry: { tenantId, isPosted: true, date: { lte: endOfDay(period.endDate) }, AND: [excludeOpeningEntries()] } },
    select: { debit: true, credit: true, account: { select: { accountNumber: true, name: true } } },
  })
  const names = new Map(rows.map(r => [r.account.accountNumber, r.account.name]))
  const built = buildOpeningLines(
    balancesByAccount(rows.map(r => ({ accountNumber: r.account.accountNumber, debit: Number(r.debit), credit: Number(r.credit) }))),
    { mode },
  )
  const existing = await db.journalEntry.findFirst({
    where: { tenantId, reference: openingReference(period.id) },
    select: { id: true, entryNumber: true, isPosted: true, date: true, periodId: true },
  })
  const bounds = next ? null : nextPeriodBounds(period.endDate)

  const blockers: string[] = []
  const warnings: string[] = []
  // Codes + paramètres pour traduction côté client (le texte français reste pour l'API et les erreurs serveur)
  const issues: { kind: 'blocker' | 'warning'; code: string; params: Record<string, string> }[] = []
  const block = (code: string, params: Record<string, string>, text: string) => { blockers.push(text); issues.push({ kind: 'blocker', code, params }) }
  const warn = (code: string, params: Record<string, string>, text: string) => { warnings.push(text); issues.push({ kind: 'warning', code, params }) }
  if (!period.isClosed) block('not_closed', { period: period.name }, `Clôturez d'abord l'exercice ${period.name} (le résultat doit être porté en 131 / 135)`)
  if (next?.isClosed) block('next_closed', { period: next.name }, `L'exercice suivant ${next.name} est déjà clôturé`)
  if (existing?.isPosted) block('already_posted', { number: existing.entryNumber }, `Les à-nouveaux ${existing.entryNumber} sont déjà validés : rien à régénérer`)
  if (Math.abs(built.unclosedManagement) >= 0.001) block('management_open', { amount: built.unclosedManagement.toFixed(3) }, `Les classes 6 et 7 ne sont pas soldées (${built.unclosedManagement.toFixed(3)} TND) : vérifiez la clôture`)
  if (Math.abs(built.imbalance) >= 0.001) block('imbalance', { amount: built.imbalance.toFixed(3) }, `Soldes de bilan déséquilibrés (écart ${built.imbalance.toFixed(3)} TND)`)
  if (built.lines.length === 0) block('no_balance', {}, 'Aucun solde de bilan à reporter')
  if (next) {
    const expected = nextPeriodBounds(period.endDate).startDate
    if (next.startDate.getTime() !== expected.getTime()) warn('next_not_contiguous', { period: next.name }, `L'exercice ${next.name} ne commence pas le lendemain de la clôture`)
  } else if (bounds) {
    const overlap = await db.accountingPeriod.findFirst({ where: { tenantId, startDate: { lte: bounds.endDate }, endDate: { gte: bounds.startDate } }, select: { name: true } })
    if (overlap) block('overlap', { period: overlap.name }, `Impossible de créer l'exercice suivant : il chevaucherait ${overlap.name}`)
    else warn('will_create', { period: bounds.name, start: bounds.startDate.toISOString().slice(0, 10), end: bounds.endDate.toISOString().slice(0, 10) }, `L'exercice ${bounds.name} sera créé (${bounds.startDate.toISOString().slice(0, 10)} → ${bounds.endDate.toISOString().slice(0, 10)})`)
  }
  return { period, next, bounds, built, names, existing, blockers, warnings, issues }
}

export async function getOpeningPreview(tenantId: string, periodId: string, mode: OpeningResultMode = 'REPORT') {
  const a = await analyse(prisma, tenantId, periodId, mode)
  return {
    period: { id: a.period.id, name: a.period.name, endDate: a.period.endDate, isClosed: a.period.isClosed },
    nextPeriod: a.next ? { id: a.next.id, name: a.next.name, startDate: a.next.startDate, isClosed: a.next.isClosed } : a.bounds ? { id: null, name: a.bounds.name, startDate: a.bounds.startDate, isClosed: false } : null,
    mode,
    canGenerate: a.blockers.length === 0,
    blockers: a.blockers,
    warnings: a.warnings,
    issues: a.issues,
    existing: a.existing,
    result: a.built.result,
    totalDebit: a.built.totalDebit,
    totalCredit: a.built.totalCredit,
    lines: a.built.lines.map(l => ({ ...l, accountName: a.names.get(l.accountNumber) ?? null })),
  }
}

export async function generateOpeningEntries(tenantId: string, periodId: string, mode: OpeningResultMode = 'REPORT') {
  return prisma.$transaction(async tx => {
    // Verrou de l'exercice source : deux générations simultanées s'exécutent l'une après l'autre
    await tx.$queryRaw`SELECT id FROM "AccountingPeriod" WHERE id = ${periodId} AND "tenantId" = ${tenantId} FOR UPDATE`
    const a = await analyse(tx, tenantId, periodId, mode)
    if (a.blockers.length) throw new BusinessError(`À-nouveaux impossibles : ${a.blockers.join(' ; ')}`, 409, { code: 'OPENING_BLOCKED', blockers: a.blockers })

    const next = a.next ?? await tx.accountingPeriod.create({
      data: { tenantId, name: a.bounds!.name, startDate: a.bounds!.startDate, endDate: a.bounds!.endDate },
    })
    const journal = await tx.accountingJournal.upsert({
      where: { tenantId_code: { tenantId, code: OPENING_JOURNAL_CODE } },
      update: {},
      create: { tenantId, code: OPENING_JOURNAL_CODE, name: OPENING_JOURNAL_NAME, type: JournalType.GENERAL },
    })
    const accountIds = new Map<string, string>()
    for (const l of a.built.lines) {
      if (!accountIds.has(l.accountNumber)) accountIds.set(l.accountNumber, (await ensureAccount(tx, tenantId, l.accountNumber)).id)
    }

    let entryNumber: string
    if (a.existing) {
      entryNumber = a.existing.entryNumber
      await tx.journalEntry.delete({ where: { id: a.existing.id } }) // brouillon recalculé (lignes en cascade)
    } else {
      const year = next.startDate.getUTCFullYear()
      const taken = await tx.journalEntry.findMany({ where: { tenantId, entryNumber: { startsWith: `${OPENING_JOURNAL_CODE}-${year}-` } }, select: { entryNumber: true } })
      entryNumber = nextEntryNumber(OPENING_JOURNAL_CODE, year, taken.map(e => e.entryNumber))
    }
    const entry = await tx.journalEntry.create({
      data: {
        tenantId,
        journalId: journal.id,
        periodId: next.id,
        entryNumber,
        date: next.startDate,
        description: `À-nouveaux de l'exercice ${a.period.name}${mode === 'REPORT' && a.built.result !== 0 ? ` — résultat ${a.built.result.toFixed(3)} TND en 121` : ''}`,
        reference: openingReference(a.period.id),
        isPosted: false,
        lines: {
          createMany: {
            data: a.built.lines.map(l => ({ accountId: accountIds.get(l.accountNumber)!, debit: l.debit, credit: l.credit, description: 'À-nouveau' })),
          },
        },
      },
      select: { id: true, entryNumber: true, date: true },
    })
    return {
      generated: true,
      regenerated: !!a.existing,
      entry,
      nextPeriod: { id: next.id, name: next.name, created: !a.next },
      lineCount: a.built.lines.length,
      totalDebit: a.built.totalDebit,
      result: a.built.result,
    }
  })
}
