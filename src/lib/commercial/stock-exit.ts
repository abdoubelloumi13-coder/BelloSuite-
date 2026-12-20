/**
 * Bon de sortie (BS) : sortie de stock sans facture — logique pure.
 */
export const STOCK_EXIT_REASONS = ['DONATION', 'BREAKAGE', 'INTERNAL_USE', 'LOSS', 'SAMPLE', 'OTHER'] as const
export type StockExitReason = (typeof STOCK_EXIT_REASONS)[number]

export function isStockExitReason(v: unknown): v is StockExitReason {
  return typeof v === 'string' && (STOCK_EXIT_REASONS as readonly string[]).includes(v)
}

/** Libellé français du motif (mouvement de stock, notes). */
export const STOCK_EXIT_REASON_FR: Record<StockExitReason, string> = {
  DONATION: 'Don',
  BREAKAGE: 'Casse',
  INTERNAL_USE: 'Usage interne',
  LOSS: 'Perte / vol',
  SAMPLE: 'Échantillon',
  OTHER: 'Autre',
}

/** Regroupe les quantités par article (plusieurs lignes du même article = un seul mouvement). */
export function aggregateExitLines(lines: Array<{ productId: string; quantity: number }>): Array<{ productId: string; quantity: number }> {
  const map = new Map<string, number>()
  for (const l of lines) {
    if (!l.productId) continue
    map.set(l.productId, Math.round(((map.get(l.productId) ?? 0) + Number(l.quantity)) * 1000) / 1000)
  }
  return [...map.entries()].filter(([, q]) => q > 0).sort((a, b) => a[0].localeCompare(b[0])).map(([productId, quantity]) => ({ productId, quantity }))
}

/** Coût total de la sortie (quantité × coût unitaire), au millime. */
export function exitTotalCost(lines: Array<{ quantity: number; unitCost: number }>): number {
  return Math.round(lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0) * 1000) / 1000
}
