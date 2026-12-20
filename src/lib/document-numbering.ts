/**
 * Numérotation légale des documents commerciaux : séquence continue, sans trou ni doublon,
 * par tenant + type de document + exercice (année civile de la date du document).
 * Format : FAC-2026-00001, DEV-2026-00001, BC-…, BL-…, AV-….
 *
 * Le numéro est attribué UNIQUEMENT côté serveur, dans la transaction qui crée le document :
 * INSERT … ON CONFLICT DO UPDATE SET lastValue = lastValue + 1 RETURNING — atomique et
 * verrouillant la ligne de séquence jusqu'au COMMIT (deux créations simultanées ne peuvent pas
 * obtenir le même numéro ; un rollback libère le numéro, la séquence reste donc continue).
 * À la première utilisation, la séquence repart du plus grand numéro déjà émis au même format
 * (documents créés avant la migration), pour ne jamais rentrer en collision.
 * Garde-fou base : index unique Invoice(tenantId, type, number).
 */
import type { Prisma } from '@prisma/client'

export const DOCUMENT_PREFIX: Record<string, string> = {
  INVOICE: 'FAC',
  INVOICE_SERVICE: 'FAC',
  INVOICE_HONORARY: 'NH',
  QUOTE: 'DEV',
  ORDER: 'BC',
  DELIVERY_NOTE: 'BL',
  CREDIT_NOTE: 'AV',
  /** Devis fournisseur / demande de prix (table SupplierQuote) */
  SUPPLIER_QUOTE: 'DF',
  /** Bon de sortie de stock sans facture (table StockExit) */
  STOCK_EXIT: 'BS',
}

/**
 * Formats de numérotation proposés dans les paramètres de documents (Tenant.settings.documents.numberFormat).
 * Défaut : PREFIX_YEAR_SEQ (FAC-2026-00001) — format historique, inchangé si rien n'est paramétré.
 *   PREFIX_SEQ    FAC-00001   séquence continue (sans remise à zéro annuelle, sinon doublons)
 *   YEAR_SEQ      2026-00001  une séquence par série et par exercice
 *   YEARSEQ       202600001   idem, sans séparateur
 */
export const NUMBER_FORMATS = ['PREFIX_YEAR_SEQ', 'PREFIX_SEQ', 'YEAR_SEQ', 'YEARSEQ'] as const
export type NumberFormat = (typeof NUMBER_FORMATS)[number]
export const DEFAULT_NUMBER_FORMAT: NumberFormat = 'PREFIX_YEAR_SEQ'

export function isNumberFormat(v: unknown): v is NumberFormat {
  return typeof v === 'string' && (NUMBER_FORMATS as readonly string[]).includes(v)
}

/** Le format remet-il la séquence à zéro à chaque exercice ? (PREFIX_SEQ : non → clé d'exercice 0). */
export function formatUsesYear(format: NumberFormat): boolean {
  return format !== 'PREFIX_SEQ'
}

export function documentPrefix(type: string): string {
  return DOCUMENT_PREFIX[type] ?? 'DOC'
}

/** Exercice d'un document = année de sa date (UTC : les dates de document sont des jours « AAAA-MM-JJ »). */
export function fiscalYearOf(date: Date | string | null | undefined): number {
  const d = date ? new Date(date) : new Date()
  return Number.isNaN(d.getTime()) ? new Date().getUTCFullYear() : d.getUTCFullYear()
}

export function formatDocumentNumber(type: string, year: number, seq: number, format: NumberFormat = DEFAULT_NUMBER_FORMAT): string {
  const n = String(seq).padStart(5, '0')
  switch (format) {
    case 'PREFIX_SEQ': return `${documentPrefix(type)}-${n}`
    case 'YEAR_SEQ': return `${year}-${n}`
    case 'YEARSEQ': return `${year}${n}`
    default: return `${documentPrefix(type)}-${year}-${n}`
  }
}

/** Motif SQL (POSIX) des numéros au format légal pour ce préfixe et cet exercice. */
export function documentNumberPattern(type: string, year: number): string {
  return `^${documentPrefix(type)}-${year}-[0-9]+$`
}

/**
 * Motif POSIX avec UN groupe capturant la partie séquence, pour un format donné
 * (sert à reprendre la séquence depuis les numéros déjà émis).
 */
export function documentNumberCapture(type: string, year: number, format: NumberFormat): string {
  switch (format) {
    case 'PREFIX_SEQ': return `^${documentPrefix(type)}-([0-9]+)$`
    case 'YEAR_SEQ': return `^${year}-([0-9]+)$`
    case 'YEARSEQ': return `^${year}([0-9]{5,})$`
    default: return `^${documentPrefix(type)}-${year}-([0-9]+)$`
  }
}

/** Types de document d'une même série (FAC regroupe INVOICE et INVOICE_SERVICE). */
export function seriesTypes(type: string): string[] {
  const prefix = documentPrefix(type)
  const types = Object.keys(DOCUMENT_PREFIX).filter(k => DOCUMENT_PREFIX[k] === prefix)
  return types.length ? types : [type]
}

type Tx = Prisma.TransactionClient | { $queryRaw: (...args: any[]) => Promise<unknown> }

/**
 * Réserve le prochain numéro de la séquence (à appeler DANS la transaction de création).
 * Les factures de service partagent la séquence FAC des factures (même série légale).
 */
export async function nextDocumentNumberTx(
  tx: Tx,
  tenantId: string,
  type: string,
  date?: Date | string | null,
  opts: { format?: NumberFormat | null } = {},
): Promise<string> {
  const format = isNumberFormat(opts.format) ? opts.format : DEFAULT_NUMBER_FORMAT
  if (format !== DEFAULT_NUMBER_FORMAT) return nextCustomNumberTx(tx, tenantId, type, date, format)
  const year = fiscalYearOf(date)
  const seqType = documentPrefix(type) // une séquence par série (FAC regroupe INVOICE et INVOICE_SERVICE)
  const pattern = documentNumberPattern(type, year)
  const rows = (await (tx as any).$queryRaw`
    INSERT INTO "DocumentSequence" ("id", "tenantId", "type", "year", "lastValue", "updatedAt")
    VALUES (
      gen_random_uuid()::text, ${tenantId}, ${seqType}, ${year},
      COALESCE((
        SELECT MAX(CAST(substring("number" from '([0-9]+)$') AS INTEGER))
        FROM "Invoice"
        WHERE "tenantId" = ${tenantId} AND "number" ~ ${pattern}
      ), 0) + 1,
      NOW()
    )
    ON CONFLICT ("tenantId", "type", "year")
    DO UPDATE SET "lastValue" = "DocumentSequence"."lastValue" + 1, "updatedAt" = NOW()
    RETURNING "lastValue"
  `) as Array<{ lastValue: number | bigint }>
  const value = Number(rows?.[0]?.lastValue)
  if (!Number.isFinite(value) || value < 1) throw new Error('Séquence de numérotation indisponible')
  return formatDocumentNumber(type, year, value)
}

/**
 * Séquence pour un format paramétré (autre que le format historique).
 * Même mécanisme atomique (INSERT … ON CONFLICT DO UPDATE … RETURNING) ; la clé d'exercice vaut 0 pour
 * PREFIX_SEQ (numérotation continue sur plusieurs exercices, sinon FAC-00001 serait réémis chaque année).
 * Reprise initiale : plus grand numéro déjà émis au même format, pour les types de la même série.
 */
async function nextCustomNumberTx(tx: Tx, tenantId: string, type: string, date: Date | string | null | undefined, format: NumberFormat): Promise<string> {
  const year = fiscalYearOf(date)
  const seqYear = formatUsesYear(format) ? year : 0
  const seqType = documentPrefix(type)
  const capture = documentNumberCapture(type, year, format)
  const types = seriesTypes(type)
  const rows = (await (tx as any).$queryRaw`
    INSERT INTO "DocumentSequence" ("id", "tenantId", "type", "year", "lastValue", "updatedAt")
    VALUES (
      gen_random_uuid()::text, ${tenantId}, ${seqType}, ${seqYear},
      COALESCE((
        SELECT MAX(CAST(substring("number" from ${capture}) AS INTEGER))
        FROM "Invoice"
        WHERE "tenantId" = ${tenantId} AND "type" = ANY(${types}::text[]) AND "number" ~ ${capture}
      ), 0) + 1,
      NOW()
    )
    ON CONFLICT ("tenantId", "type", "year")
    DO UPDATE SET "lastValue" = "DocumentSequence"."lastValue" + 1, "updatedAt" = NOW()
    RETURNING "lastValue"
  `) as Array<{ lastValue: number | bigint }>
  const value = Number(rows?.[0]?.lastValue)
  if (!Number.isFinite(value) || value < 1) throw new Error('Séquence de numérotation indisponible')
  return formatDocumentNumber(type, year, value, format)
}
