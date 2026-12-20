/**
 * Montant en toutes lettres, en dinars et millimes (1 DT = 1 000 millimes), français et arabe.
 * « Arrêtée la présente facture à la somme de mille deux cent trente-quatre dinars et cinq cent
 *   soixante-sept millimes. »
 * Orthographe française traditionnelle : vingt et un, quatre-vingts, deux cents, mille invariable.
 */

const FR_UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix',
  'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize']
const FR_TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante']

/** 0 → 99 */
function frBelow100(n: number): string {
  if (n <= 16) return FR_UNITS[n]
  if (n < 20) return `dix-${FR_UNITS[n - 10]}`
  if (n < 70) {
    const t = Math.floor(n / 10), u = n % 10
    if (u === 0) return FR_TENS[t]
    if (u === 1) return `${FR_TENS[t]} et un`
    return `${FR_TENS[t]}-${FR_UNITS[u]}`
  }
  if (n < 80) {
    const r = n - 60
    if (r === 11) return 'soixante et onze'
    return `soixante-${frBelow100(r)}`
  }
  const r = n - 80
  if (r === 0) return 'quatre-vingts'
  return `quatre-vingt-${frBelow100(r)}`
}

/** 0 → 999 ; `final` : le nombre n'est suivi d'aucun autre mot numéral multiplicateur (accord de cents / vingts). */
function frBelow1000(n: number, final = true): string {
  const h = Math.floor(n / 100), r = n % 100
  let s = ''
  if (h > 0) {
    s = h === 1 ? 'cent' : `${FR_UNITS[h]} cent${r === 0 && final ? 's' : ''}`
    if (r > 0) s += ` ${frBelow100(r)}`
    return s
  }
  const w = frBelow100(r)
  return !final && w === 'quatre-vingts' ? 'quatre-vingt' : w
}

/** Entier positif (jusqu'à 999 milliards) en lettres. */
export function integerToFrenchWords(value: number): string {
  let n = Math.floor(Math.abs(value))
  if (n === 0) return 'zéro'
  const parts: string[] = []
  const billions = Math.floor(n / 1e9); n %= 1e9
  const millions = Math.floor(n / 1e6); n %= 1e6
  const thousands = Math.floor(n / 1000); const rest = n % 1000
  if (billions) parts.push(`${frBelow1000(billions)} milliard${billions > 1 ? 's' : ''}`)
  if (millions) parts.push(`${frBelow1000(millions)} million${millions > 1 ? 's' : ''}`)
  if (thousands) parts.push(thousands === 1 ? 'mille' : `${frBelow1000(thousands, false)} mille`)
  if (rest) parts.push(frBelow1000(rest))
  return parts.join(' ')
}

// ─── Arabe ──────────────────────────────────────────────────

const AR_UNITS = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة']
const AR_TEENS_UNIT = ['', 'أحد', 'اثنا', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة']
const AR_TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
const AR_HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة']

function arBelow100(n: number): string {
  if (n <= 10) return AR_UNITS[n]
  if (n < 20) return `${AR_TEENS_UNIT[n - 10]} عشر`
  const t = Math.floor(n / 10), u = n % 10
  return u === 0 ? AR_TENS[t] : `${AR_UNITS[u]} و${AR_TENS[t]}`
}

function arBelow1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100
  if (h && r) return `${AR_HUNDREDS[h]} و${arBelow100(r)}`
  if (h) return AR_HUNDREDS[h]
  return arBelow100(r)
}

/** Groupe (milliers, millions…) avec l'accord du nom : ألف / ألفان / آلاف / ألفا. */
function arScale(n: number, forms: { one: string; two: string; plural: string; acc: string }): string {
  if (n === 1) return forms.one
  if (n === 2) return forms.two
  if (n >= 3 && n <= 10) return `${arBelow1000(n)} ${forms.plural}`
  const r = n % 100
  if (r >= 11 && r <= 99) return `${arBelow1000(n)} ${forms.acc}`
  // centaines exactes suivies du nom : état construit (مائتا ألف, et non مائتان ألف)
  return `${construct(arBelow1000(n))} ${forms.one}`
}

/** État construit (إضافة) du dernier mot devant le nom compté : مائتان → مائتا, ألفان → ألفا, ألفا → ألف… */
const CONSTRUCT: Record<string, string> = {
  'مائتان': 'مائتا', 'ألفان': 'ألفا', 'مليونان': 'مليونا', 'ملياران': 'مليارا',
  'ألفا': 'ألف', 'مليونا': 'مليون', 'مليارا': 'مليار',
}
function construct(words: string): string {
  const i = words.lastIndexOf(' ')
  const head = words.slice(0, i + 1)
  let last = words.slice(i + 1)
  const waw = last.startsWith('و') && CONSTRUCT[last.slice(1)] !== undefined ? 'و' : ''
  if (waw) last = last.slice(1)
  return CONSTRUCT[last] !== undefined ? `${head}${waw}${CONSTRUCT[last]}` : words
}

export function integerToArabicWords(value: number): string {
  let n = Math.floor(Math.abs(value))
  if (n === 0) return 'صفر'
  const parts: string[] = []
  const billions = Math.floor(n / 1e9); n %= 1e9
  const millions = Math.floor(n / 1e6); n %= 1e6
  const thousands = Math.floor(n / 1000); const rest = n % 1000
  if (billions) parts.push(arScale(billions, { one: 'مليار', two: 'ملياران', plural: 'مليارات', acc: 'مليارا' }))
  if (millions) parts.push(arScale(millions, { one: 'مليون', two: 'مليونان', plural: 'ملايين', acc: 'مليونا' }))
  if (thousands) parts.push(arScale(thousands, { one: 'ألف', two: 'ألفان', plural: 'آلاف', acc: 'ألفا' }))
  if (rest) parts.push(arBelow1000(rest))
  return parts.join(' و')
}

/** Nombre + nom compté en arabe (دينار / مليم) avec l'accord du nombre. */
function arCounted(n: number, noun: { one: string; two: string; plural: string; acc: string }): string {
  if (n === 0) return `صفر ${noun.one}`
  if (n === 1) return `${noun.one} واحد`
  if (n === 2) return noun.two
  const r = n % 100
  if (r >= 3 && r <= 10) return `${integerToArabicWords(n)} ${noun.plural}`
  if (r >= 11 && r <= 99) return `${integerToArabicWords(n)} ${noun.acc}`
  // centaines / milliers exacts : nom au génitif singulier, nombre à l'état construit (مائتا دينار, ثمانون ألف دينار)
  return `${construct(integerToArabicWords(n))} ${noun.one}`
}

// ─── Dinars et millimes ─────────────────────────────────────

/** Montant en dinars (3 décimales) → { dinars, millimes } entiers (arrondi au millime). */
export function splitDinars(amount: number | string): { dinars: number; millimes: number } {
  const total = Math.round(Math.abs(Number(amount) || 0) * 1000)
  return { dinars: Math.floor(total / 1000), millimes: total % 1000 }
}

export function amountInWordsFr(amount: number | string): string {
  const { dinars, millimes } = splitDinars(amount)
  const d = `${integerToFrenchWords(dinars)} dinar${dinars > 1 ? 's' : ''}`
  // « un million de dinars » : de devant le nom après million / milliard exacts
  const dd = dinars >= 1e6 && dinars % 1e6 === 0 ? d.replace(/ dinars$/, ' de dinars') : d
  const m = `${integerToFrenchWords(millimes)} millime${millimes > 1 ? 's' : ''}`
  return `${dd} et ${m}`
}

export function amountInWordsAr(amount: number | string): string {
  const { dinars, millimes } = splitDinars(amount)
  const d = arCounted(dinars, { one: 'دينار', two: 'ديناران', plural: 'دنانير', acc: 'دينارا' })
  const m = arCounted(millimes, { one: 'مليم', two: 'مليمان', plural: 'مليمات', acc: 'مليما' })
  return `${d} و${m}`
}

export type WordsLanguage = 'fr' | 'ar'

export function amountInWords(amount: number | string, lang: WordsLanguage = 'fr'): string {
  return lang === 'ar' ? amountInWordsAr(amount) : amountInWordsFr(amount)
}

/** Phrase d'arrêté complète, adaptée au type de document (facture / avoir / devis…). */
export function amountStatement(amount: number | string, lang: WordsLanguage = 'fr', docType = 'INVOICE'): string {
  const words = amountInWords(amount, lang)
  if (lang === 'ar') {
    const subject = docType === 'CREDIT_NOTE' ? 'حُصر هذا الإشعار الدائن' : docType === 'QUOTE' ? 'حُصر هذا العرض' : 'حُصرت هذه الفاتورة'
    return `${subject} في مبلغ قدره ${words} (جميع الأداءات محتسبة).`
  }
  const subject = docType === 'CREDIT_NOTE' ? 'Arrêté le présent avoir' : docType === 'QUOTE' ? 'Arrêté le présent devis' : 'Arrêtée la présente facture'
  return `${subject} à la somme de ${words} toutes taxes comprises.`
}
