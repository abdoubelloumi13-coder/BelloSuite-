/**
 * Paramètres de documents commerciaux (Tenant.settings.documents) : lecture / enregistrement.
 * Les autres clés de Tenant.settings (stock, einvoice, company…) sont conservées.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { DEFAULT_NUMBER_FORMAT, type NumberFormat } from '@/lib/document-numbering'
import {
  DocumentSettingsError, mergeDocumentSettings, readDocumentSettings, type DocumentSettings,
} from '@/lib/commercial/document-settings'

type Db = typeof prisma | Prisma.TransactionClient

export async function getDocumentSettings(tenantId: string, db: Db = prisma): Promise<DocumentSettings> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
  return readDocumentSettings(t?.settings)
}

/** Format de numérotation du tenant ; en cas d'erreur de lecture : format historique. */
export async function getNumberFormat(tenantId: string, db: Db = prisma): Promise<NumberFormat> {
  try {
    return (await getDocumentSettings(tenantId, db)).numberFormat
  } catch {
    return DEFAULT_NUMBER_FORMAT
  }
}

export async function saveDocumentSettings(tenantId: string, patch: Record<string, unknown>): Promise<DocumentSettings> {
  return prisma.$transaction(async (tx) => {
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
    const settings = (t?.settings && typeof t.settings === 'object' ? t.settings : {}) as Record<string, unknown>
    let next: DocumentSettings
    try {
      next = mergeDocumentSettings(readDocumentSettings(settings), patch)
    } catch (e) {
      if (e instanceof DocumentSettingsError) throw new BusinessError(e.message, 400, { field: e.field })
      throw e
    }
    await tx.tenant.update({ where: { id: tenantId }, data: { settings: { ...settings, documents: next } as unknown as Prisma.InputJsonValue } })
    return next
  })
}
