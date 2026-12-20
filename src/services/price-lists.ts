/**
 * Listes de prix et groupes de clients.
 * Tables additives (PriceList, PriceListItem, ClientGroup, ClientGroupMember) ; la table Client n'est pas modifiée.
 * La tarification d'un client (resolveClientPricing) est appliquée aux lignes des documents de vente
 * (prix spécifique → prix unitaire HT, remise → remise % de la ligne).
 */
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { assertAllBelongToTenant, assertBelongsToTenant } from '@/lib/tenant-scope'
import { EMPTY_PRICING, validatePriceRule, type ClientPricing } from '@/lib/commercial/price-list'

const optStr = z.string().trim().max(500).optional().nullable()
const nullableNum = z.union([z.coerce.number(), z.null()]).optional()

export const priceListItemSchema = z.object({
  productId: z.string().trim().min(1, 'article requis').max(64),
  price: nullableNum,
  discount: nullableNum,
})

export const priceListSchema = z.object({
  name: z.string().trim().min(1, 'nom requis').max(120),
  description: optStr,
  defaultDiscount: z.coerce.number().min(0, 'remise invalide (0 à 100 %)').max(100, 'remise invalide (0 à 100 %)').default(0),
  isActive: z.boolean().default(true),
  items: z.array(priceListItemSchema).max(5000).default([]),
})
export type PriceListData = z.infer<typeof priceListSchema>

export const clientGroupSchema = z.object({
  name: z.string().trim().min(1, 'nom requis').max(120),
  description: optStr,
  priceListId: z.string().trim().max(64).optional().nullable(),
  /** Clients du groupe (remplace la liste ; un client quitte son ancien groupe) */
  clientIds: z.array(z.string().trim().min(1).max(64)).max(5000).optional(),
})
export type ClientGroupData = z.infer<typeof clientGroupSchema>

function normalizeItems(items: PriceListData['items']) {
  const seen = new Set<string>()
  const out: Array<{ productId: string; price: number | null; discount: number | null }> = []
  items.forEach((it, i) => {
    const err = validatePriceRule(it)
    if (err) throw new BusinessError(`Ligne ${i + 1} : ${err}`, 400, { field: `items.${i}` })
    if (seen.has(it.productId)) throw new BusinessError(`Ligne ${i + 1} : article en double dans la liste`, 400, { field: `items.${i}.productId` })
    seen.add(it.productId)
    out.push({
      productId: it.productId,
      price: it.price === null || it.price === undefined ? null : Math.round(Number(it.price) * 1000) / 1000,
      discount: it.discount === null || it.discount === undefined ? null : Number(it.discount),
    })
  })
  return out
}

function uniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === 'P2002'
}

// ─── Listes de prix ─────────────────────────────────────────

export async function listPriceLists(tenantId: string) {
  return prisma.priceList.findMany({
    where: { tenantId },
    include: { items: true, groups: { select: { id: true, name: true } } },
    orderBy: { name: 'asc' },
  })
}

export async function createPriceList(tenantId: string, data: PriceListData) {
  const items = normalizeItems(data.items)
  await assertAllBelongToTenant('product', items.map(i => i.productId), tenantId)
  try {
    return await prisma.priceList.create({
      data: {
        tenantId, name: data.name, description: data.description || null,
        defaultDiscount: data.defaultDiscount, isActive: data.isActive,
        items: { create: items },
      },
      include: { items: true, groups: { select: { id: true, name: true } } },
    })
  } catch (err) {
    if (uniqueViolation(err)) throw new BusinessError('Une liste de prix porte déjà ce nom', 409, { field: 'name' })
    throw err
  }
}

export async function updatePriceList(id: string, tenantId: string, data: PriceListData) {
  const existing = await prisma.priceList.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!existing) throw new BusinessError('Liste de prix introuvable', 404)
  const items = normalizeItems(data.items)
  await assertAllBelongToTenant('product', items.map(i => i.productId), tenantId)
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.priceListItem.deleteMany({ where: { priceListId: id } })
      if (items.length) await tx.priceListItem.createMany({ data: items.map(i => ({ ...i, priceListId: id })) })
      return tx.priceList.update({
        where: { id },
        data: { name: data.name, description: data.description || null, defaultDiscount: data.defaultDiscount, isActive: data.isActive },
        include: { items: true, groups: { select: { id: true, name: true } } },
      })
    })
  } catch (err) {
    if (uniqueViolation(err)) throw new BusinessError('Une liste de prix porte déjà ce nom', 409, { field: 'name' })
    throw err
  }
}

export async function deletePriceList(id: string, tenantId: string) {
  const existing = await prisma.priceList.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!existing) throw new BusinessError('Liste de prix introuvable', 404)
  // Les groupes qui l'utilisaient n'ont plus de liste (FK ON DELETE SET NULL, et explicitement ici)
  await prisma.$transaction([
    prisma.clientGroup.updateMany({ where: { tenantId, priceListId: id }, data: { priceListId: null } }),
    prisma.priceList.delete({ where: { id } }),
  ])
  return { ok: true }
}

// ─── Groupes de clients ─────────────────────────────────────

export async function listClientGroups(tenantId: string) {
  return prisma.clientGroup.findMany({
    where: { tenantId },
    include: { priceList: { select: { id: true, name: true, defaultDiscount: true, isActive: true } }, members: { select: { clientId: true } } },
    orderBy: { name: 'asc' },
  })
}

async function assertPriceList(tenantId: string, priceListId: string | null | undefined) {
  if (!priceListId) return
  const pl = await prisma.priceList.findFirst({ where: { id: priceListId, tenantId }, select: { id: true } })
  if (!pl) throw new BusinessError('Référence invalide (liste de prix)', 400, { field: 'priceListId' })
}

async function setMembersTx(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], tenantId: string, groupId: string, clientIds: string[]) {
  const ids = [...new Set(clientIds)]
  await tx.clientGroupMember.deleteMany({ where: { tenantId, OR: [{ groupId }, { clientId: { in: ids } }] } })
  if (ids.length) await tx.clientGroupMember.createMany({ data: ids.map(clientId => ({ tenantId, clientId, groupId })) })
}

export async function createClientGroup(tenantId: string, data: ClientGroupData) {
  await assertPriceList(tenantId, data.priceListId)
  if (data.clientIds?.length) await assertAllBelongToTenant('client', data.clientIds, tenantId)
  try {
    return await prisma.$transaction(async (tx) => {
      const g = await tx.clientGroup.create({
        data: { tenantId, name: data.name, description: data.description || null, priceListId: data.priceListId || null },
      })
      if (data.clientIds) await setMembersTx(tx, tenantId, g.id, data.clientIds)
      return tx.clientGroup.findUnique({ where: { id: g.id }, include: { priceList: { select: { id: true, name: true, defaultDiscount: true, isActive: true } }, members: { select: { clientId: true } } } })
    })
  } catch (err) {
    if (uniqueViolation(err)) throw new BusinessError('Un groupe de clients porte déjà ce nom', 409, { field: 'name' })
    throw err
  }
}

export async function updateClientGroup(id: string, tenantId: string, data: ClientGroupData) {
  const g = await prisma.clientGroup.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!g) throw new BusinessError('Groupe de clients introuvable', 404)
  await assertPriceList(tenantId, data.priceListId)
  if (data.clientIds?.length) await assertAllBelongToTenant('client', data.clientIds, tenantId)
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.clientGroup.update({
        where: { id },
        data: { name: data.name, description: data.description || null, priceListId: data.priceListId || null },
      })
      if (data.clientIds) await setMembersTx(tx, tenantId, id, data.clientIds)
      return tx.clientGroup.findUnique({ where: { id }, include: { priceList: { select: { id: true, name: true, defaultDiscount: true, isActive: true } }, members: { select: { clientId: true } } } })
    })
  } catch (err) {
    if (uniqueViolation(err)) throw new BusinessError('Un groupe de clients porte déjà ce nom', 409, { field: 'name' })
    throw err
  }
}

export async function deleteClientGroup(id: string, tenantId: string) {
  const g = await prisma.clientGroup.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!g) throw new BusinessError('Groupe de clients introuvable', 404)
  await prisma.$transaction([
    prisma.clientGroupMember.deleteMany({ where: { tenantId, groupId: id } }),
    prisma.clientGroup.delete({ where: { id } }),
  ])
  return { ok: true }
}

// ─── Tarification d'un client ───────────────────────────────

export async function resolveClientPricing(tenantId: string, clientId: string): Promise<ClientPricing> {
  await assertBelongsToTenant('client', clientId, tenantId)
  const member = await prisma.clientGroupMember.findFirst({
    where: { tenantId, clientId },
    include: { group: { include: { priceList: { include: { items: true } } } } },
  })
  const group = member?.group
  if (!group || group.tenantId !== tenantId) return EMPTY_PRICING
  const pl = group.priceList && group.priceList.tenantId === tenantId && group.priceList.isActive ? group.priceList : null
  const items: ClientPricing['items'] = {}
  for (const it of pl?.items ?? []) {
    items[it.productId] = {
      price: it.price === null ? null : Number(it.price),
      discount: it.discount === null ? null : Number(it.discount),
    }
  }
  return {
    groupId: group.id,
    groupName: group.name,
    priceListId: pl?.id ?? null,
    priceListName: pl?.name ?? null,
    defaultDiscount: pl ? Number(pl.defaultDiscount) : 0,
    items,
  }
}
