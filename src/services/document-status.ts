/**
 * Changement manuel du statut de suivi d'un document de vente (devis envoyé / accepté / refusé…,
 * facture envoyée). Règles : lib/commercial/document-status#resolveStatusAction.
 * Les paiements restent gérés par le règlement (invoices/[id]/pay) et l'annulation d'une facture par un avoir.
 */
import { InvoiceStatus } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { resolveStatusAction } from '@/lib/commercial/document-status'

export async function changeDocumentStatus(id: string, tenantId: string, action: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`
    const doc = await tx.invoice.findFirst({ where: { id, tenantId }, select: { id: true, type: true, status: true, number: true } })
    if (!doc) throw new BusinessError('Document introuvable', 404)
    const res = resolveStatusAction(doc.type, doc.status, action)
    if (!res.ok) throw new BusinessError(res.message, 409, { code: 'STATUS_TRANSITION_REFUSED' })
    return tx.invoice.update({
      where: { id: doc.id },
      data: { status: res.to as InvoiceStatus },
      select: { id: true, number: true, type: true, status: true },
    })
  })
}
