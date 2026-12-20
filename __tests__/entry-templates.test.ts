/** Modèles de saisie : validation et calcul des lignes (logique pure, src/lib/entry-templates.ts). */
import { expandTemplate, templateNeedsBase, validateTemplateLines, type TemplateLineInput } from '@/lib/entry-templates'

const purchase: TemplateLineInput[] = [
  { accountId: '6061', side: 'DEBIT', amountType: 'PERCENT', percent: 100, label: 'Achat HT' },
  { accountId: '4366', side: 'DEBIT', amountType: 'PERCENT', percent: 19, label: 'TVA déductible' },
  { accountId: '401', side: 'CREDIT', amountType: 'BALANCE', label: 'Fournisseur' },
]

describe('validateTemplateLines', () => {
  it('accepte un modèle cohérent', () => {
    expect(validateTemplateLines(purchase)).toBeNull()
  })

  it('exige au moins deux lignes, un débit et un crédit', () => {
    expect(validateTemplateLines([purchase[0]])).toMatch(/au moins deux lignes/)
    expect(validateTemplateLines([purchase[0], purchase[1]])).toMatch(/débit et une ligne au crédit/)
  })

  it('refuse plusieurs lignes « solde »', () => {
    const lines: TemplateLineInput[] = [
      { accountId: 'a', side: 'DEBIT', amountType: 'BALANCE' },
      { accountId: 'b', side: 'CREDIT', amountType: 'BALANCE' },
    ]
    expect(validateTemplateLines(lines)).toMatch(/une seule ligne « solde »/i)
  })

  it('contrôle compte, montant fixe et pourcentage', () => {
    expect(validateTemplateLines([{ accountId: '', side: 'DEBIT', amountType: 'FIXED', amount: 1 }, purchase[2]])).toMatch(/Ligne 1 : compte requis/)
    expect(validateTemplateLines([{ accountId: 'a', side: 'DEBIT', amountType: 'FIXED', amount: -5 }, purchase[2]])).toMatch(/montant fixe positif/)
    expect(validateTemplateLines([{ accountId: 'a', side: 'DEBIT', amountType: 'PERCENT', percent: 0 }, purchase[2]])).toMatch(/pourcentage/)
    expect(validateTemplateLines([{ accountId: 'a', side: 'DEBIT', amountType: 'PERCENT', percent: 1001 }, purchase[2]])).toMatch(/pourcentage/)
  })

  it('exige l’équilibre d’un modèle entièrement en montants fixes', () => {
    const lines: TemplateLineInput[] = [
      { accountId: 'a', side: 'DEBIT', amountType: 'FIXED', amount: 100 },
      { accountId: 'b', side: 'CREDIT', amountType: 'FIXED', amount: 90 },
    ]
    expect(validateTemplateLines(lines)).toMatch(/déséquilibré/)
    lines[1].amount = '100.000'
    expect(validateTemplateLines(lines)).toBeNull()
  })
})

describe('expandTemplate', () => {
  it('calcule les % du montant de base et solde l’écriture', () => {
    const r = expandTemplate(purchase, { baseAmount: 1000 })
    expect(r.lines.map(l => [l.accountId, l.debit, l.credit])).toEqual([['6061', 1000, 0], ['4366', 190, 0], ['401', 0, 1190]])
    expect(r).toMatchObject({ totalDebit: 1190, totalCredit: 1190, balanced: true, missingBase: false, needsInput: false, negativeBalance: false })
    expect(r.lines[0].description).toBe('Achat HT')
  })

  it('arrondit au millime et la ligne solde absorbe l’écart', () => {
    const r = expandTemplate(purchase, { baseAmount: '333.333' })
    expect(r.lines[1].debit).toBe(63.333) // 333.333 × 19 % = 63.33327
    expect(r.lines[2].credit).toBe(396.666)
    expect(r.balanced).toBe(true)
  })

  it('signale un montant de base manquant', () => {
    const r = expandTemplate(purchase)
    expect(r.missingBase).toBe(true)
    expect(r.balanced).toBe(false)
  })

  it('signale les lignes à saisir (montant 0 conservé)', () => {
    const r = expandTemplate([
      { accountId: '641', side: 'DEBIT', amountType: 'INPUT' },
      { accountId: '421', side: 'CREDIT', amountType: 'BALANCE' },
    ])
    expect(r.needsInput).toBe(true)
    expect(r.lines).toHaveLength(2)
    expect(r.lines[0]).toMatchObject({ debit: 0, credit: 0 })
  })

  it('signale une ligne solde négative (jamais du mauvais côté)', () => {
    const r = expandTemplate([
      { accountId: 'a', side: 'DEBIT', amountType: 'FIXED', amount: 50 },
      { accountId: 'b', side: 'CREDIT', amountType: 'FIXED', amount: 100 },
      { accountId: 'c', side: 'CREDIT', amountType: 'BALANCE' },
    ])
    expect(r.negativeBalance).toBe(true)
    expect(r.lines[2]).toMatchObject({ debit: 0, credit: 0 })
    expect(r.balanced).toBe(false)
  })

  it('templateNeedsBase', () => {
    expect(templateNeedsBase(purchase)).toBe(true)
    expect(templateNeedsBase([{ amountType: 'FIXED' }, { amountType: 'BALANCE' }])).toBe(false)
  })
})
