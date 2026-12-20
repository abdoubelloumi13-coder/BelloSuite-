/** À-nouveaux (logique pure, src/lib/opening-entries.ts). */
import {
  buildOpeningLines, excludeOpeningEntries, nextPeriodBounds, openingEntriesWhere, openingReference, OPENING_REF_PREFIX,
} from '@/lib/opening-entries'

// Soldes débit − crédit à la fin d'un exercice clôturé (classes 6/7 soldées par la clôture → 131)
const closed = () => new Map<string, number>([
  ['101', -10000], // capital
  ['121', -2000], // report à nouveau créditeur
  ['131', -3000], // bénéfice de l'exercice
  ['2282', 8000], // matériel
  ['411', 4500],
  ['401', -1500],
  ['532', 4000],
  ['6061', 0],
  ['706', 0],
])

describe('buildOpeningLines', () => {
  it('mode REPORT : 13x porté en 121, classes 1 à 5 reportées, équilibré', () => {
    const r = buildOpeningLines(closed())
    expect(r.lines).toEqual([
      { accountNumber: '101', debit: 0, credit: 10000 },
      { accountNumber: '121', debit: 0, credit: 5000 },
      { accountNumber: '2282', debit: 8000, credit: 0 },
      { accountNumber: '401', debit: 0, credit: 1500 },
      { accountNumber: '411', debit: 4500, credit: 0 },
      { accountNumber: '532', debit: 4000, credit: 0 },
    ])
    expect(r).toMatchObject({ result: 3000, totalDebit: 16500, totalCredit: 16500, imbalance: 0, unclosedManagement: 0 })
  })

  it('mode KEEP : 13x reportés tels quels', () => {
    const r = buildOpeningLines(closed(), { mode: 'KEEP' })
    expect(r.lines.find(l => l.accountNumber === '131')).toEqual({ accountNumber: '131', debit: 0, credit: 3000 })
    expect(r.lines.find(l => l.accountNumber === '121')).toEqual({ accountNumber: '121', debit: 0, credit: 2000 })
    expect(r.result).toBe(0)
    expect(r.imbalance).toBe(0)
  })

  it('perte (135 débiteur) : 121 diminué, résultat négatif', () => {
    const m = new Map<string, number>([['101', -10000], ['135', 1000], ['532', 9000]])
    const r = buildOpeningLines(m)
    expect(r.lines).toEqual([
      { accountNumber: '101', debit: 0, credit: 10000 },
      { accountNumber: '121', debit: 1000, credit: 0 },
      { accountNumber: '532', debit: 9000, credit: 0 },
    ])
    expect(r.result).toBe(-1000)
  })

  it('signale les classes 6/7 non soldées sans les reporter', () => {
    const m = closed()
    m.set('6061', 250)
    const r = buildOpeningLines(m)
    expect(r.unclosedManagement).toBe(250)
    expect(r.lines.some(l => /^[67]/.test(l.accountNumber))).toBe(false)
  })

  it('ignore les soldes nuls et arrondit au millime', () => {
    const r = buildOpeningLines(new Map([['512', 0.0004], ['411', 10.0006], ['101', -10.0006]]))
    expect(r.lines).toEqual([
      { accountNumber: '101', debit: 0, credit: 10.001 },
      { accountNumber: '411', debit: 10.001, credit: 0 },
    ])
  })
})

describe('nextPeriodBounds', () => {
  it('exercice civil', () => {
    const b = nextPeriodBounds('2026-12-31T00:00:00Z')
    expect(b.name).toBe('2027')
    expect(b.startDate.toISOString().slice(0, 10)).toBe('2027-01-01')
    expect(b.endDate.toISOString().slice(0, 10)).toBe('2027-12-31')
  })
  it('exercice décalé', () => {
    const b = nextPeriodBounds('2027-06-30')
    expect(b.name).toBe('2027-07-01_2028-06-30')
  })
})

describe('filtres Prisma', () => {
  it('référence et exclusion des à-nouveaux', () => {
    expect(openingReference('p1')).toBe(`${OPENING_REF_PREFIX}p1`)
    expect(excludeOpeningEntries()).toEqual({ OR: [{ reference: null }, { NOT: { reference: { startsWith: 'ANOUVEAU:' } } }] })
  })
  it('avec une date de début : à-nouveaux datés au plus tard de ce jour retenus', () => {
    const w = openingEntriesWhere(new Date('2027-01-01T00:00:00Z')) as { OR: unknown[] }
    expect(w.OR).toHaveLength(3)
    expect(w.OR[2]).toEqual({ date: { lte: new Date('2027-01-01T23:59:59.999Z') } })
  })
})
