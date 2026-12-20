/**
 * Devis fournisseurs / demandes de prix (DF).
 * Numéro légal attribué dans la transaction (DocumentSequence, série DF) ; montants recalculés côté serveur
 * (lib/commercial/supplier-quote) ; conversion en bon de commande fournisseur via
 * services/purchase-orders#createPurchaseOrder (même chemin que la saisie manuelle). Aucun mouvement de stock.
 */
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { assertAllBelongToTenant, assertBelongsToTenant } from '@/lib/tenant-scope'
import { nextDocumentNumberTx } from '@/lib/document-numbering'
import { VAT_RATES } from '@/lib/fiscal'
import {
  canConvertSupplierQuote, canEditSupplierQuote, resolveSupplierQuoteAction, supplierQuoteTotals,
} from '@/lib/commercial/supplier-quote'
import { getNumberFormat } from '@/services/document-settings'
import { createPurchaseOrder } from '@/services/purchase-orders'

const optId = z.string().trim().max(64).optional().nullable()
const optStr = z.string().trim().max(500).optional().nullable()

export const supplierQuoteItemSchema = z.object({
  productId: optId,
  description: z.string().trim().min(1, 'description requise').max(300),
  quantity: z.coerce.number().positive('quantité doit être positive'),
  unitPrice: z.coerce.number().min(0, 'prix invalide'),
  vatRate: z.coerce.number().refine(v => VAT_RATES.includes(v), { message: `taux de TVA non autorisé (${VAT_RATES.join(', ')} %)` }).default(19),
})

export const createSupplierQuoteSchema = z.object({
  supplierId: z.string().trim().min(1, 'fournisseur requis').max(64),
  date: z.string().trim().max(40).optional().nullable(),
  validUntil: z.string().trim().max(40).optional().nullable(),
  supplierRef: optStr,
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z.array(supplierQuoteItemSchema).min(1, 'au moins un article requis').max(500),
})
export type CreateSupplierQuoteData = z.infer<typeof createSupplierQuoteSchema>

export const updateSupplierQuoteSchema = createSupplierQuoteSchema.partial().extend({
  items: z.array(supplierQuoteItemSchema).min(1, 'au moins un article requis').max(500).optional(),
})

export const supplierQuoteActionSchema = z.object({
  action: z.enum(['MARK_SENT', 'MARK_RECEIVED', 'ACCEPT', 'REJECT', 'CANCEL', 'REOPEN']),
})

export const convertSupplierQuoteSchema = z.object({
  warehouseId: optId,
  expectedDate: z.string().trim().max(40).optional().nullable(),
})

function parseDate(v: string | null | undefined, field: string): Date | null {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) throw new BusinessError('Date invalide', 400, { field })
  return d
}

const include = {
  supplier: { select: { id: true, name: true, code: true } },
  items: true,
} as const

export async function listSupplierQuotes(tenantId: string, status?: string | null) {
  return prisma.supplierQuote.findMany({
    where: { tenantId, ...(status && status !== 'ALL' ? { status } : {}) },
    include,
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
  })
}

export async function getSupplierQuote(id: string, tenantId: string) {
  const q = await prisma.supplierQuote.findFirst({ where: { id, tenantId }, include })
  if (!q) throw new BusinessError('Devis fournisseur introuvable', 404)
  return q
}

export async function createSupplierQuote(tenantId: string, data: CreateSupplierQuoteData, userId?: string | null) {
  await assertBelongsToTenant('supplier', data.supplierId, tenantId)
  await assertAllBelongToTenant('product', data.items.map(i => i.productId), tenantId)
  const totals = supplierQuoteTotals(data.items)
  const date = parseDate(data.date, 'date') ?? new Date()
  const validUntil = parseDate(data.validUntil, 'validUntil')
  const format = await getNumberFormat(tenantId)

  return prisma.$transaction(async (tx) => {
    const number = await nextDocumentNumberTx(tx, tenantId, 'SUPPLIER_QUOTE', date, { format })
    return tx.supplierQuote.create({
      data: {
        tenantId,
        number,
        supplierId: data.supplierId,
        status: 'DRAFT',
        date,
        validUntil,
        supplierRef: data.supplierRef || null,
        notes: data.notes || null,
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        total: totals.total,
        createdById: userId ?? null,
        items: {
          create: data.items.map((i, k) => ({
            productId: i.productId || null,
            description: i.description,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            vatRate: i.vatRate,
            total: totals.lines[k].total,
          })),
        },
      },
      include,
    })
  })
}

export async function updateSupplierQuote(id: string, tenantId: string, data: z.infer<typeof updateSupplierQuoteSchema>) {
  const q = await prisma.supplierQuote.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!q) throw new BusinessError('Devis fournisseur introuvable', 404)
  if (!canEditSupplierQuote(q.status)) throw new BusinessError('Devis fournisseur figé (accepté, converti, refusé ou annulé)', 409)
  if (data.supplierId) await assertBelongsToTenant('supplier', data.supplierId, tenantId)
  if (data.items) await assertAllBelongToTenant('product', data.items.map(i => i.productId), tenantId)
  const totals = data.items ? supplierQuoteTotals(data.items) : null

  return prisma.$transaction(async (tx) => {
    if (data.items && totals) {
      await tx.supplierQuoteItem.deleteMany({ where: { quoteId: id } })
      await tx.supplierQuoteItem.createMany({
        data: data.items.map((i, k) => ({
          quoteId: id, productId: i.productId || null, description: i.description,
          quantity: i.quantity, unitPrice: i.unitPrice, vatRate: i.vatRate, total: totals.lines[k].total,
        })),
      })
    }
    return tx.supplierQuote.update({
      where: { id },
      data: {
        ...(data.supplierId ? { supplierId: data.supplierId } : {}),
        ...(data.date !== undefined ? { date: parseDate(data.date, 'date') ?? new Date() } : {}),
        ...(data.validUntil !== undefined ? { validUntil: parseDate(data.validUntil, 'validUntil') } : {}),
        ...(data.supplierRef !== undefined ? { supplierRef: data.supplierRef || null } : {}),
        ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
        ...(totals ? { subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total } : {}),
      },
      include,
    })
  })
}

export async function changeSupplierQuoteStatus(id: string, tenantId: string, action: string) {
  const q = await prisma.supplierQuote.findFirst({ where: { id, tenantId }, select: { id: true, status: true } })
  if (!q) throw new BusinessError('Devis fournisseur introuvable', 404)
  const res = resolveSupplierQuoteAction(q.status, action)
  if (!res.ok) throw new BusinessError(res.message, 409, { code: 'STATUS_TRANSITION_REFUSED' })
  // Mise à jour conditionnelle : refusée si le statut a changé entre-temps (conversion concurrente)
  const upd = await prisma.supplierQuote.updateMany({ where: { id, tenantId, status: q.status }, data: { status: res.to } })
  if (upd.count === 0) throw new BusinessError('Le devis fournisseur a été modifié entre-temps, rechargez la page', 409)
  return getSupplierQuote(id, tenantId)
}

/** Suppression : brouillon uniquement (les autres s'annulent, pour garder la séquence DF continue). */
export async function deleteSupplierQuote(id: string, tenantId: string) {
  const q = await prisma.supplierQuote.findFirst({ where: { id, tenantId }, select: { status: true } })
  if (!q) throw new BusinessError('Devis fournisseur introuvable', 404)
  if (q.status !== 'DRAFT') throw new BusinessError('Seul un brouillon peut être supprimé ; annulez le devis fournisseur', 409)
  await prisma.supplierQuote.delete({ where: { id } })
  return { ok: true }
}

/**
 * Conversion en bon de commande fournisseur (brouillon) :
 * le devis est d'abord « réservé » par une mise à jour conditionnelle (aucune double conversion possible),
 * puis la commande est créée par createPurchaseOrder ; en cas d'échec, le devis retrouve son statut.
 */
export async function convertSupplierQuoteToOrder(id: string, tenantId: string, opts: z.infer<typeof convertSupplierQuoteSchema> = {}) {
  const q = await prisma.supplierQuote.findFirst({ where: { id, tenantId }, include: { items: true } })
  if (!q) throw new BusinessError('Devis fournisseur introuvable', 404)
  if (q.status === 'CONVERTED') throw new BusinessError('Devis fournisseur déjà converti', 409, { code: 'ALREADY_CONVERTED', existingId: q.convertedOrderId })
  if (!canConvertSupplierQuote(q.status)) throw new BusinessError('Devis fournisseur refusé ou annulé : conversion impossible', 409)
  if (!q.supplierId) throw new BusinessError('Fournisseur requis pour la conversion', 400, { field: 'supplierId' })
  if (opts.warehouseId) await assertBelongsToTenant('warehouse', opts.warehouseId, tenantId)

  const claimed = await prisma.supplierQuote.updateMany({
    where: { id, tenantId, status: q.status, convertedOrderId: null },
    data: { status: 'CONVERTED', convertedAt: new Date() },
  })
  if (claimed.count === 0) throw new BusinessError('Devis fournisseur déjà converti ou modifié entre-temps', 409, { code: 'ALREADY_CONVERTED' })

  try {
    const order = await createPurchaseOrder({
      tenantId,
      supplierId: q.supplierId,
      clientId: null,
      warehouseId: opts.warehouseId || null,
      linkedOrderId: null,
      number: null,
      supplierRef: q.supplierRef,
      type: 'ORDER',
      status: 'DRAFT',
      date: new Date().toISOString(),
      expectedDate: opts.expectedDate || null,
      taxAmount: Number(q.taxAmount),
      notes: [`Issu du devis fournisseur ${q.number}`, q.notes].filter(Boolean).join(' — ').slice(0, 500),
      items: q.items.map(i => ({
        productId: i.productId,
        description: i.description,
        quantity: Number(i.quantity),
        unitPrice: Number(i.unitPrice),
      })),
    })
    await prisma.supplierQuote.update({ where: { id }, data: { convertedOrderId: order.id } })
    return { quoteId: id, order }
  } catch (err) {
    await prisma.supplierQuote.update({ where: { id }, data: { status: q.status, convertedAt: null } }).catch(() => null)
    throw err
  }
}
