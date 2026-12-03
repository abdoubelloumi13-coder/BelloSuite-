/**
 * Outils communs aux fichiers de déclaration (CNSS, déclaration d'employeur) : zones de longueur fixe,
 * texte ASCII sans accents, montants en millimes, matricule fiscal, profil déclaratif de l'entreprise.
 */
export const r3 = (x: number) => { const v = Math.round(x * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

/** Texte ASCII majuscule, sans accents ni caractères de contrôle. */
export function ascii(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[œŒ]/g, 'OE').replace(/[æÆ]/g, 'AE')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ').trim().toUpperCase()
}

/** Zone alphanumérique : cadrée à gauche, complétée par des espaces, tronquée. */
export const alpha = (s: unknown, len: number) => ascii(s).slice(0, len).padEnd(len, ' ')
/** Zone numérique : cadrée à droite, complétée par des zéros. Lève si la valeur ne tient pas. */
export function num(v: number | string, len: number): string {
  const s = typeof v === 'number' ? String(Math.max(0, Math.round(v))) : String(v).replace(/\D/g, '')
  if (s.length > len) throw new Error(`Valeur trop longue pour une zone de ${len} chiffres : ${s}`)
  return s.padStart(len, '0')
}
/** Montant en dinars → millimes entiers (jamais négatif). */
export const millimes = (dt: unknown) => Math.max(0, Math.round(n(dt) * 1000))

/** Date JJMMAAAA. */
export const ddmmyyyy = (d: Date) => `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`

export interface FiscalId { number: string; key: string; vatCode: string | null; category: string; establishment: string }

/**
 * Matricule fiscal : 7 chiffres, clé, code TVA, catégorie, établissement (ex. « 1234567A/A/M/000 »,
 * « 1234567AAM000 », « 1234567/A »). La catégorie manquante est déduite de la forme juridique (M ou P).
 */
export function parseFiscalId(raw: string | null | undefined, legalForm: 'PM' | 'PP' = 'PM'): FiscalId | null {
  const m = String(raw ?? '').toUpperCase().replace(/[\s/.\-]/g, '')
  const match = m.match(/^(\d{7})([A-Z])([A-Z])?([A-Z])?(\d{3})?$/)
  if (!match) return null
  return {
    number: match[1], key: match[2], vatCode: match[3] ?? null,
    category: match[4] ?? (legalForm === 'PP' ? 'P' : 'M'),
    establishment: match[5] ?? '000',
  }
}

// ─── Profil déclaratif (Tenant.settings.declarations) ─────────────────────────

export interface DeclarationProfile {
  /** Personne morale (société) ou personne physique. */
  legalForm: 'PM' | 'PP'
  /** Adhérente à la télédéclaration et au télépaiement (échéance mensuelle le 20 au lieu du 28). */
  teledeclaration: boolean
  /** N° employeur CNSS : 8 chiffres + clé de 2 chiffres. */
  cnssEmployer: string
  /** Code d'exploitation CNSS (0000 pour le régime ordinaire). */
  cnssCode: string
  /** Activité, imprimée dans la déclaration d'employeur. */
  activity: string
  /** Taux (%) : TFP (1 % industries manufacturières, 2 % autres), FOPROLOS, TCL. */
  tfpRate: number
  foprolosRate: number
  tclRate: number
  /** Assujetti à la TFP et au FOPROLOS (false : exonéré, par ex. première embauche ou régime d'incitation). */
  payrollTaxes: boolean
  /** Rappels e-mail des échéances (J-7, J-1, J0). */
  reminders: boolean
}

export const DEFAULT_PROFILE: DeclarationProfile = {
  legalForm: 'PM', teledeclaration: false, cnssEmployer: '', cnssCode: '0000', activity: '',
  tfpRate: 2, foprolosRate: 1, tclRate: 0.2, payrollTaxes: true, reminders: true,
}

export function readProfile(settings: unknown): DeclarationProfile {
  const s = (settings && typeof settings === 'object' ? (settings as Record<string, unknown>).declarations : null) as Record<string, unknown> | null
  if (!s || typeof s !== 'object') return { ...DEFAULT_PROFILE }
  const rate = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= 10 ? x : d }
  return {
    legalForm: s.legalForm === 'PP' ? 'PP' : 'PM',
    teledeclaration: s.teledeclaration === true,
    cnssEmployer: String(s.cnssEmployer ?? '').replace(/\D/g, '').slice(0, 10),
    cnssCode: String(s.cnssCode ?? '0000').replace(/\D/g, '').slice(0, 4).padStart(4, '0'),
    activity: String(s.activity ?? '').slice(0, 40),
    tfpRate: rate(s.tfpRate, DEFAULT_PROFILE.tfpRate),
    foprolosRate: rate(s.foprolosRate, DEFAULT_PROFILE.foprolosRate),
    tclRate: rate(s.tclRate, DEFAULT_PROFILE.tclRate),
    payrollTaxes: s.payrollTaxes !== false,
    reminders: s.reminders !== false,
  }
}

export interface FileIssue { level: 'error' | 'warning'; message: string; who?: string }
