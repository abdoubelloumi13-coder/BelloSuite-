/**
 * Relevés bancaires (pur, testable sans base) :
 *  - lecture d'un relevé exporté en CSV ou Excel par les banques tunisiennes (BIAT, STB, BNA, Attijari, UIB,
 *    Amen, BH, Zitouna…) : séparateur, en-têtes, montants « 1 234,567 » et dates « jj/mm/aaaa » détectés ;
 *  - rapprochement automatique avec les écritures de banque et propositions de lettrage avec les factures.
 *
 * Conventions : sur le relevé, crédit = argent reçu, débit = argent sorti. En comptabilité, une entrée
 * d'argent est un DÉBIT du compte 532 : on compare donc (crédit − débit) du relevé à (débit − crédit) de l'écriture.
 */
export const r3 = (x: number) => { const v = Math.round(x * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const DAY = 86_400_000

export interface ParsedLine { date: Date; label: string; reference: string | null; debit: number; credit: number; balance: number | null }
export interface ParseResult { lines: ParsedLine[]; skipped: number; errors: string[]; columns: Record<string, number> }

export const normalize = (s: unknown) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Montant au format tunisien ou international : « 1 234,567 », « 1.234,567 », « 1,234.567 », « (12,5) », « -12 DT ». */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  let s = String(raw ?? '').trim()
  if (!s) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  s = s.replace(/(tnd|dt|dinars?)/gi, '').replace(/[\s\u00a0\u202f']/g, '')
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1) }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1) } else if (s.startsWith('+')) s = s.slice(1)
  if (!/^[\d.,]+$/.test(s)) return null
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.')
  if (lastComma >= 0 && lastDot >= 0) {
    // le dernier séparateur rencontré est le séparateur décimal
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    s = (s.match(/,/g)!.length > 1) ? s.replace(/,/g, '') : s.replace(',', '.')
  } else if (lastDot >= 0 && s.match(/\./g)!.length > 1) {
    s = s.replace(/\./g, '')
  }
  const v = Number(s)
  return Number.isFinite(v) ? r3(neg ? -v : v) : null
}

/** Date jj/mm/aaaa, jj-mm-aa, jj.mm.aaaa, aaaa-mm-jj ou numéro de série Excel. */
export function parseDate(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  const s = String(raw ?? '').trim()
  if (!s) return null
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return valid(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return valid(y, +m[2], +m[1]) }
  if (/^\d{5}(\.\d+)?$/.test(s)) { // série Excel (jours depuis 1899-12-30)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * DAY)
    return valid(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  return null
}
function valid(y: number, mo: number, d: number): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null
  const dt = new Date(Date.UTC(y, mo - 1, d, 12))
  return dt.getUTCDate() === d ? dt : null
}

/** Découpe un CSV (séparateur détecté parmi ; , tabulation |), en respectant les guillemets. */
export function splitCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const sample = clean.split(/\r?\n/).slice(0, 30)
  const seps = [';', '\t', ',', '|']
  const score = (sep: string) => {
    const counts = sample.filter(l => l.trim()).map(l => l.split(sep).length - 1)
    if (!counts.length) return 0
    const mode = counts.sort((a, b) => counts.filter(x => x === b).length - counts.filter(x => x === a).length)[0]
    return mode > 0 ? counts.filter(c => c === mode).length * 10 + mode : 0
  }
  const sep = seps.reduce((best, s) => (score(s) > score(best) ? s : best), ';')
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (q) {
      if (ch === '"') { if (clean[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) { row.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cur); rows.push(row); row = []; cur = ''
    } else cur += ch
  }
  if (cur || row.length) { row.push(cur); rows.push(row) }
  return rows.filter(r => r.some(c => c.trim()))
}

type Col = 'date' | 'valueDate' | 'label' | 'reference' | 'debit' | 'credit' | 'amount' | 'balance'
const HEADERS: Array<[Col, RegExp]> = [
  ['valueDate', /^date (de )?valeur$|^valeur$/],
  ['date', /^date( (d )?operation| comptable| op)?$|^date$|^jour$/],
  ['debit', /^debit|^retrait|^sortie|^montant debit/],
  ['credit', /^credit|^versement|^depot|^entree|^montant credit/],
  ['amount', /^montant|^amount|^mouvement/],
  ['balance', /^solde|^balance/],
  ['reference', /^ref|^reference|^n piece|^piece|^numero|^n operation|^cheque/],
  ['label', /^libelle|^description|^designation|^operation|^nature|^motif|^details?/],
]

function mapHeader(row: string[]): Partial<Record<Col, number>> | null {
  const m: Partial<Record<Col, number>> = {}
  row.forEach((cell, i) => {
    const h = normalize(cell)
    if (!h) return
    for (const [col, re] of HEADERS) if (m[col] === undefined && re.test(h)) { m[col] = i; break }
  })
  const hasDate = m.date !== undefined || m.valueDate !== undefined
  const hasMoney = (m.debit !== undefined && m.credit !== undefined) || m.amount !== undefined
  return hasDate && hasMoney ? m : null
}

/** Lit les lignes d'un relevé à partir des cellules (CSV découpé ou feuille Excel). */
export function parseStatementRows(rows: unknown[][]): ParseResult {
  const cells = rows.map(r => r.map(c => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? '').trim())))
  let headerAt = -1
  let map: Partial<Record<Col, number>> | null = null
  for (let i = 0; i < Math.min(cells.length, 40); i++) {
    map = mapHeader(cells[i])
    if (map) { headerAt = i; break }
  }
  if (!map) return { lines: [], skipped: 0, errors: ['En-têtes introuvables : il faut au moins une colonne Date et Débit/Crédit (ou Montant).'], columns: {} }
  const lines: ParsedLine[] = []
  const errors: string[] = []
  let skipped = 0
  const dateCol = map.date ?? map.valueDate!
  for (let i = headerAt + 1; i < cells.length; i++) {
    const r = cells[i]
    const date = parseDate(r[dateCol]) ?? (map.valueDate !== undefined ? parseDate(r[map.valueDate]) : null)
    const label = map.label !== undefined ? r[map.label] : ''
    if (!date) {
      // ligne de report, de total ou de suite de libellé : rattachée à la précédente si elle n'a aucun montant
      const noMoney = [map.debit, map.credit, map.amount].every(c => c === undefined || !r[c])
      if (noMoney && label && lines.length) lines[lines.length - 1].label += ' ' + label
      else skipped++
      continue
    }
    let debit = 0, credit = 0
    if (map.debit !== undefined || map.credit !== undefined) {
      debit = Math.abs(parseAmount(map.debit !== undefined ? r[map.debit] : '') ?? 0)
      credit = Math.abs(parseAmount(map.credit !== undefined ? r[map.credit] : '') ?? 0)
    }
    if (!debit && !credit && map.amount !== undefined) {
      const a = parseAmount(r[map.amount])
      if (a === null) { skipped++; continue }
      if (a < 0) debit = -a; else credit = a
    }
    if (!debit && !credit) { skipped++; continue }
    if (/^(total|solde|report|ancien solde|nouveau solde)/.test(normalize(label))) { skipped++; continue }
    lines.push({
      date, label: label || '—',
      reference: map.reference !== undefined ? (r[map.reference] || null) : null,
      debit: r3(debit), credit: r3(credit),
      balance: map.balance !== undefined ? parseAmount(r[map.balance]) : null,
    })
  }
  if (!lines.length) errors.push('Aucune opération lue dans le fichier.')
  return { lines, skipped, errors, columns: map as Record<string, number> }
}

export const parseStatementCsv = (text: string) => parseStatementRows(splitCsv(text))

/** Empreinte d'une opération, pour ne pas importer deux fois la même ligne. */
export const lineFingerprint = (l: { date: Date | string; debit: unknown; credit: unknown; label: string }) =>
  `${new Date(l.date).toISOString().slice(0, 10)}|${r3(Number(l.debit))}|${r3(Number(l.credit))}|${normalize(l.label).slice(0, 60)}`

// ─── Rapprochement ───────────────────────────────────────────────────────────

export interface StatementLineRef { id: string; date: Date | string; label: string; reference?: string | null; debit: unknown; credit: unknown }
export interface JournalLineRef { id: string; date: Date | string; debit: unknown; credit: unknown; text: string }
export interface OpenInvoiceRef { id: string; number: string; clientName: string; remaining: unknown }

export interface Match { statementLineId: string; journalLineId: string; score: number }
export interface InvoiceSuggestion { statementLineId: string; invoiceId: string; invoiceNumber: string; clientName: string; amount: number; rsAmount: number; score: number }

/** Mouvement d'argent signé : positif = entrée. */
export const statementAmount = (l: { debit: unknown; credit: unknown }) => r3(Number(l.credit) - Number(l.debit))
export const journalAmount = (l: { debit: unknown; credit: unknown }) => r3(Number(l.debit) - Number(l.credit))

const tokens = (s: string) => new Set(normalize(s).split(' ').filter(t => t.length >= 3))
/** Un numéro de document (contenant un chiffre) de `text` apparaît-il dans `label` ? */
function sharesReference(label: string, text: string): boolean {
  const l = normalize(label).replace(/ /g, '')
  for (const t of tokens(text)) if (/\d/.test(t) && t.length >= 4 && l.includes(t)) return true
  return false
}

/** Score d'un couple ligne de relevé / ligne d'écriture (0 = incompatible). */
export function scoreJournalMatch(s: StatementLineRef, j: JournalLineRef): number {
  if (Math.abs(statementAmount(s) - journalAmount(j)) > 0.0005) return 0
  const days = Math.abs(Math.round((new Date(s.date).getTime() - new Date(j.date).getTime()) / DAY))
  const ref = sharesReference(`${s.label} ${s.reference ?? ''}`, j.text)
  if (days > (ref ? 45 : 10)) return 0
  return Math.max(1, 70 - days * 4) + (ref ? 30 : 0)
}

/**
 * Rapprochements sûrs : pour chaque ligne de relevé, la meilleure écriture de même montant, retenue seulement
 * si elle devance nettement la suivante (écart ≥ 15 points) et si elle n'est pas aussi la meilleure d'une autre ligne.
 */
export function autoMatch(statement: StatementLineRef[], journal: JournalLineRef[], minScore = 50): Match[] {
  const pairs: Match[] = []
  const bestByStatement = new Map<string, Match[]>()
  for (const s of statement) {
    const scored = journal.map(j => ({ statementLineId: s.id, journalLineId: j.id, score: scoreJournalMatch(s, j) })).filter(m => m.score > 0).sort((a, b) => b.score - a.score)
    bestByStatement.set(s.id, scored)
  }
  const usedJournal = new Set<string>()
  const ordered = [...bestByStatement.entries()].map(([id, c]) => ({ id, c })).filter(x => x.c.length).sort((a, b) => b.c[0].score - a.c[0].score)
  for (const { c } of ordered) {
    const avail = c.filter(m => !usedJournal.has(m.journalLineId))
    if (!avail.length || avail[0].score < minScore) continue
    if (avail[1] && avail[0].score - avail[1].score < 15) continue
    // la même écriture convient-elle aussi bien à une autre ligne du relevé ? → ambigu, on laisse à l'utilisateur
    const rival = [...bestByStatement.values()].some(o => o[0]?.statementLineId !== avail[0].statementLineId &&
      o.some(m => m.journalLineId === avail[0].journalLineId && avail[0].score - m.score < 15))
    if (rival) continue
    usedJournal.add(avail[0].journalLineId)
    pairs.push(avail[0])
  }
  return pairs
}

/**
 * Propositions de lettrage d'un encaissement avec une facture ouverte : montant égal au reste dû, ou reste dû
 * diminué d'une retenue à la source (0,5 % à 3 %) quand le numéro de facture figure dans le libellé.
 */
export function suggestInvoices(statement: StatementLineRef[], invoices: OpenInvoiceRef[], max = 3): InvoiceSuggestion[] {
  const out: InvoiceSuggestion[] = []
  for (const s of statement) {
    const amount = statementAmount(s)
    if (amount <= 0) continue
    const text = `${s.label} ${s.reference ?? ''}`
    const label = normalize(text)
    const cands: InvoiceSuggestion[] = []
    for (const inv of invoices) {
      const rest = r3(Number(inv.remaining))
      if (rest <= 0) continue
      const numberIn = sharesReference(text, inv.number)
      const clientIn = [...tokens(inv.clientName)].some(t => t.length >= 4 && label.includes(t))
      let rs = 0, score = 0
      if (Math.abs(rest - amount) <= 0.0005) score = 50
      else if (numberIn && amount < rest && amount / rest >= 0.97 && amount / rest <= 0.995) { rs = r3(rest - amount); score = 40 }
      else if (numberIn && amount < rest) score = 25 // règlement partiel
      else continue
      score += (numberIn ? 40 : 0) + (clientIn ? 20 : 0)
      if (score < 50) continue
      cands.push({ statementLineId: s.id, invoiceId: inv.id, invoiceNumber: inv.number, clientName: inv.clientName, amount, rsAmount: rs, score })
    }
    out.push(...cands.sort((a, b) => b.score - a.score).slice(0, max))
  }
  return out
}

/** Compte de contrepartie proposé pour une opération sans pièce (frais, agios…). */
export function suggestAccount(l: { label: string; debit: unknown; credit: unknown }): { account: string; reason: string } | null {
  const s = normalize(l.label)
  const out = statementAmount(l) < 0
  if (out && /\b(agios?|interets? debiteurs?|int deb)\b/.test(s)) return { account: '651', reason: 'Agios et intérêts' }
  if (out && /\b(frais|commissions?|com|tenue de compte|cotisation carte|abonnement)\b/.test(s)) return { account: '627', reason: 'Frais bancaires' }
  if (!out && /\b(interets? crediteurs?|remuneration)\b/.test(s)) return { account: '75', reason: 'Intérêts créditeurs' }
  return null
}
