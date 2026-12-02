import { buildCashFlowStatement, classify } from '@/lib/cash-flow-statement'

const L = (accountNumber: string, debit: number, credit: number) => ({ accountNumber, debit, credit })

describe('état de flux de trésorerie (méthode directe)', () => {
  it('classe les flux par contrepartie et retrouve la variation', () => {
    const s = buildCashFlowStatement([
      { lines: [L('532', 1180, 0), L('411', 0, 1180)] },                 // encaissement client
      { lines: [L('401', 500, 0), L('532', 0, 500)] },                   // paiement fournisseur
      { lines: [L('425', 800, 0), L('532', 0, 800)] },                   // salaires
      { lines: [L('627', 10, 0), L('532', 0, 10)] },                     // frais bancaires
      { lines: [L('223', 2000, 0), L('532', 0, 2000)] },                 // achat matériel
      { lines: [L('532', 5000, 0), L('164', 0, 5000)] },                 // emprunt
      { lines: [L('541', 300, 0), L('532', 0, 300)] },                   // virement interne : pas un flux
      { lines: [L('411', 100, 0), L('706', 0, 100)] },                   // sans trésorerie
      { lines: [L('532', 950, 0), L('4341', 50, 0), L('411', 0, 1000)] }, // client avec RS subie
    ], [L('532', 1000, 0), L('411', 999, 0)])
    expect(s.exploitation.find(x => x.key === 'encaissements_clients')!.amount).toBe(2130)
    expect(s.exploitation.find(x => x.key === 'paiements_fournisseurs')!.amount).toBe(-510)
    expect(s.exploitation.find(x => x.key === 'paiements_personnel')!.amount).toBe(-800)
    expect(s.exploitation.find(x => x.key === 'impots_taxes')!.amount).toBe(0)
    expect(s.totalInvestissement).toBe(-2000)
    expect(s.financement.find(x => x.key === 'emprunts_encaisses')!.amount).toBe(5000)
    expect(s.variation).toBe(3820)
    expect(s.tresorerieDebut).toBe(1000)
    expect(s.tresorerieFin).toBe(4820)
    expect(s.ecart).toBe(0)
  })

  it('rubriques', () => {
    expect(classify('404', -1)).toBe('acquisitions_immobilisations')
    expect(classify('281', -1)).toBe('autres_exploitation')
    expect(classify('101', 10)).toBe('augmentation_capital')
    expect(classify('457', -10)).toBe('dividendes')
    expect(classify('164', -10)).toBe('emprunts_rembourses')
    expect(classify('432', -10)).toBe('impots_taxes')
    expect(classify('651', -10)).toBe('interets_payes')
  })
})
