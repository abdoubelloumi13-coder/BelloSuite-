/**
 * Paramètres des documents commerciaux (Tenant.settings.documents, JSON existant — pas de migration) :
 * format de numérotation, modèle de mise en page de la facture, cachet / signature imprimé,
 * montant en toutes lettres, langue du document imprimé.
 * Défauts = comportement historique (FAC-2026-00001, modèle classique, langue de l'interface).
 */
import { DEFAULT_NUMBER_FORMAT, isNumberFormat, type NumberFormat } from '@/lib/document-numbering'

export const INVOICE_TEMPLATES = ['classic', 'modern'] as const
export type InvoiceTemplate = (typeof INVOICE_TEMPLATES)[number]

/** auto = langue de l'interface (comportement historique) */
export const DOCUMENT_LANGUAGES = ['auto', 'fr', 'ar'] as const
export type DocumentLanguage = (typeof DOCUMENT_LANGUAGES)[number]

export interface DocumentSettings {
  numberFormat: NumberFormat
  invoiceTemplate: InvoiceTemplate
  /** Image du cachet / de la signature (data URL PNG/JPEG/WebP), null = aucun */
  stampImage: string | null
  /** Imprimer le cachet sur les factures */
  printStamp: boolean
  /** Mention « Arrêtée la présente facture à la somme de … dinars et … millimes » */
  amountInWords: boolean
  documentLanguage: DocumentLanguage
  /** Couleur d'accent du modèle « moderne » (#RRGGBB) */
  accentColor: string
}

export const DEFAULT_DOCUMENT_SETTINGS: DocumentSettings = {
  numberFormat: DEFAULT_NUMBER_FORMAT,
  invoiceTemplate: 'classic',
  stampImage: null,
  printStamp: true,
  amountInWords: true,
  documentLanguage: 'auto',
  accentColor: '#0d9488',
}

/** Taille maximale du cachet encodé (data URL) : ~ 300 Ko. */
export const MAX_STAMP_DATA_URL = 400_000
const STAMP_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/

export class DocumentSettingsError extends Error {
  constructor(message: string, public field: string) { super(message) }
}

export function isValidStampImage(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_STAMP_DATA_URL && STAMP_RE.test(v)
}

/** Lecture tolérante (valeurs inconnues → défaut). */
export function readDocumentSettings(settings: unknown): DocumentSettings {
  const root = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {}
  const d = (root.documents && typeof root.documents === 'object' ? root.documents : {}) as Record<string, unknown>
  return {
    numberFormat: isNumberFormat(d.numberFormat) ? d.numberFormat : DEFAULT_DOCUMENT_SETTINGS.numberFormat,
    invoiceTemplate: (INVOICE_TEMPLATES as readonly string[]).includes(String(d.invoiceTemplate)) ? (d.invoiceTemplate as InvoiceTemplate) : 'classic',
    stampImage: isValidStampImage(d.stampImage) ? d.stampImage : null,
    printStamp: typeof d.printStamp === 'boolean' ? d.printStamp : DEFAULT_DOCUMENT_SETTINGS.printStamp,
    amountInWords: typeof d.amountInWords === 'boolean' ? d.amountInWords : DEFAULT_DOCUMENT_SETTINGS.amountInWords,
    documentLanguage: (DOCUMENT_LANGUAGES as readonly string[]).includes(String(d.documentLanguage)) ? (d.documentLanguage as DocumentLanguage) : 'auto',
    accentColor: typeof d.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.accentColor) ? d.accentColor : DEFAULT_DOCUMENT_SETTINGS.accentColor,
  }
}

/** Validation stricte d'une mise à jour partielle (erreurs explicites, champ fautif). */
export function mergeDocumentSettings(current: DocumentSettings, patch: Record<string, unknown>): DocumentSettings {
  const next = { ...current }
  if (patch.numberFormat !== undefined) {
    if (!isNumberFormat(patch.numberFormat)) throw new DocumentSettingsError('Format de numérotation inconnu', 'numberFormat')
    next.numberFormat = patch.numberFormat
  }
  if (patch.invoiceTemplate !== undefined) {
    if (!(INVOICE_TEMPLATES as readonly string[]).includes(String(patch.invoiceTemplate))) throw new DocumentSettingsError('Modèle de facture inconnu', 'invoiceTemplate')
    next.invoiceTemplate = patch.invoiceTemplate as InvoiceTemplate
  }
  if (patch.stampImage !== undefined) {
    if (patch.stampImage === null || patch.stampImage === '') next.stampImage = null
    else if (!isValidStampImage(patch.stampImage)) throw new DocumentSettingsError('Cachet invalide : image PNG, JPEG ou WebP de 300 Ko maximum', 'stampImage')
    else next.stampImage = patch.stampImage
  }
  for (const k of ['printStamp', 'amountInWords'] as const) {
    if (patch[k] !== undefined) {
      if (typeof patch[k] !== 'boolean') throw new DocumentSettingsError(`Valeur invalide (${k})`, k)
      next[k] = patch[k] as boolean
    }
  }
  if (patch.documentLanguage !== undefined) {
    if (!(DOCUMENT_LANGUAGES as readonly string[]).includes(String(patch.documentLanguage))) throw new DocumentSettingsError('Langue de document inconnue', 'documentLanguage')
    next.documentLanguage = patch.documentLanguage as DocumentLanguage
  }
  if (patch.accentColor !== undefined) {
    if (typeof patch.accentColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(patch.accentColor)) throw new DocumentSettingsError('Couleur invalide (#RRGGBB)', 'accentColor')
    next.accentColor = patch.accentColor
  }
  return next
}
