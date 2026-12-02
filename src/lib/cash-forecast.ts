/**
 * Trésorerie prévisionnelle (pur, testable sans base) : flux attendus sur un horizon (90 jours par défaut),
 * regroupés par semaine, à partir de la trésorerie d'ouverture (comptes 53 à 58).
 *
 * Hypothèses, affichées à l'utilisateur :
 *  - créances clients : reste dû à l'échéance ; sans échéance, à +30 jours ; en retard de 60 jours au plus,
 *    attendues dans les 14 jours ; au-delà de 60 jours de retard, exclues (« douteuses ») ;
 *  - dettes fournisseurs : à l'échéance (date de facture + délai) ; en retard, payées la première semaine ;
 *  - paie : salaires nets le dernier jour de chaque mois, retenues IRPP/CSS le mois suivant à la date
 *    de déclaration, CNSS (parts salariale et patronale) le 15 du mois qui suit chaque trimestre ;
 *    sur la base du dernier mois de paie calculé ;
 *  - TVA : seule la déclaration déjà calculée (mois précédent) est prise en compte.
 */
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
export const r3 = (x: number) => { const v = Math.round(x * 1000) / 1000; return Object.is(v, -0) ? 0 : v }
const DAY = 86_400_000

export type FlowCategory = 'clients' | 'fournisseurs' | 'salaires' | 'retenues' | 'cnss' | 'tva' | 'autres'

export interface FlowEvent {
  date: Date
  amount: number // positif = encaissement, négatif = décaissement
  category: FlowCategory
  label: string
  /** Date d'origine (échéance) quand l'événement a été replacé (retard). */
  originalDate?: Date
}

export interface OpenItem { label: string; amount: unknown; dueDate: Date | string | null }

export interface PayrollBasis {
  /** Net à payer du dernier mois calculé. */
  net: unknown
  /** IRPP + CSS retenus. */
  withholding: unknown
  /** CNSS salariale + patronale (mensuelle). */
  cnss: unknown
}

export interface ForecastInput {
  now: Date
  opening: unknown
  receivables: OpenItem[]
  payables: OpenItem[]
  payroll?: PayrollBasis | null
  vat?: { amount: unknown; dueDate: Date } | null
  /** Jour limite de la déclaration mensuelle : 28 pour une société (20 si elle télédéclare), 15 pour une personne physique. */
  withholdingDay?: number
  horizonDays?: number
}

export interface ForecastWeek {
  index: number
  start: string
  end: string
  inflows: number
  outflows: number
  net: number
  balance: number
  byCategory: Partial<Record<FlowCategory, number>>
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (d: Date, k: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + k)

/** Place les créances clients dans le temps (voir hypothèses). */
export function receivableEvents(items: OpenItem[], now: Date): { events: FlowEvent[]; doubtful: number } {
  const today = startOfDay(now)
  const events: FlowEvent[] = []
  let doubtful = 0
  for (const i of items) {
    const amount = r3(n(i.amount))
    if (amount <= 0) continue
    if (!i.dueDate) { events.push({ date: addDays(today, 30), amount, category: 'clients', label: i.label }); continue }
    const due = startOfDay(new Date(i.dueDate))
    const late = Math.round((today.getTime() - due.getTime()) / DAY)
    if (late <= 0) events.push({ date: due, amount, category: 'clients', label: i.label })
    else if (late <= 60) events.push({ date: addDays(today, 14), amount, category: 'clients', label: i.label, originalDate: due })
    else doubtful += amount
  }
  return { events, doubtful: r3(doubtful) }
}

export function payableEvents(items: OpenItem[], now: Date): FlowEvent[] {
  const today = startOfDay(now)
  return items.filter(i => n(i.amount) > 0).map(i => {
    const due = i.dueDate ? startOfDay(new Date(i.dueDate)) : addDays(today, 30)
    return due < today
      ? { date: today, amount: -r3(n(i.amount)), category: 'fournisseurs' as const, label: i.label, originalDate: due }
      : { date: due, amount: -r3(n(i.amount)), category: 'fournisseurs' as const, label: i.label }
  })
}

/** Salaires, retenues et CNSS sur l'horizon, à partir d'un mois de paie type. */
export function payrollEvents(p: PayrollBasis, now: Date, end: Date, withholdingDay = 28): FlowEvent[] {
  const net = r3(n(p.net)), wh = r3(n(p.withholding)), cnss = r3(n(p.cnss))
  const today = startOfDay(now)
  const out: FlowEvent[] = []
  const inRange = (d: Date) => d >= today && d <= end
  for (let m = 0; m <= 4; m++) {
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + m + 1, 0)
    if (net > 0 && inRange(monthEnd)) out.push({ date: monthEnd, amount: -net, category: 'salaires', label: 'Salaires nets' })
    const whDate = new Date(today.getFullYear(), today.getMonth() + m, withholdingDay)
    if (wh > 0 && inRange(whDate)) out.push({ date: whDate, amount: -wh, category: 'retenues', label: 'Retenues IRPP et CSS' })
    const month = today.getMonth() + m // 0 = janvier
    const cnssDate = new Date(today.getFullYear(), month, 15)
    if (cnss > 0 && cnssDate.getMonth() % 3 === 0 && inRange(cnssDate)) out.push({ date: cnssDate, amount: -r3(cnss * 3), category: 'cnss', label: 'CNSS du trimestre' })
  }
  return out
}

export function buildForecast(input: ForecastInput) {
  const horizon = input.horizonDays ?? 90
  const today = startOfDay(input.now)
  const end = addDays(today, horizon - 1)
  const rec = receivableEvents(input.receivables, input.now)
  const events: FlowEvent[] = [
    ...rec.events,
    ...payableEvents(input.payables, input.now),
    ...(input.payroll ? payrollEvents(input.payroll, input.now, end, input.withholdingDay) : []),
  ]
  if (input.vat && n(input.vat.amount) > 0) {
    const d = startOfDay(input.vat.dueDate)
    events.push({ date: d < today ? today : d, amount: -r3(n(input.vat.amount)), category: 'tva', label: 'TVA à payer' })
  }
  const inHorizon = events.filter(e => e.date <= end).sort((a, b) => a.date.getTime() - b.date.getTime())
  const beyond = events.filter(e => e.date > end)

  const opening = r3(n(input.opening))
  const weeks: ForecastWeek[] = []
  let balance = opening
  let lowest = { balance: opening, date: iso(today) }
  let firstNegative: string | null = opening < 0 ? iso(today) : null
  const nWeeks = Math.ceil(horizon / 7)
  for (let w = 0; w < nWeeks; w++) {
    const s = addDays(today, w * 7)
    const e = w === nWeeks - 1 ? end : addDays(today, w * 7 + 6)
    const evs = inHorizon.filter(x => x.date >= s && x.date <= e)
    const byCategory: Partial<Record<FlowCategory, number>> = {}
    let inflows = 0, outflows = 0
    for (const x of evs) {
      if (x.amount >= 0) inflows += x.amount; else outflows += -x.amount
      byCategory[x.category] = r3((byCategory[x.category] ?? 0) + x.amount)
      balance = r3(balance + x.amount)
      if (balance < lowest.balance) lowest = { balance, date: iso(x.date) }
      if (balance < 0 && !firstNegative) firstNegative = iso(x.date)
    }
    weeks.push({ index: w + 1, start: iso(s), end: iso(e), inflows: r3(inflows), outflows: r3(outflows), net: r3(inflows - outflows), balance, byCategory })
  }

  const totals: Partial<Record<FlowCategory, number>> = {}
  for (const x of inHorizon) totals[x.category] = r3((totals[x.category] ?? 0) + x.amount)
  const biggest = [...inHorizon].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 10)
    .map(x => ({ date: iso(x.date), amount: x.amount, category: x.category, label: x.label, late: !!x.originalDate }))

  return {
    from: iso(today), to: iso(end), opening,
    closing: balance,
    totalIn: r3(inHorizon.filter(x => x.amount > 0).reduce((s, x) => s + x.amount, 0)),
    totalOut: r3(-inHorizon.filter(x => x.amount < 0).reduce((s, x) => s + x.amount, 0)),
    lowest, firstNegative, weeks, totals, biggest,
    doubtfulReceivables: rec.doubtful,
    beyondHorizon: r3(beyond.reduce((s, x) => s + x.amount, 0)),
  }
}

export type Forecast = ReturnType<typeof buildForecast>
