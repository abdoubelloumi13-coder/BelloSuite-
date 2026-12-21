import { computePayslip, DEFAULT_PAYROLL_PARAMS_2026 as P, stateCnssSupportRate, validateStateCnssSupportStart, withStateCnssSupport } from '@/lib/payroll'

describe('LF 2027 art. 14 : CNSS patronale prise en charge par l\u2019État', () => {
  it('taux selon l\u2019ancienneté de l\u2019activité (100 / 75 / 50 / 0)', () => {
    expect(stateCnssSupportRate('2027-03-10', 2027, 2)).toBe(0)
    expect(stateCnssSupportRate('2027-03-10', 2027, 3)).toBe(100)
    expect(stateCnssSupportRate('2027-03-10', 2028, 2)).toBe(100)
    expect(stateCnssSupportRate('2027-03-10', 2028, 3)).toBe(75)
    expect(stateCnssSupportRate('2027-03-10', 2029, 3)).toBe(50)
    expect(stateCnssSupportRate('2027-03-10', 2030, 3)).toBe(0)
    expect(stateCnssSupportRate('2026-03-10', 2027, 3)).toBe(0)
    expect(stateCnssSupportRate(null, 2027, 3)).toBe(0)
  })
  it('sans dispositif, le bulletin est inchangé', () => {
    const a = computePayslip({ baseSalary: 1500, isHeadOfFamily: false, childrenCount: 0 }, P)
    const b = computePayslip({ baseSalary: 1500, isHeadOfFamily: false, childrenCount: 0 }, withStateCnssSupport(P, null, 2027, 6))
    expect(b).toEqual(a)
    expect(a.cnssEmployerStateSupport).toBe(0)
  })
  it('prise en charge dans la limite du SMIG', () => {
    const full = computePayslip({ baseSalary: 1500, isHeadOfFamily: false, childrenCount: 0 }, P)
    const c = computePayslip({ baseSalary: 1500, isHeadOfFamily: false, childrenCount: 0 }, withStateCnssSupport(P, '2027-01-01', 2027, 6))
    const expected = Math.round(P.smigMonthly * P.cnssEmployerRate / 100 * 1000) / 1000
    expect(c.cnssEmployerStateSupport).toBeCloseTo(expected, 3)
    expect(c.cnssEmployer).toBeCloseTo(full.cnssEmployer - expected, 3)
    expect(c.netSalary).toBe(full.netSalary)
    expect(c.employerCost).toBeCloseTo(full.employerCost - expected, 3)
    const year2 = computePayslip({ baseSalary: 400, isHeadOfFamily: false, childrenCount: 0 }, withStateCnssSupport(P, '2027-01-01', 2028, 1))
    expect(year2.cnssEmployerStateSupport).toBeCloseTo(400 * P.cnssEmployerRate / 100 * 0.75, 3)
  })
  it('n\u2019accepte qu\u2019une date de 2027', () => {
    expect(validateStateCnssSupportStart('')).toEqual({ ok: true, value: null })
    expect(validateStateCnssSupportStart('2027-05-01')).toEqual({ ok: true, value: '2027-05-01' })
    expect(validateStateCnssSupportStart('2026-05-01').ok).toBe(false)
  })
})
