import { calculerRS, getRSRule, isAutoEntrepreneurExempt } from '@/lib/retenue-source'

describe('LF 2027 art. 24 : auto-entrepreneur exonéré de retenue à la source', () => {
  it('exonère les paiements à partir du 01/01/2027', () => {
    const r = calculerRS({ montantBrut: 2000, serviceType: 'PRESTATION_SERVICE', beneficiaryType: 'INDIVIDU', regime: 'AUTO_ENTREPRENEUR', paymentDate: '2027-01-01' })
    expect(r.taux).toBe(0)
    expect(r.montantRS).toBe(0)
    expect(getRSRule('HONORAIRES', 'INDIVIDU', 'AUTO_ENTREPRENEUR', 500, '2027-03-15').taux).toBe(0)
  })
  it('applique le droit commun avant 2027', () => {
    const r = calculerRS({ montantBrut: 2000, serviceType: 'PRESTATION_SERVICE', beneficiaryType: 'INDIVIDU', regime: 'AUTO_ENTREPRENEUR', paymentDate: '2026-12-31' })
    expect(r.taux).toBe(0.015)
    expect(getRSRule('HONORAIRES', 'INDIVIDU', 'AUTO_ENTREPRENEUR', 500, '2026-12-31').taux).toBe(0.03)
  })
  it('sans date, se base sur aujourd\u2019hui', () => {
    expect(isAutoEntrepreneurExempt(null, new Date('2026-12-21T10:00:00Z'))).toBe(false)
    expect(isAutoEntrepreneurExempt(null, new Date('2027-01-02T10:00:00Z'))).toBe(true)
  })
})
