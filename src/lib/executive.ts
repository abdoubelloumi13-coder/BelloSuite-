/**
 * Tableau de bord dirigeant (pur, testable sans base) : chiffre d'affaires du mois, impayés par ancienneté,
 * trésorerie (comptes de classe 5), TVA à payer et date limite, alertes de stock, encaissements attendus à 30 jours.
 */
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const r3 = (x: number) => Math.round(x * 1000) / 1000
const DAY = 86_400_000

export interface SaleDoc { type: string; subtotalHT: unknown; date: Date | string }
export interface PosDoc { type: string; subtotalHT: unknown; createdAt: Date | string }

/** CA HT d'une période : factures moins avoirs, plus ventes caisse moins retours. */
export function revenueHT(invoices: SaleDoc[], pos: PosDoc[], start: Date, end: Date): { invoices: number; pos: number; total: number } {
  const inRange = (d: Date | string) => { const t = new Date(d).getTime(); return t >= start.getTime() && t <= end.getTime() }
  const inv = invoices.filter(i => inRange(i.date)).reduce((s, i) => s + (i.type === 'CREDIT_NOTE' ? -1 : 1) * n(i.subtotalHT), 0)
  const p = pos.filter(o => inRange(o.createdAt)).reduce((s, o) => s + (o.type === 'RETURN' ? -1 : 1) * n(o.subtotalHT), 0)
  return { invoices: r3(inv), pos: r3(p), total: r3(inv + p) }
}

export function changePercent(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

export interface OpenInvoice { totalTTC: unknown; amountSettled?: unknown; dueDate: Date | string | null; clientName: string }

/** Impayés : reste dû (TTC - soldé), par ancienneté de retard, et principaux débiteurs. */
export function receivables(open: OpenInvoice[], now = new Date()) {
  const buckets = { notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 }
  const byClient = new Map<string, number>()
  let total = 0, overdue = 0, overdueCount = 0, dueNext30 = 0
  for (const i of open) {
    const rest = Math.max(0, n(i.totalTTC) - n(i.amountSettled))
    if (rest <= 0) continue
    total += rest
    byClient.set(i.clientName, (byClient.get(i.clientName) ?? 0) + rest)
    const due = i.dueDate ? new Date(i.dueDate).getTime() : null
    const late = due === null ? 0 : Math.floor((now.getTime() - due) / DAY)
    if (due === null || late <= 0) {
      buckets.notDue += rest
      if (due !== null && due - now.getTime() <= 30 * DAY) dueNext30 += rest
      continue
    }
    overdue += rest; overdueCount++
    if (late <= 30) buckets.d0_30 += rest
    else if (late <= 60) buckets.d31_60 += rest
    else if (late <= 90) buckets.d61_90 += rest
    else buckets.d90plus += rest
  }
  const topDebtors = [...byClient.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, amount]) => ({ name, amount: r3(amount) }))
  return {
    total: r3(total), overdue: r3(overdue), overdueCount, dueNext30: r3(dueNext30),
    buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, r3(v)])) as typeof buckets,
    topDebtors,
  }
}

/** Solde de trésorerie : débit - crédit des comptes de classe 5 (banques 532, caisse 54…). */
export function cashBalance(lines: Array<{ accountNumber: string; debit: unknown; credit: unknown }>) {
  const by = new Map<string, number>()
  for (const l of lines) {
    if (!l.accountNumber.startsWith('5')) continue
    const key = l.accountNumber.slice(0, 3)
    by.set(key, (by.get(key) ?? 0) + n(l.debit) - n(l.credit))
  }
  const total = [...by.values()].reduce((s, v) => s + v, 0)
  return { total: r3(total), byAccount: [...by.entries()].sort().map(([account, balance]) => ({ account, balance: r3(balance) })), hasData: lines.some(l => l.accountNumber.startsWith('5')) }
}

/**
 * Déclaration de TVA à déposer : celle du mois précédent, avant le 28 du mois en cours
 * (personnes morales, Tunisie). Renvoie la période, la date limite et les jours restants.
 */
export function vatDeadline(now = new Date()) {
  const period = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const deadline = new Date(now.getFullYear(), now.getMonth(), 28, 23, 59, 59)
  const daysLeft = Math.ceil((deadline.getTime() - now.getTime()) / DAY)
  return { month: period.getMonth() + 1, year: period.getFullYear(), deadline, daysLeft }
}

export interface StockItem { name: string; currentStock: unknown; minStock: unknown }

export function stockAlerts(products: StockItem[]) {
  const out = products.filter(p => n(p.currentStock) <= 0)
  const low = products.filter(p => n(p.currentStock) > 0 && n(p.minStock) > 0 && n(p.currentStock) <= n(p.minStock))
  return {
    outOfStock: out.length, lowStock: low.length,
    items: [...out.map(p => ({ name: p.name, stock: n(p.currentStock), min: n(p.minStock), out: true })), ...low.map(p => ({ name: p.name, stock: n(p.currentStock), min: n(p.minStock), out: false }))].slice(0, 6),
  }
}

export type AlertLevel = 'danger' | 'warning' | 'info'
export interface ExecAlert { level: AlertLevel; key: string; values?: Record<string, string | number>; href: string }

/** Alertes priorisées : ce que le dirigeant doit traiter en premier. */
export function buildAlerts(d: {
  vat?: { totalToPay: number; daysLeft: number; month: number; year: number } | null
  receivables?: { overdue: number; overdueCount: number; buckets: { d90plus: number } } | null
  stock?: { outOfStock: number; lowStock: number } | null
  cash?: { total: number; hasData: boolean } | null
}): ExecAlert[] {
  const a: ExecAlert[] = []
  if (d.vat && d.vat.totalToPay > 0 && d.vat.daysLeft >= 0) {
    a.push({ level: d.vat.daysLeft <= 5 ? 'danger' : 'warning', key: 'alert_vat', values: { amount: d.vat.totalToPay.toFixed(3), days: d.vat.daysLeft, period: `${String(d.vat.month).padStart(2, '0')}/${d.vat.year}` }, href: '/accounting/tva' })
  }
  if (d.receivables && d.receivables.buckets.d90plus > 0) a.push({ level: 'danger', key: 'alert_90', values: { amount: d.receivables.buckets.d90plus.toFixed(3) }, href: '/commercial/treasury' })
  if (d.receivables && d.receivables.overdueCount > 0) a.push({ level: 'warning', key: 'alert_overdue', values: { count: d.receivables.overdueCount, amount: d.receivables.overdue.toFixed(3) }, href: '/commercial/treasury' })
  if (d.cash && d.cash.hasData && d.cash.total < 0) a.push({ level: 'danger', key: 'alert_cash', values: { amount: d.cash.total.toFixed(3) }, href: '/accounting/ledger' })
  if (d.stock && d.stock.outOfStock > 0) a.push({ level: 'warning', key: 'alert_out', values: { count: d.stock.outOfStock }, href: '/stock' })
  if (d.stock && d.stock.lowStock > 0) a.push({ level: 'info', key: 'alert_low', values: { count: d.stock.lowStock }, href: '/stock' })
  return a
}
