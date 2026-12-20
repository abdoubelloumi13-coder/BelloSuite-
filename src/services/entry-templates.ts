/**
 * Modèles de saisie (écritures types) et écritures récurrentes.
 * Tables : EntryTemplate, EntryTemplateLine, RecurringEntry, RecurringEntryRun
 * (migration 20261218100000_accounting_triodax_parity.sql — message clair si absente).
 */
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { assertAllBelongToTenant } from '@/lib/tenant-scope'
import { parseDateParam } from '@/lib/ledger'
import { validateEntryLines, nextEntryNumber, round3 } from '@/lib/journal-entry-logic'
import { withAccountingPlusTables } from '@/lib/accounting-plus-errors'
import {
  TEMPLATE_AMOUNT_TYPES, TEMPLATE_CATEGORIES, TEMPLATE_SIDES,
  expandTemplate, validateTemplateLines, type TemplateLineInput,
} from '@/lib/entry-templates'
import {
  RECURRING_FREQUENCIES, MAX_OCCURRENCES_PER_RUN, dayKey, dueOccurrences, nextDueDate, occurrenceLabel,
  recurringReference, utcDay, type RecurringFrequency,
} from '@/lib/recurring-entries'

type Db = Prisma.TransactionClient | typeof prisma

const optText = z.preprocess(v => (typeof v === 'string' && !v.trim() ? null : v), z.string().trim().max(500).nullable().optional())
const optNum = z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().finite().nullable().optional())

// ─── Schémas ────────────────────────────────────────────────────────────────

export const templateSchema = z.object({
  name: z.string().trim().min(1, 'nom requis').max(120),
  category: z.enum(TEMPLATE_CATEGORIES).default('OTHER'),
  journalId: z.string().min(1, 'journal requis'),
  description: z.string().trim().min(1, 'libellé requis').max(300),
  reference: optText,
  isActive: z.boolean().optional(),
  lines: z.array(z.object({
    accountId: z.string().min(1, 'compte requis'),
    label: optText,
    side: z.enum(TEMPLATE_SIDES),
    amountType: z.enum(TEMPLATE_AMOUNT_TYPES).default('FIXED'),
    amount: optNum,
    percent: optNum,
  })).min(2, 'au moins deux lignes').max(50),
})
export type TemplateData = z.infer<typeof templateSchema>

export const applyTemplateSchema = z.object({
  date: z.string().min(1, 'date requise'),
  baseAmount: optNum,
  description: optText,
  reference: optText,
  /** Lignes ajustées par l'utilisateur (sinon calculées depuis le modèle). */
  lines: z.array(z.object({
    accountId: z.string().min(1),
    debit: z.preprocess(v => (v === '' || v == null ? 0 : v), z.coerce.number().finite().min(0)),
    credit: z.preprocess(v => (v === '' || v == null ? 0 : v), z.coerce.number().finite().min(0)),
    description: z.string().nullable().optional(),
  })).optional(),
})
export type ApplyTemplateData = z.infer<typeof applyTemplateSchema>

const dateStr = z.string().refine(v => !!parseDateParam(v), 'date invalide')
export const recurringSchema = z.object({
  templateId: z.string().min(1, 'modèle requis'),
  name: z.string().trim().min(1, 'nom requis').max(120),
  frequency: z.enum(RECURRING_FREQUENCIES),
  startDate: dateStr,
  endDate: z.preprocess(v => (v === '' ? null : v), dateStr.nullable().optional()),
  baseAmount: optNum,
  isActive: z.boolean().optional(),
})
export type RecurringData = z.infer<typeof recurringSchema>

// ─── Brouillon d'écriture (partagé : modèle, récurrence) ─────────────────────

export interface DraftEntryInput {
  journalId: string
  date: Date
  description: string
  reference?: string | null
  lines: { accountId: string; debit: number; credit: number; description?: string | null }[]
}

/** Crée une écriture BROUILLON équilibrée dans l'exercice ouvert couvrant la date. */
export async function createDraftEntry(db: Db, tenantId: string, input: DraftEntryInput) {
  const lines = input.lines.filter(l => round3(l.debit) !== 0 || round3(l.credit) !== 0)
  const err = validateEntryLines(lines)
  if (err) throw new BusinessError(err, 400)
  const journal = await db.accountingJournal.findFirst({ where: { id: input.journalId, tenantId } })
  if (!journal) throw new BusinessError('Journal introuvable', 404)
  const period = await db.accountingPeriod.findFirst({
    where: { tenantId, startDate: { lte: input.date }, endDate: { gte: utcDay(input.date) } },
    orderBy: { startDate: 'desc' },
  })
  if (!period) throw new BusinessError(`Aucun exercice ne couvre le ${dayKey(input.date)} : créez-le dans « Exercices »`, 400)
  if (period.isClosed) throw new BusinessError(`Exercice ${period.name} clôturé : saisie impossible`, 409)
  const ids = [...new Set(lines.map(l => l.accountId))]
  const owned = await db.accountingAccount.count({ where: { tenantId, id: { in: ids } } })
  if (owned !== ids.length) throw new BusinessError('Compte introuvable', 404)

  const year = input.date.getUTCFullYear()
  const existing = await db.journalEntry.findMany({
    where: { tenantId, entryNumber: { startsWith: `${journal.code}-${year}-` } },
    select: { entryNumber: true },
  })
  return db.journalEntry.create({
    data: {
      tenantId,
      journalId: journal.id,
      periodId: period.id,
      entryNumber: nextEntryNumber(journal.code, year, existing.map(e => e.entryNumber)),
      date: input.date,
      description: input.description,
      reference: input.reference ?? null,
      isPosted: false,
      lines: {
        createMany: {
          data: lines.map(l => ({ accountId: l.accountId, debit: round3(l.debit), credit: round3(l.credit), description: l.description || null })),
        },
      },
    },
    select: { id: true, entryNumber: true, date: true, description: true },
  })
}

// ─── Modèles ────────────────────────────────────────────────────────────────

const templateInclude = {
  journal: { select: { id: true, code: true, name: true } },
  lines: { orderBy: { position: 'asc' as const }, include: { account: { select: { id: true, accountNumber: true, name: true } } } },
  _count: { select: { recurrences: true } },
}

type TemplateRow = Prisma.EntryTemplateGetPayload<{ include: typeof templateInclude }>

const serializeTemplate = (t: TemplateRow) => ({
  ...t,
  lines: t.lines.map(l => ({ ...l, amount: l.amount === null ? null : Number(l.amount), percent: l.percent === null ? null : Number(l.percent) })),
})

const toLineInput = (l: { accountId: string; label: string | null; side: string; amountType: string; amount: unknown; percent: unknown }): TemplateLineInput => ({
  accountId: l.accountId,
  label: l.label,
  side: l.side as TemplateLineInput['side'],
  amountType: l.amountType as TemplateLineInput['amountType'],
  amount: l.amount === null ? null : Number(l.amount),
  percent: l.percent === null ? null : Number(l.percent),
})

export function listTemplates(tenantId: string) {
  return withAccountingPlusTables(async () => {
    const rows = await prisma.entryTemplate.findMany({ where: { tenantId }, include: templateInclude, orderBy: [{ category: 'asc' }, { name: 'asc' }] })
    return rows.map(serializeTemplate)
  })
}

export function getTemplate(tenantId: string, id: string) {
  return withAccountingPlusTables(async () => {
    const t = await prisma.entryTemplate.findFirst({ where: { id, tenantId }, include: templateInclude })
    if (!t) throw new BusinessError('Modèle introuvable', 404)
    return serializeTemplate(t)
  })
}

async function checkTemplateRefs(tenantId: string, data: TemplateData) {
  const err = validateTemplateLines(data.lines)
  if (err) throw new BusinessError(err, 400)
  const journal = await prisma.accountingJournal.findFirst({ where: { id: data.journalId, tenantId }, select: { id: true } })
  if (!journal) throw new BusinessError('Journal introuvable', 404)
  await assertAllBelongToTenant('accountingAccount', data.lines.map(l => l.accountId), tenantId)
}

const lineData = (data: TemplateData) => data.lines.map((l, position) => ({
  position,
  accountId: l.accountId,
  label: l.label ?? null,
  side: l.side,
  amountType: l.amountType,
  amount: l.amountType === 'FIXED' ? round3(l.amount ?? 0) : null,
  percent: l.amountType === 'PERCENT' ? l.percent ?? null : null,
}))

function duplicateName(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new BusinessError('Un modèle porte déjà ce nom', 409)
  throw e
}

export function createTemplate(tenantId: string, data: TemplateData) {
  return withAccountingPlusTables(async () => {
    await checkTemplateRefs(tenantId, data)
    try {
      const t = await prisma.entryTemplate.create({
        data: {
          tenantId, name: data.name, category: data.category, journalId: data.journalId,
          description: data.description, reference: data.reference ?? null, isActive: data.isActive ?? true,
          lines: { create: lineData(data) },
        },
        include: templateInclude,
      })
      return serializeTemplate(t)
    } catch (e) { return duplicateName(e) }
  })
}

export function updateTemplate(tenantId: string, id: string, data: TemplateData) {
  return withAccountingPlusTables(async () => {
    const existing = await prisma.entryTemplate.findFirst({ where: { id, tenantId }, select: { id: true } })
    if (!existing) throw new BusinessError('Modèle introuvable', 404)
    await checkTemplateRefs(tenantId, data)
    try {
      const t = await prisma.$transaction(async tx => {
        await tx.entryTemplateLine.deleteMany({ where: { templateId: id } })
        return tx.entryTemplate.update({
          where: { id },
          data: {
            name: data.name, category: data.category, journalId: data.journalId, description: data.description,
            reference: data.reference ?? null, ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
            lines: { create: lineData(data) },
          },
          include: templateInclude,
        })
      })
      return serializeTemplate(t)
    } catch (e) { return duplicateName(e) }
  })
}

export function deleteTemplate(tenantId: string, id: string) {
  return withAccountingPlusTables(async () => {
    const t = await prisma.entryTemplate.findFirst({ where: { id, tenantId }, include: { _count: { select: { recurrences: true } } } })
    if (!t) throw new BusinessError('Modèle introuvable', 404)
    if (t._count.recurrences > 0) throw new BusinessError('Modèle utilisé par une écriture récurrente : supprimez-la d\u2019abord ou désactivez le modèle', 409)
    await prisma.entryTemplate.delete({ where: { id } })
    return { deleted: true }
  })
}

/** « Utiliser ce modèle » : crée une nouvelle écriture BROUILLON pré-remplie. */
export function applyTemplate(tenantId: string, id: string, data: ApplyTemplateData) {
  return withAccountingPlusTables(async () => {
    const t = await prisma.entryTemplate.findFirst({ where: { id, tenantId }, include: { lines: { orderBy: { position: 'asc' } } } })
    if (!t) throw new BusinessError('Modèle introuvable', 404)
    const date = parseDateParam(data.date)
    if (!date) throw new BusinessError('Date invalide', 400)
    let lines = data.lines
    if (!lines?.length) {
      const exp = expandTemplate(t.lines.map(toLineInput), { baseAmount: data.baseAmount })
      if (exp.missingBase) throw new BusinessError('Montant de base requis (le modèle contient des lignes en %)', 400, { field: 'baseAmount' })
      if (exp.negativeBalance) throw new BusinessError('La ligne « solde » serait négative : vérifiez les montants du modèle', 400)
      lines = exp.lines
    }
    return createDraftEntry(prisma, tenantId, {
      journalId: t.journalId,
      date,
      description: data.description || t.description,
      reference: data.reference ?? t.reference ?? null,
      lines,
    })
  })
}

// ─── Écritures récurrentes ──────────────────────────────────────────────────

const recurringInclude = {
  template: { select: { id: true, name: true, journal: { select: { code: true } }, lines: { select: { amountType: true } } } },
  runs: { select: { dueDate: true, journalEntryId: true }, orderBy: { dueDate: 'desc' as const }, take: 24 },
  _count: { select: { runs: true } },
}

export function listRecurring(tenantId: string, asOf: Date = new Date()) {
  return withAccountingPlusTables(async () => {
    const rows = await prisma.recurringEntry.findMany({ where: { tenantId }, include: recurringInclude, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] })
    const allRuns = await prisma.recurringEntryRun.findMany({ where: { tenantId, recurringId: { in: rows.map(r => r.id) } }, select: { recurringId: true, dueDate: true } })
    return rows.map(r => {
      const done = allRuns.filter(x => x.recurringId === r.id).map(x => dayKey(x.dueDate))
      const freq = r.frequency as RecurringFrequency
      const due = r.isActive ? dueOccurrences({ startDate: r.startDate, frequency: freq, endDate: r.endDate }, asOf, done, 5000).length : 0
      return {
        ...r,
        baseAmount: r.baseAmount === null ? null : Number(r.baseAmount),
        nextDueDate: nextDueDate({ startDate: r.startDate, frequency: freq, endDate: r.endDate }, done),
        dueCount: due,
        generatedCount: r._count.runs,
      }
    })
  })
}

async function checkRecurring(tenantId: string, data: RecurringData) {
  const t = await prisma.entryTemplate.findFirst({ where: { id: data.templateId, tenantId }, include: { lines: { select: { amountType: true } } } })
  if (!t) throw new BusinessError('Modèle introuvable', 404)
  if (t.lines.some(l => l.amountType === 'INPUT')) throw new BusinessError('Ce modèle contient des montants « à saisir » : il ne peut pas être généré automatiquement', 400, { field: 'templateId' })
  if (t.lines.some(l => l.amountType === 'PERCENT') && (data.baseAmount === null || data.baseAmount === undefined)) {
    throw new BusinessError('Montant de base requis (le modèle contient des lignes en %)', 400, { field: 'baseAmount' })
  }
  const start = parseDateParam(data.startDate)!
  const end = data.endDate ? parseDateParam(data.endDate)! : null
  if (end && end < start) throw new BusinessError('La date de fin doit suivre la date de début', 400, { field: 'endDate' })
  return { start: utcDay(start), end: end ? utcDay(end) : null }
}

export function createRecurring(tenantId: string, data: RecurringData) {
  return withAccountingPlusTables(async () => {
    const { start, end } = await checkRecurring(tenantId, data)
    return prisma.recurringEntry.create({
      data: {
        tenantId, templateId: data.templateId, name: data.name, frequency: data.frequency,
        startDate: start, endDate: end, baseAmount: data.baseAmount ?? null, isActive: data.isActive ?? true,
        nextDueDate: nextDueDate({ startDate: start, frequency: data.frequency, endDate: end }),
      },
    })
  })
}

export function updateRecurring(tenantId: string, id: string, data: RecurringData) {
  return withAccountingPlusTables(async () => {
    const r = await prisma.recurringEntry.findFirst({ where: { id, tenantId }, include: { runs: { select: { dueDate: true } } } })
    if (!r) throw new BusinessError('Écriture récurrente introuvable', 404)
    const { start, end } = await checkRecurring(tenantId, data)
    return prisma.recurringEntry.update({
      where: { id },
      data: {
        templateId: data.templateId, name: data.name, frequency: data.frequency, startDate: start, endDate: end,
        baseAmount: data.baseAmount ?? null, ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        nextDueDate: nextDueDate({ startDate: start, frequency: data.frequency, endDate: end }, r.runs.map(x => dayKey(x.dueDate))),
      },
    })
  })
}

export function setRecurringActive(tenantId: string, id: string, isActive: boolean) {
  return withAccountingPlusTables(async () => {
    const res = await prisma.recurringEntry.updateMany({ where: { id, tenantId }, data: { isActive } })
    if (res.count !== 1) throw new BusinessError('Écriture récurrente introuvable', 404)
    return { id, isActive }
  })
}

export function deleteRecurring(tenantId: string, id: string) {
  return withAccountingPlusTables(async () => {
    const res = await prisma.recurringEntry.deleteMany({ where: { id, tenantId } })
    if (res.count !== 1) throw new BusinessError('Écriture récurrente introuvable', 404)
    // Les écritures déjà générées restent (brouillons ou validées) : seule la planification disparaît.
    return { deleted: true }
  })
}

export interface GenerationReport {
  created: { recurringId: string; name: string; dueDate: string; entryId: string; entryNumber: string }[]
  skipped: number
  errors: { recurringId: string; name: string; dueDate: string; error: string }[]
}

/**
 * « Générer les échéances dues » : pour chaque récurrence active (ou celle demandée), crée en BROUILLON
 * chaque échéance ≤ `asOf` non encore générée. Idempotent : la ligne RecurringEntryRun (unique par
 * récurrence + échéance) est insérée dans la même transaction que l'écriture ; un second appel, même
 * concurrent, ne recrée rien. Une échéance dont le brouillon a été supprimé n'est pas régénérée.
 */
export function generateDueRecurring(tenantId: string, opts: { asOf?: Date; recurringId?: string } = {}) {
  return withAccountingPlusTables(async () => {
    const asOf = opts.asOf ?? new Date()
    const list = await prisma.recurringEntry.findMany({
      where: { tenantId, isActive: true, ...(opts.recurringId ? { id: opts.recurringId } : {}) },
      include: { template: { include: { lines: { orderBy: { position: 'asc' } } } }, runs: { select: { dueDate: true } } },
    })
    const report: GenerationReport = { created: [], skipped: 0, errors: [] }
    for (const r of list) {
      const freq = r.frequency as RecurringFrequency
      const done = r.runs.map(x => dayKey(x.dueDate))
      const dues = dueOccurrences({ startDate: r.startDate, frequency: freq, endDate: r.endDate }, asOf, done, MAX_OCCURRENCES_PER_RUN)
      const exp = expandTemplate(r.template.lines.map(toLineInput), { baseAmount: r.baseAmount === null ? null : Number(r.baseAmount) })
      for (const due of dues) {
        const key = dayKey(due)
        if (!exp.balanced || exp.missingBase || exp.needsInput || exp.negativeBalance) {
          report.errors.push({ recurringId: r.id, name: r.name, dueDate: key, error: exp.missingBase ? 'Montant de base manquant' : exp.needsInput ? 'Modèle avec montants à saisir' : 'Modèle déséquilibré' })
          break
        }
        try {
          const entry = await prisma.$transaction(async tx => {
            const run = await tx.recurringEntryRun.create({ data: { tenantId, recurringId: r.id, dueDate: due } })
            const e = await createDraftEntry(tx, tenantId, {
              journalId: r.template.journalId,
              date: due,
              description: occurrenceLabel(r.template.description, freq, due),
              reference: recurringReference(r.id, due),
              lines: exp.lines,
            })
            await tx.recurringEntryRun.update({ where: { id: run.id }, data: { journalEntryId: e.id } })
            return e
          })
          done.push(key)
          report.created.push({ recurringId: r.id, name: r.name, dueDate: key, entryId: entry.id, entryNumber: entry.entryNumber })
        } catch (e) {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
            const target = JSON.stringify(e.meta?.target ?? '')
            if (/recurringId|RecurringEntryRun/.test(target)) {
              report.skipped++ // échéance déjà générée (appel concurrent)
              done.push(key)
              continue
            }
            report.errors.push({ recurringId: r.id, name: r.name, dueDate: key, error: 'Numéro d\u2019écriture déjà pris (génération simultanée) : relancez la génération' })
            break
          }
          if (e instanceof BusinessError) {
            report.errors.push({ recurringId: r.id, name: r.name, dueDate: key, error: e.message })
            break // les échéances suivantes échoueraient de la même façon (exercice manquant…)
          }
          throw e
        }
      }
      await prisma.recurringEntry.update({
        where: { id: r.id },
        data: {
          nextDueDate: nextDueDate({ startDate: r.startDate, frequency: freq, endDate: r.endDate }, done),
          ...(report.created.some(c => c.recurringId === r.id) ? { lastGeneratedAt: new Date() } : {}),
        },
      })
    }
    return report
  })
}
