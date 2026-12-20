/**
 * Bons de sortie (BS) : sortie de stock sans facture (don, casse, usage interne, perte, échantillon).
 * Le stock est mouvementé UNIQUEMENT via services/stock#applyMovementTx (EXIT, sourceType STOCK_EXIT),
 * dans la transaction qui attribue le numéro légal BS. Contrôle de disponibilité selon le paramètre
 * « stock négatif autorisé » du module stock. L'annulation réintègre les quantités (ENTRY au même coût).
 */
import { z } from 'zod'
import { StockMovementType } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { assertAllBelongToTenant } from '@/lib/tenant-scope'
import { nextDocumentNumberTx } from '@/lib/document-numbering'
import { applyMovementTx, getStockSettings } from '@/services/stock'
import { resolveDeliveryWarehouseTx } from '@/services/delivery-notes'
import { getNumberFormat } from '@/services/document-settings'
import { STOCK_EXIT_REASONS, STOCK_EXIT_REASON_FR, aggregateExitLines, exitTotalCost, type StockExitReason } from '@/lib/commercial/stock-exit'

export const createStockExitSchema = z.object({
  warehouseId: z.string().trim().max(64).optional().nullable(),
  reason: z.enum(STOCK_EXIT_REASONS),
  reasonDetail: z.string().trim().max(300).optional().nullable(),
  beneficiary: z.string().trim().max(200).optional().nullable(),
  date: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  items: z.array(z.object({
    productId: z.string().trim().min(1, 'article requis').max(64),
    description: z.string().trim().max(300).optional().nullable(),
    quantity: z.coerce.number().positive('quantité doit être positive'),
  })).min(1, 'au moins un article requis').max(500),
}).superRefine((d, ctx) => {
  if (d.reason === 'OTHER' && !d.reasonDetail?.trim()) {
    ctx.addIssue({ code: 'custom', path: ['reasonDetail'], message: 'précisez le motif' })
  }
})
export type CreateStockExitData = z.infer<typeof createStockExitSchema>

const include = { items: true } as const

export async function listStockExits(tenantId: string, opts: { from?: Date | null; to?: Date | null } = {}) {
  const exits = await prisma.stockExit.findMany({
    where: {
      tenantId,
      ...(opts.from || opts.to ? { date: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lte: opts.to } : {}) } } : {}),
    },
    include,
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: 500,
  })
  return decorate(tenantId, exits)
}

/** Noms des articles et du dépôt (pas de relation Prisma : tables additives). */
async function decorate<T extends { warehouseId: string | null; items: Array<{ productId: string }> }>(tenantId: string, exits: T[]) {
  const productIds = [...new Set(exits.flatMap(e => e.items.map(i => i.productId)))]
  const warehouseIds = [...new Set(exits.map(e => e.warehouseId).filter((v): v is string => !!v))]
  const [products, warehouses] = await Promise.all([
    productIds.length ? prisma.product.findMany({ where: { tenantId, id: { in: productIds } }, select: { id: true, code: true, name: true } }) : [],
    warehouseIds.length ? prisma.warehouse.findMany({ where: { tenantId, id: { in: warehouseIds } }, select: { id: true, code: true, name: true } }) : [],
  ])
  const p = new Map(products.map(x => [x.id, x]))
  const w = new Map(warehouses.map(x => [x.id, x]))
  return exits.map(e => ({
    ...e,
    warehouse: e.warehouseId ? w.get(e.warehouseId) ?? null : null,
    items: e.items.map(i => ({ ...i, product: p.get(i.productId) ?? null })),
  }))
}

export async function getStockExit(id: string, tenantId: string) {
  const e = await prisma.stockExit.findFirst({ where: { id, tenantId }, include })
  if (!e) throw new BusinessError('Bon de sortie introuvable', 404)
  return (await decorate(tenantId, [e]))[0]
}

export async function createStockExit(tenantId: string, data: CreateStockExitData, userId?: string | null) {
  await assertAllBelongToTenant('product', data.items.map(i => i.productId), tenantId)
  const date = data.date ? new Date(data.date) : new Date()
  if (Number.isNaN(date.getTime())) throw new BusinessError('Date invalide', 400, { field: 'date' })
  const reason = data.reason as StockExitReason
  const format = await getNumberFormat(tenantId)

  return prisma.$transaction(async (tx) => {
    const wh = await resolveDeliveryWarehouseTx(tx, tenantId, data.warehouseId)
    if (!wh.stockEnabled) throw new BusinessError('Module stock non activé : un bon de sortie mouvemente le stock', 409, { code: 'STOCK_DISABLED' })
    const settings = await getStockSettings(tenantId, tx)
    const number = await nextDocumentNumberTx(tx, tenantId, 'STOCK_EXIT', date, { format })
    const label = STOCK_EXIT_REASON_FR[reason]

    const exit = await tx.stockExit.create({
      data: {
        tenantId,
        number,
        warehouseId: wh.warehouseId,
        reason,
        reasonDetail: data.reasonDetail || null,
        beneficiary: data.beneficiary || null,
        status: 'VALIDATED',
        date,
        notes: data.notes || null,
        createdById: userId ?? null,
      },
    })

    // Un mouvement par article (quantités regroupées), ordre stable → pas d'interblocage
    const costs = new Map<string, number>()
    for (const line of aggregateExitLines(data.items)) {
      const mv = await applyMovementTx(tx, {
        tenantId,
        productId: line.productId,
        warehouseId: wh.warehouseId,
        type: StockMovementType.EXIT,
        quantity: line.quantity,
        reference: number,
        reason,
        notes: `Bon de sortie ${number} — ${label}${data.reasonDetail ? ` : ${data.reasonDetail}` : ''}`.slice(0, 500),
        sourceType: 'STOCK_EXIT',
        sourceId: exit.id,
        createdById: userId ?? null,
        allowNegative: settings.allowNegativeStock,
      })
      costs.set(line.productId, Number(mv.unitPrice ?? 0))
    }

    const items = data.items.map(i => ({
      exitId: exit.id,
      productId: i.productId,
      description: i.description || null,
      quantity: i.quantity,
      unitCost: costs.get(i.productId) ?? 0,
    }))
    await tx.stockExitItem.createMany({ data: items })
    return tx.stockExit.update({
      where: { id: exit.id },
      data: { totalCost: exitTotalCost(items) },
      include,
    })
  })
}

/** Annulation : réintégration en stock (ENTRY au coût de sortie), statut CANCELLED. */
export async function cancelStockExit(id: string, tenantId: string, userId?: string | null) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "StockExit" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`
    const exit = await tx.stockExit.findFirst({ where: { id, tenantId }, include })
    if (!exit) throw new BusinessError('Bon de sortie introuvable', 404)
    if (exit.status === 'CANCELLED') throw new BusinessError('Bon de sortie déjà annulé', 409)
    const settings = await getStockSettings(tenantId, tx)
    const lines = aggregateExitLines(exit.items.map(i => ({ productId: i.productId, quantity: Number(i.quantity) })))
    for (const line of lines) {
      const cost = Number(exit.items.find(i => i.productId === line.productId)?.unitCost ?? 0)
      await applyMovementTx(tx, {
        tenantId,
        productId: line.productId,
        warehouseId: exit.warehouseId,
        type: StockMovementType.ENTRY,
        quantity: line.quantity,
        unitCost: cost,
        reference: exit.number,
        reason: 'CANCEL',
        notes: `Annulation du bon de sortie ${exit.number}`,
        sourceType: 'STOCK_EXIT',
        sourceId: exit.id,
        createdById: userId ?? null,
        allowNegative: settings.allowNegativeStock,
      })
    }
    return tx.stockExit.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() }, include })
  })
}
