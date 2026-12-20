/**
 * Export FEC sur une période : écritures VALIDÉES (option : brouillons inclus), toutes ou d'un journal.
 * Les à-nouveaux générés sont inclus quand ils tombent dans la période (ouverture d'exercice), comme le veut le FEC.
 */
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { buildFec, fecFileName } from '@/lib/fec'

export const FEC_MAX_ENTRIES = 50_000

export async function exportFec(tenantId: string, params: { start: Date; end: Date; journalId?: string | null; includeDrafts?: boolean }) {
  if (params.end < params.start) throw new BusinessError('La date de fin doit suivre la date de début', 400)
  const end = new Date(Date.UTC(params.end.getUTCFullYear(), params.end.getUTCMonth(), params.end.getUTCDate()) + 86_399_999)
  const where = {
    tenantId,
    date: { gte: params.start, lte: end },
    ...(params.includeDrafts ? {} : { isPosted: true }),
    ...(params.journalId ? { journalId: params.journalId } : {}),
  }
  const count = await prisma.journalEntry.count({ where })
  if (count > FEC_MAX_ENTRIES) throw new BusinessError(`Trop d'écritures (${count}) : réduisez la période (maximum ${FEC_MAX_ENTRIES})`, 413)
  const [tenant, entries] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { matriculeFiscal: true } }),
    prisma.journalEntry.findMany({
      where,
      orderBy: [{ date: 'asc' }, { entryNumber: 'asc' }],
      select: {
        entryNumber: true, date: true, description: true, reference: true, isPosted: true, updatedAt: true,
        journal: { select: { code: true, name: true } },
        lines: { select: { debit: true, credit: true, description: true, account: { select: { accountNumber: true, name: true } } } },
      },
    }),
  ])
  const fec = buildFec(entries.map(e => ({
    ...e,
    // Pas de date de validation stockée : la dernière modification d'une écriture validée en tient lieu
    validatedAt: e.isPosted ? e.updatedAt : null,
    lines: e.lines.map(l => ({ ...l, debit: Number(l.debit), credit: Number(l.credit) })),
  })))
  return { ...fec, fileName: fecFileName(tenant?.matriculeFiscal, params.end) }
}
