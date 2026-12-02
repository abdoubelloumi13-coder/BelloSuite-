import { buildForecast, receivableEvents, payrollEvents } from '@/lib/cash-forecast'

const now = new Date(2026, 11, 2, 10) // mercredi 2 décembre 2026

describe('trésorerie prévisionnelle', () => {
  it('place les créances : à échéance, en retard récent sous 14 j, douteuses exclues', () => {
    const r = receivableEvents([
      { label: 'A', amount: 100, dueDate: new Date(2026, 11, 20) },
      { label: 'B', amount: 50, dueDate: new Date(2026, 10, 20) },   // 12 j de retard
      { label: 'C', amount: 70, dueDate: new Date(2026, 7, 1) },     // > 60 j
      { label: 'D', amount: 30, dueDate: null },
      { label: 'E', amount: 0, dueDate: null },
    ], now)
    expect(r.doubtful).toBe(70)
    expect(r.events.map(e => [e.label, e.date.getDate(), e.date.getMonth()])).toEqual([
      ['A', 20, 11], ['B', 16, 11], ['D', 1, 0],
    ])
  })

  it('paie : salaires fin de mois, retenues le 28, CNSS le 15 après le trimestre', () => {
    const ev = payrollEvents({ net: 1000, withholding: 200, cnss: 300 }, now, new Date(2027, 2, 1))
    const fmt = ev.map(e => `${e.category}:${e.date.getFullYear()}-${e.date.getMonth() + 1}-${e.date.getDate()}:${e.amount}`)
    expect(fmt).toEqual([
      'salaires:2026-12-31:-1000', 'retenues:2026-12-28:-200',
      'salaires:2027-1-31:-1000', 'retenues:2027-1-28:-200', 'cnss:2027-1-15:-900',
      'salaires:2027-2-28:-1000', 'retenues:2027-2-28:-200',
    ])
  })

  it('cumule par semaine et signale le premier jour négatif', () => {
    const f = buildForecast({
      now, opening: 500, horizonDays: 28,
      receivables: [{ label: 'R', amount: 300, dueDate: new Date(2026, 11, 20) }],
      payables: [{ label: 'P', amount: 900, dueDate: new Date(2026, 11, 10) }, { label: 'Vieux', amount: 100, dueDate: new Date(2026, 10, 1) }],
      vat: { amount: 50, dueDate: new Date(2026, 11, 28, 23) },
    })
    expect(f.weeks).toHaveLength(4)
    expect(f.weeks[0]).toMatchObject({ outflows: 100, balance: 400 })
    expect(f.weeks[1]).toMatchObject({ outflows: 900, balance: -500 })
    expect(f.firstNegative).toBe('2026-12-10')
    expect(f.lowest).toEqual({ balance: -500, date: '2026-12-10' })
    expect(f.closing).toBe(-250)
    expect(f.totals).toEqual({ fournisseurs: -1000, clients: 300, tva: -50 })
    expect(f.biggest[0]).toMatchObject({ label: 'P', amount: -900 })
  })
})
