import { revenueHT, changePercent, receivables, cashBalance, vatDeadline, stockAlerts, buildAlerts } from '@/lib/executive'

const now = new Date(2026, 11, 2, 10)

describe('vue dirigeant', () => {
  it('CA HT : factures - avoirs + caisse - retours, sur la période', () => {
    const inv = [{ type: 'INVOICE', subtotalHT: 1000, date: new Date(2026, 11, 1) }, { type: 'CREDIT_NOTE', subtotalHT: 200, date: new Date(2026, 11, 1) }, { type: 'INVOICE', subtotalHT: 999, date: new Date(2026, 10, 5) }]
    const pos = [{ type: 'SALE', subtotalHT: 50, createdAt: new Date(2026, 11, 2) }, { type: 'RETURN', subtotalHT: 10, createdAt: new Date(2026, 11, 2) }]
    expect(revenueHT(inv, pos, new Date(2026, 11, 1), now)).toEqual({ invoices: 800, pos: 40, total: 840 })
    expect(changePercent(110, 100)).toBe(10)
    expect(changePercent(10, 0)).toBeNull()
  })
  it('impayés : reste dû, ancienneté, débiteurs', () => {
    const r = receivables([
      { totalTTC: 1000, amountSettled: 400, dueDate: new Date(2026, 11, 20), clientName: 'A' },
      { totalTTC: 500, dueDate: new Date(2026, 10, 20), clientName: 'B' },
      { totalTTC: 300, dueDate: new Date(2026, 7, 1), clientName: 'A' },
      { totalTTC: 100, amountSettled: 100, dueDate: new Date(2026, 7, 1), clientName: 'C' },
    ], now)
    expect(r.total).toBe(1400)
    expect(r.overdue).toBe(800)
    expect(r.overdueCount).toBe(2)
    expect(r.dueNext30).toBe(600)
    expect(r.buckets).toMatchObject({ notDue: 600, d0_30: 500, d90plus: 300 })
    expect(r.topDebtors[0]).toEqual({ name: 'A', amount: 900 })
  })
  it('trésorerie : classe 5 seulement', () => {
    const c = cashBalance([{ accountNumber: '532100', debit: 1000, credit: 300 }, { accountNumber: '541', debit: 50, credit: 0 }, { accountNumber: '411', debit: 999, credit: 0 }])
    expect(c.total).toBe(750)
    expect(c.byAccount).toEqual([{ account: '532', balance: 700 }, { account: '541', balance: 50 }])
    expect(cashBalance([]).hasData).toBe(false)
  })
  it('TVA : mois précédent, avant le 28', () => {
    const v = vatDeadline(now)
    expect(v).toMatchObject({ month: 11, year: 2026, daysLeft: 27 })
    expect(vatDeadline(new Date(2026, 0, 10))).toMatchObject({ month: 12, year: 2025 })
  })
  it('stock et alertes priorisées', () => {
    const s = stockAlerts([{ name: 'X', currentStock: 0, minStock: 5 }, { name: 'Y', currentStock: 2, minStock: 5 }, { name: 'Z', currentStock: 9, minStock: 5 }])
    expect(s).toMatchObject({ outOfStock: 1, lowStock: 1 })
    const a = buildAlerts({ vat: { totalToPay: 120, daysLeft: 3, month: 11, year: 2026 }, receivables: { overdue: 800, overdueCount: 2, buckets: { d90plus: 300 } }, stock: s, cash: { total: -5, hasData: true } })
    expect(a.map(x => x.key)).toEqual(['alert_vat', 'alert_90', 'alert_overdue', 'alert_cash', 'alert_out', 'alert_low'])
    expect(a[0].level).toBe('danger')
    expect(buildAlerts({})).toEqual([])
  })
})
