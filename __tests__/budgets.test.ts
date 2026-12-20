/** Budgets vs réel (logique pure, src/lib/budgets.ts). */
import {
  budgetComparisonToCsv, compareBudget, denormalizeBudgetRows, fiscalMonthIndex, natureOf, normalizeBudgetLines, validatePrefixes,
  type ActualLine,
} from '@/lib/budgets'

describe('validatePrefixes', () => {
  it('accepte des préfixes distincts sans recouvrement', () => {
    expect(validatePrefixes(['6061', '64', '7'])).toBeNull()
  })
  it('refuse non-chiffres, doublons et recouvrements', () => {
    expect(validatePrefixes(['6a'])).toMatch(/invalide/)
    expect(validatePrefixes(['0'])).toMatch(/invalide/)
    expect(validatePrefixes(['64', '64'])).toMatch(/deux fois/)
    expect(validatePrefixes(['6', '64'])).toMatch(/se recouvrent/)
  })
})

describe('normalize / denormalize', () => {
  it('annuel : une ligne mois 0', () => {
    const { rows, error } = normalizeBudgetLines('ANNUAL', [{ accountPrefix: ' 64 ', label: 'Personnel', annual: '12000.5' }])
    expect(error).toBeNull()
    expect(rows).toEqual([{ accountPrefix: '64', label: 'Personnel', month: 0, amount: 12000.5 }])
  })

  it('mensuel : 12 lignes, vides = 0, aller-retour fidèle', () => {
    const months = [100, 200, '', null, 50, 0, 0, 0, 0, 0, 0, 10]
    const { rows, error } = normalizeBudgetLines('MONTHLY', [{ accountPrefix: '6061', months }])
    expect(error).toBeNull()
    expect(rows).toHaveLength(12)
    expect(rows[2]).toMatchObject({ month: 3, amount: 0 })
    const back = denormalizeBudgetRows('MONTHLY', rows)
    expect(back[0].months).toEqual([100, 200, 0, 0, 50, 0, 0, 0, 0, 0, 0, 10])
    expect(back[0].annual).toBe(360)
  })

  it('montant invalide ou préfixes en conflit', () => {
    expect(normalizeBudgetLines('ANNUAL', [{ accountPrefix: '6', annual: 'abc' }]).error).toMatch(/Montant invalide/)
    expect(normalizeBudgetLines('ANNUAL', [{ accountPrefix: '6' }, { accountPrefix: '61' }]).error).toMatch(/se recouvrent/)
  })
})

describe('fiscalMonthIndex / natureOf', () => {
  it('mois 1 = mois de début de l’exercice', () => {
    expect(fiscalMonthIndex('2027-07-15', '2027-07-01')).toBe(1)
    expect(fiscalMonthIndex('2028-06-30', '2027-07-01')).toBe(12)
    expect(fiscalMonthIndex('2027-06-30', '2027-07-01')).toBe(0)
  })
  it('nature selon la classe', () => {
    expect([natureOf('64'), natureOf('706'), natureOf('2')]).toEqual(['CHARGE', 'PRODUIT', 'AUTRE'])
  })
})

describe('compareBudget', () => {
  const periodStart = '2027-01-01'
  const rows = [
    { accountPrefix: '64', label: 'Personnel', month: 0, amount: 12000 },
    { accountPrefix: '7', label: 'Produits', month: 0, amount: 24000 },
  ]
  const actual: ActualLine[] = [
    { accountNumber: '6411', date: '2027-01-31', debit: 900, credit: 0 },
    { accountNumber: '6411', date: '2027-02-28', debit: 1000, credit: 0 },
    { accountNumber: '6470', date: '2027-02-28', debit: 0, credit: 100 }, // régularisation
    { accountNumber: '706', date: '2027-01-15', debit: 0, credit: 2500 },
    { accountNumber: '706', date: '2027-03-10', debit: 0, credit: 2000 },
    { accountNumber: '6061', date: '2027-01-10', debit: 500, credit: 0 }, // hors budget
    { accountNumber: '706', date: '2026-12-31', debit: 0, credit: 999 }, // hors exercice
  ]

  it('exercice complet : réel, écarts, favorable', () => {
    const c = compareBudget({ granularity: 'ANNUAL', rows }, actual, { periodStart })
    const [pers, prod] = c.rows
    expect(pers).toMatchObject({ accountPrefix: '64', nature: 'CHARGE', budget: 12000, actual: 1800, variance: -10200, favorable: true, realizationPct: 15 })
    expect(prod).toMatchObject({ accountPrefix: '7', nature: 'PRODUIT', budget: 24000, actual: 4500, variance: -19500, favorable: false })
    expect(pers.variancePct).toBe(-85)
    expect(c.totals.resultat).toEqual({ budget: 12000, actual: 2700, variance: -9300 })
    expect(c.prorated).toBe(false)
  })

  it('mois et cumul : budget annuel au prorata exact', () => {
    const m2 = compareBudget({ granularity: 'ANNUAL', rows }, actual, { periodStart, mode: 'MONTH', month: 2 })
    expect(m2.rows[0]).toMatchObject({ budget: 1000, actual: 900 })
    expect(m2.prorated).toBe(true)
    const ytd = compareBudget({ granularity: 'ANNUAL', rows }, actual, { periodStart, mode: 'YTD', month: 3 })
    expect(ytd.rows[0]).toMatchObject({ budget: 3000, actual: 1800 })
    expect(ytd.rows[1]).toMatchObject({ budget: 6000, actual: 4500 })
  })

  it('budget mensuel : comparaison mois par mois', () => {
    const monthly = normalizeBudgetLines('MONTHLY', [{ accountPrefix: '64', months: [1000, 1200, 800, 0, 0, 0, 0, 0, 0, 0, 0, 0] }]).rows
    const c = compareBudget({ granularity: 'MONTHLY', rows: monthly }, actual, { periodStart, mode: 'MONTH', month: 2 })
    expect(c.rows[0]).toMatchObject({ budget: 1200, actual: 900, variance: -300, favorable: true })
    expect(c.rows[0].monthlyActual.slice(0, 3)).toEqual([900, 900, 0])
    expect(c.prorated).toBe(false)
  })

  it('budget nul : pourcentages null', () => {
    const c = compareBudget({ granularity: 'ANNUAL', rows: [{ accountPrefix: '62', label: null, month: 0, amount: 0 }] }, [], { periodStart })
    expect(c.rows[0]).toMatchObject({ variancePct: null, realizationPct: null, favorable: null })
  })

  it('export CSV', () => {
    const c = compareBudget({ granularity: 'ANNUAL', rows }, actual, { periodStart, mode: 'YTD', month: 3 })
    const csv = budgetComparisonToCsv(c, { budgetName: 'Budget 2027', periodName: '2027' })
    expect(csv.startsWith('\uFEFFCompte;Libellé;Nature;Budget;Réel;Écart;Écart %;Réalisation %\r\n')).toBe(true)
    expect(csv).toContain('64;Personnel;Charge;3000,000;1800,000;-1200,000;-40,0;60,0')
    expect(csv).toContain('Résultat (produits − charges)')
    expect(csv).toContain('cumul à fin du mois 3 (budget annuel au prorata)')
  })
})
