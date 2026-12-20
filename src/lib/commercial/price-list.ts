/**
 * Listes de prix par groupe de clients (logique pure).
 * Règle par article : prix HT spécifique et/ou remise (%) ; à défaut, remise globale de la liste.
 * La remise est portée par le champ « remise % » de la ligne : le calcul TVA / FODEC / timbre
 * reste celui de lib/document-totals (inchangé).
 */

export interface PriceRule { price: number | null; discount: number | null }

export interface ClientPricing {
  groupId: string | null
  groupName: string | null
  priceListId: string | null
  priceListName: string | null
  defaultDiscount: number
  /** productId → règle spécifique */
  items: Record<string, PriceRule>
}

export const EMPTY_PRICING: ClientPricing = {
  groupId: null, groupName: null, priceListId: null, priceListName: null, defaultDiscount: 0, items: {},
}

export interface PricedLine { unitPriceHT: number; discount: number; source: 'LIST_PRICE' | 'LIST_DISCOUNT' | 'DEFAULT_DISCOUNT' | 'NONE' }

const clampPct = (v: number) => Math.min(100, Math.max(0, Math.round(v * 1000) / 1000))
const r3 = (v: number) => Math.round(v * 1000) / 1000

/**
 * Prix et remise d'une ligne pour un article, d'après la liste de prix du groupe du client.
 * `basePrice` = prix de vente HT de l'article (catalogue).
 */
export function priceForProduct(productId: string | null | undefined, basePrice: number, pricing: ClientPricing | null | undefined): PricedLine {
  const base = Number.isFinite(basePrice) && basePrice >= 0 ? r3(basePrice) : 0
  if (!pricing || !pricing.priceListId) return { unitPriceHT: base, discount: 0, source: 'NONE' }
  const rule = productId ? pricing.items[productId] : undefined
  if (rule && (rule.price !== null || rule.discount !== null)) {
    return {
      unitPriceHT: rule.price !== null && rule.price >= 0 ? r3(rule.price) : base,
      discount: rule.discount !== null ? clampPct(rule.discount) : 0,
      source: rule.price !== null ? 'LIST_PRICE' : 'LIST_DISCOUNT',
    }
  }
  if (pricing.defaultDiscount > 0) return { unitPriceHT: base, discount: clampPct(pricing.defaultDiscount), source: 'DEFAULT_DISCOUNT' }
  return { unitPriceHT: base, discount: 0, source: 'NONE' }
}

/**
 * Applique la liste de prix aux lignes portant un article (lignes libres inchangées).
 * `catalog` : productId → prix de vente HT catalogue.
 */
export function applyPricingToLines<L extends { productId?: string | null; unitPriceHT: number; discount: number }>(
  lines: L[],
  catalog: Record<string, number>,
  pricing: ClientPricing | null | undefined,
): L[] {
  return lines.map(l => {
    if (!l.productId || catalog[l.productId] === undefined) return l
    const p = priceForProduct(l.productId, catalog[l.productId], pricing)
    return { ...l, unitPriceHT: p.unitPriceHT, discount: p.discount }
  })
}

/** Validation d'une règle saisie (prix ≥ 0, remise 0 → 100, au moins l'un des deux). */
export function validatePriceRule(rule: { price?: unknown; discount?: unknown }): string | null {
  const price = rule.price === null || rule.price === undefined || rule.price === '' ? null : Number(rule.price)
  const discount = rule.discount === null || rule.discount === undefined || rule.discount === '' ? null : Number(rule.discount)
  if (price === null && discount === null) return 'Prix ou remise requis'
  if (price !== null && (!Number.isFinite(price) || price < 0)) return 'Prix invalide'
  if (discount !== null && (!Number.isFinite(discount) || discount < 0 || discount > 100)) return 'Remise invalide (0 à 100 %)'
  return null
}
