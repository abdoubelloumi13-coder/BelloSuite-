/**
 * Assistant de gestion (pur, testable) : questions sur l'activité de l'entreprise, imputation comptable
 * suggérée et relance client rédigée. Le modèle ne reçoit qu'un instantané de chiffres calculés par
 * BelloSuite (jamais d'accès direct à la base) et doit répondre à partir de ces seuls chiffres.
 * Sans fournisseur disponible, chaque fonction a un repli déterministe.
 */
import { z } from 'zod'

export type Lang = 'fr' | 'ar' | 'en'
export const detectLang = (q: string): Lang => (/[\u0600-\u06FF]/.test(q) ? 'ar' : /\b(the|who|what|how|which|my|owes?)\b/i.test(q) ? 'en' : 'fr')

const r3 = (x: number) => Math.round(x * 1000) / 1000
export const fmtDt = (n: number) => `${r3(n).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT`

// ─── Instantané ─────────────────────────────────────────────────────────────

export interface Debtor { client: string; amount: number; overdue: number; oldestDueDays: number | null; invoices: number }
export interface Snapshot {
  date: string
  company: string
  modules: string[]
  revenue?: { monthHT: number; previousMonthHT: number; yearHT: number; monthLabel: string }
  margin?: { monthHT: number; costHT: number; marginHT: number; ratePercent: number | null; linesWithoutCost: number }
  receivables?: { total: number; overdue: number; count: number; topDebtors: Debtor[] }
  payables?: { total: number; count: number; topSuppliers: Array<{ supplier: string; amount: number }> }
  topClientsYear?: Array<{ client: string; revenueHT: number }>
  topProductsMonth?: Array<{ product: string; quantity: number; revenueHT: number }>
  cash?: { balance: number }
  vat?: { period: string; toPay: number; credit: number }
  payroll?: { period: string; gross: number; employees: number }
  stockAlerts?: Array<{ product: string; stock: number; min: number }>
}

export interface MarginLine { quantity: unknown; totalHT: unknown; purchasePrice: unknown; sign: 1 | -1 }
/** Marge brute estimée : CA HT des lignes − quantité × prix d'achat de la fiche article. */
export function computeMargin(lines: MarginLine[]) {
  let revenue = 0, cost = 0, missing = 0
  for (const l of lines) {
    const ht = Number(l.totalHT) || 0, q = Number(l.quantity) || 0, pp = Number(l.purchasePrice)
    revenue += l.sign * ht
    if (Number.isFinite(pp) && pp > 0) cost += l.sign * q * pp
    else missing++
  }
  const margin = revenue - cost
  return { monthHT: r3(revenue), costHT: r3(cost), marginHT: r3(margin), ratePercent: revenue > 0 ? Math.round((margin / revenue) * 1000) / 10 : null, linesWithoutCost: missing }
}

export interface OpenInvoiceRow { client: string; totalTTC: unknown; settled: unknown; dueDate: Date | null }
export function debtors(rows: OpenInvoiceRow[], now = new Date(), top = 10) {
  const by = new Map<string, Debtor>()
  let total = 0, overdue = 0, count = 0
  for (const r of rows) {
    const rest = r3((Number(r.totalTTC) || 0) - (Number(r.settled) || 0))
    if (rest <= 0.0005) continue
    count++; total += rest
    const d = by.get(r.client) ?? { client: r.client, amount: 0, overdue: 0, oldestDueDays: null, invoices: 0 }
    d.amount = r3(d.amount + rest); d.invoices++
    if (r.dueDate && r.dueDate < now) {
      const days = Math.floor((now.getTime() - r.dueDate.getTime()) / 86_400_000)
      d.overdue = r3(d.overdue + rest); overdue += rest
      d.oldestDueDays = Math.max(d.oldestDueDays ?? 0, days)
    }
    by.set(r.client, d)
  }
  return { total: r3(total), overdue: r3(overdue), count, topDebtors: [...by.values()].sort((a, b) => b.amount - a.amount).slice(0, top) }
}

// ─── Questions ──────────────────────────────────────────────────────────────

export const askSchema = z.object({ question: z.string().trim().min(3).max(1000), history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(2000) })).max(6).optional() })

export function askSystemPrompt(lang: Lang) {
  const l = lang === 'ar' ? 'en arabe' : lang === 'en' ? 'en anglais' : 'en français'
  return `Tu es l'assistant de gestion de BelloSuite, ERP d'une entreprise tunisienne. Réponds ${l}, en 6 phrases au plus.
Règles :
1. Utilise UNIQUEMENT les chiffres de l'instantané JSON fourni. N'invente aucun chiffre, client, produit ou date.
2. Si l'instantané ne contient pas l'information (module absent, rubrique manquante), dis-le simplement et indique quel écran de BelloSuite consulter.
3. Montants en dinars tunisiens avec 3 décimales (ex. 1 250,500 DT). Cite les noms exactement.
4. Pas de conseil fiscal ou juridique engageant : renvoie vers l'assistant fiscal ou un expert-comptable.
5. Termine, si utile, par une action concrète (relancer tel client, réapprovisionner tel article).`
}

export function askUserPrompt(question: string, snapshot: Snapshot) {
  return `Instantané de l'entreprise (JSON) :\n${JSON.stringify(snapshot)}\n\nQuestion : ${question}`
}

/** Réponse sans IA : repère quelques intentions courantes et lit l'instantané. */
export function fallbackAnswer(question: string, s: Snapshot): string {
  const q = question.toLowerCase()
  const parts: string[] = []
  if (/(doit|dette|impay|créan|creanc|owe|debt|يدين|ديون|مستحق)/.test(q) && s.receivables) {
    const top = s.receivables.topDebtors.slice(0, 5).map(d => `${d.client} : ${fmtDt(d.amount)}${d.overdue > 0 ? ` (dont ${fmtDt(d.overdue)} échu)` : ''}`)
    parts.push(top.length ? `Créances ouvertes : ${fmtDt(s.receivables.total)}, dont ${fmtDt(s.receivables.overdue)} échu. Plus gros débiteurs : ${top.join(' ; ')}.` : 'Aucune créance client ouverte.')
  }
  if (/(marge|margin|هامش|ربح)/.test(q) && s.margin) {
    parts.push(`Marge brute estimée du mois : ${fmtDt(s.margin.marginHT)}${s.margin.ratePercent !== null ? ` (${s.margin.ratePercent} % du CA HT)` : ''}.`)
  }
  if (/(chiffre|ca\b|vente|revenue|sales|رقم|مبيعات)/.test(q) && s.revenue) {
    parts.push(`CA HT de ${s.revenue.monthLabel} : ${fmtDt(s.revenue.monthHT)} (mois précédent : ${fmtDt(s.revenue.previousMonthHT)}, année : ${fmtDt(s.revenue.yearHT)}).`)
  }
  if (/(trésor|tresor|caisse|banque|cash|سيولة|خزينة)/.test(q) && s.cash) parts.push(`Trésorerie comptable : ${fmtDt(s.cash.balance)}.`)
  if (/(tva|vat|أداء)/.test(q) && s.vat) parts.push(`TVA de ${s.vat.period} : ${fmtDt(s.vat.toPay)} à payer${s.vat.credit > 0 ? `, crédit ${fmtDt(s.vat.credit)}` : ''}.`)
  if (/(stock|rupture|réappro|مخزون)/.test(q) && s.stockAlerts) parts.push(s.stockAlerts.length ? `Articles sous le minimum : ${s.stockAlerts.slice(0, 8).map(a => `${a.product} (${a.stock}/${a.min})`).join(', ')}.` : 'Aucun article sous le stock minimum.')
  if (!parts.length) {
    if (s.revenue) parts.push(`CA HT de ${s.revenue.monthLabel} : ${fmtDt(s.revenue.monthHT)}.`)
    if (s.receivables) parts.push(`Créances ouvertes : ${fmtDt(s.receivables.total)}.`)
    if (s.cash) parts.push(`Trésorerie : ${fmtDt(s.cash.balance)}.`)
  }
  return parts.join('\n')
}

// ─── Imputation comptable ───────────────────────────────────────────────────

export const imputeSchema = z.object({
  description: z.string().trim().min(3).max(500),
  amountTTC: z.coerce.number().positive().max(1e10).optional(),
  vatRate: z.coerce.number().min(0).max(30).optional(),
  counterpart: z.string().trim().max(120).optional(),
})

const imputationOut = z.object({
  lines: z.array(z.object({ account: z.string().regex(/^\d{2,10}$/), side: z.enum(['D', 'C']), label: z.string().max(120).optional(), amount: z.coerce.number().min(0).optional() })).min(2).max(8),
  explanation: z.string().max(600).optional(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
})
export type Imputation = z.infer<typeof imputationOut>

export function imputeSystemPrompt() {
  return `Tu es expert-comptable tunisien (système comptable des entreprises, plan de comptes tunisien).
Propose l'écriture d'une opération. Réponds en JSON strict :
{"lines":[{"account":"6061","side":"D","label":"...","amount":100.000}],"explanation":"une ou deux phrases en français","confidence":"high|medium|low"}
Règles : n'utilise QUE des numéros de comptes de la liste fournie ; total des débits = total des crédits ;
TVA déductible sur achats en 4366, collectée en 4367 (si présents dans la liste) ; fournisseurs 401, clients 411 ;
si le montant est inconnu, omets "amount". Si l'opération est ambiguë, confidence = "low" et explique pourquoi.`
}

export function imputeUserPrompt(input: z.infer<typeof imputeSchema>, accounts: Array<{ number: string; name: string }>) {
  const list = accounts.map(a => `${a.number} ${a.name}`).join('\n')
  return `Plan de comptes de l'entreprise :\n${list}\n\nOpération : ${input.description}${input.amountTTC ? `\nMontant TTC : ${input.amountTTC.toFixed(3)} DT` : ''}${input.vatRate !== undefined ? `\nTaux de TVA : ${input.vatRate} %` : ''}${input.counterpart ? `\nTiers : ${input.counterpart}` : ''}`
}

function extractJson(raw: string): unknown {
  const t = raw.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '')
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { return JSON.parse(t.slice(a, b + 1)) } catch { return null }
}

/** Valide la proposition : comptes existants (ou parent existant), équilibre si les montants sont donnés. */
export function parseImputation(raw: string, accounts: Array<{ number: string; name: string }>): (Imputation & { lines: Array<Imputation['lines'][number] & { accountName: string }>; balanced: boolean | null }) | null {
  const parsed = imputationOut.safeParse(extractJson(raw))
  if (!parsed.success) return null
  const names = new Map(accounts.map(a => [a.number, a.name]))
  const resolve = (n: string) => {
    if (names.has(n)) return { number: n, name: names.get(n)! }
    // compte plus détaillé que le plan : on retient le parent existant le plus proche
    for (let k = n.length - 1; k >= 2; k--) { const p = n.slice(0, k); if (names.has(p)) return { number: p, name: names.get(p)! } }
    return null
  }
  const lines = []
  for (const l of parsed.data.lines) {
    const acc = resolve(l.account)
    if (!acc) return null
    lines.push({ ...l, account: acc.number, accountName: acc.name, amount: l.amount !== undefined ? r3(l.amount) : undefined })
  }
  if (!lines.some(l => l.side === 'D') || !lines.some(l => l.side === 'C')) return null
  const withAmounts = lines.every(l => l.amount !== undefined)
  const balanced = withAmounts ? Math.abs(lines.reduce((s, l) => s + (l.side === 'D' ? 1 : -1) * (l.amount ?? 0), 0)) < 0.002 : null
  return { ...parsed.data, lines, balanced }
}

// ─── Relance client ─────────────────────────────────────────────────────────

export const reminderSchema = z.object({
  clientId: z.string().min(1).max(60),
  tone: z.enum(['cordial', 'firm', 'formal_notice']).default('cordial'),
  channel: z.enum(['email', 'sms', 'whatsapp']).default('email'),
  lang: z.enum(['fr', 'ar', 'en']).default('fr'),
})
export type ReminderInput = z.infer<typeof reminderSchema>
export interface ReminderInvoice { number: string; date: string; dueDate: string | null; rest: number; daysLate: number }

export function reminderPrompt(i: ReminderInput, company: string, client: string, invoices: ReminderInvoice[]) {
  const tone = i.tone === 'cordial' ? 'courtois et bienveillant (simple rappel)' : i.tone === 'firm' ? 'ferme mais poli (deuxième relance)' : 'formel : mise en demeure avant recouvrement, sans menace excessive'
  const len = i.channel === 'email' ? 'un e-mail avec un objet (ligne « Objet : ») puis le corps, 150 mots au plus' : 'un message court de 400 caractères au plus, sans objet'
  const lang = i.lang === 'ar' ? 'en arabe' : i.lang === 'en' ? 'en anglais' : 'en français'
  return {
    system: `Tu rédiges des relances de paiement pour une entreprise tunisienne. Ton ${tone}. Écris ${lang}, ${len}.
Cite exactement les numéros de factures et montants fournis (dinars, 3 décimales). N'invente ni pénalité, ni taux, ni date limite non fournis. Signe au nom de l'entreprise.`,
    user: `Entreprise : ${company}\nClient : ${client}\nFactures impayées :\n${invoices.map(f => `- ${f.number} du ${f.date}, échéance ${f.dueDate ?? 'non fixée'}, reste dû ${f.rest.toFixed(3)} DT${f.daysLate > 0 ? `, ${f.daysLate} jours de retard` : ''}`).join('\n')}\nTotal : ${r3(invoices.reduce((s, f) => s + f.rest, 0)).toFixed(3)} DT`,
  }
}

export function splitSubject(text: string): { subject: string | null; body: string } {
  const m = text.match(/^\s*(?:\*\*)?(?:objet|subject|الموضوع)\s*:?\s*(?:\*\*)?\s*:?\s*(.+)\n+([\s\S]*)$/i)
  return m ? { subject: m[1].replace(/\*\*/g, '').trim(), body: m[2].trim() } : { subject: null, body: text.trim() }
}

/** Modèle sans IA. */
export function fallbackReminder(i: ReminderInput, company: string, client: string, invoices: ReminderInvoice[]) {
  const total = r3(invoices.reduce((s, f) => s + f.rest, 0))
  const list = invoices.map(f => `- facture ${f.number} du ${f.date} : ${fmtDt(f.rest)}`).join('\n')
  const opening = i.tone === 'cordial' ? 'Sauf erreur de notre part, les factures suivantes restent impayées :'
    : i.tone === 'firm' ? 'Malgré notre précédent rappel, les factures suivantes restent impayées :'
    : 'Par la présente, nous vous mettons en demeure de régler les factures suivantes, restées impayées malgré nos relances :'
  const close = i.tone === 'formal_notice' ? 'À défaut de règlement sous huit jours, nous serons contraints d\u2019engager une procédure de recouvrement.' : 'Nous vous remercions de bien vouloir procéder au règlement ou de nous contacter en cas de question.'
  if (i.channel !== 'email') return { subject: null, body: `${company} : ${client}, ${invoices.length} facture(s) impayée(s) pour ${fmtDt(total)}. ${close}` }
  return {
    subject: `${i.tone === 'formal_notice' ? 'Mise en demeure' : 'Relance'} : factures impayées (${fmtDt(total)})`,
    body: `Bonjour,\n\n${opening}\n${list}\n\nTotal dû : ${fmtDt(total)}.\n\n${close}\n\nCordialement,\n${company}`,
  }
}
