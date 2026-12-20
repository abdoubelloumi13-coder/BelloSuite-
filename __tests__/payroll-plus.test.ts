import { computePayslip, computeAnnualIrpp, DEFAULT_PAYROLL_PARAMS_2026 as P } from '@/lib/payroll'
import {
  allocateDeductions, appliedByMovement, bonusCreateSchema, computeWithMovements, dueBonuses, extrasFromLines,
  hrPlusSchemaError, hrSettingsFromRecord, loanInstallment, monthsOfServiceInYear, movementCreateSchema,
  movementRemaining, plannedDeductions, thirteenthMonthBonus, DEFAULT_HR_SETTINGS,
  type BonusRecord, type MovementRecord,
} from '@/lib/payroll-movements'
import { buildPayrollJournal, journalToCsv, splitPayments, transferOrderToCsv, cashStatementToCsv } from '@/lib/payroll-reports'
import { buildLeaveBalances, leaveBalancesToCsv } from '@/lib/hr-leave'
import { annualWithholding, computeFinalSettlement, docText, formatDt, partyVars, salaryAttestation } from '@/lib/hr-documents'

const base = { baseSalary: 1500, isHeadOfFamily: true, childrenCount: 2 }

describe('moteur de paie étendu — primes paramétrables', () => {
  it('sans prime : résultat identique au moteur validé (1 500 DT, chef de famille, 2 enfants)', () => {
    const a = computePayslip(base, P)
    const b = computePayslip({ ...base, extraBonuses: [] }, P)
    expect(b).toEqual(a)
    expect(a.netSalary).toBe(1200.332)
    expect(a.cnssBase).toBe(1500)
    expect(a.exceptionalTaxable).toBe(0)
  })

  it('prime mensuelle imposable et soumise CNSS ≡ autres primes', () => {
    const viaExtra = computePayslip({ ...base, extraBonuses: [{ amount: 200, taxable: true, cnss: true }] }, P)
    const viaOther = computePayslip({ ...base, otherBonuses: 200 }, P)
    expect(viaExtra.grossSalary).toBe(1700)
    expect(viaExtra.cnssEmployee).toBe(viaOther.cnssEmployee)
    expect(viaExtra.irpp).toBe(viaOther.irpp)
    expect(viaExtra.css).toBe(viaOther.css)
    expect(viaExtra.netSalary).toBe(viaOther.netSalary)
  })

  it('prime non imposable et hors CNSS : ajoutée au brut et au net, sans impôt ni cotisation', () => {
    const ref = computePayslip(base, P)
    const c = computePayslip({ ...base, extraBonuses: [{ amount: 60, taxable: false, cnss: false }] }, P)
    expect(c.grossSalary).toBe(1560)
    expect(c.cnssBase).toBe(1500)
    expect(c.cnssEmployee).toBe(ref.cnssEmployee)
    expect(c.irpp).toBe(ref.irpp)
    expect(c.netSalary).toBe(1260.332)
  })

  it('prime soumise CNSS mais non imposable : CNSS calculée, IRPP inchangé', () => {
    const ref = computePayslip(base, P)
    const c = computePayslip({ ...base, extraBonuses: [{ amount: 100, taxable: false, cnss: true }] }, P)
    expect(c.cnssEmployee).toBe(154.88) // 1600 × 9,68 %
    expect(c.taxableMonthly).toBeCloseTo(ref.taxableMonthly, 3)
    expect(c.irpp).toBe(ref.irpp)
  })

  it('13e mois (exceptionnel) : IRPP marginal annuel, non annualisé', () => {
    const ref = computePayslip(base, P)
    const c = computePayslip({ ...base, extraBonuses: [{ amount: 1500, taxable: true, cnss: true, exceptional: true }] }, P)
    expect(c.grossSalary).toBe(3000)
    expect(c.cnssEmployee).toBe(290.4)
    // base régulière inchangée (pas d'annualisation de la prime)
    expect(c.annualTaxBase).toBe(ref.annualTaxBase)
    expect(c.exceptionalTaxable).toBe(1354.8)
    // base avec prime : 16 257,6 + 1 354,8 = 17 612,4 ; frais pro plafonnés 1 761,24 ; − 500 → 15 351,16
    const marginal = computeAnnualIrpp(15351.16) - computeAnnualIrpp(14131.84)
    expect(c.irpp).toBeCloseTo(ref.irpp + marginal, 2)
    expect(c.irpp).toBeLessThan(computePayslip({ ...base, otherBonuses: 1500 }, P).irpp)
    expect(c.netSalary).toBeCloseTo(3000 - 290.4 - c.irpp - c.css, 3)
  })
})

describe('mouvements de paie — avances et prêts', () => {
  const loan: MovementRecord = { id: 'L1', employeeId: 'E1', type: 'LOAN', amount: 1000, installments: 3, startMonth: 2, startYear: 2026 }
  const adv: MovementRecord = { id: 'A1', employeeId: 'E1', type: 'ADVANCE', amount: 300, installments: 1, startMonth: 3, startYear: 2026 }

  it('mensualité : montant / échéances arrondi au millime supérieur, ou mensualité saisie', () => {
    expect(loanInstallment(1000, 3)).toBe(333.334)
    expect(loanInstallment(1000, 4)).toBe(250)
    expect(loanInstallment(1000, 3, 400)).toBe(400)
    expect(loanInstallment(100, 1, 400)).toBe(100)
  })

  it('retenues prévues : prêt dès le mois de départ, avance le mois indiqué, reste dû plafonné', () => {
    expect(plannedDeductions([loan, adv], {}, 1, 2026)).toEqual([])
    expect(plannedDeductions([loan, adv], {}, 2, 2026)).toEqual([{ movementId: 'L1', kind: 'LOAN', label: 'Remboursement de prêt', amount: 333.334 }])
    const mar = plannedDeductions([loan, adv], { L1: 333.334 }, 3, 2026)
    expect(mar.map(p => [p.kind, p.amount])).toEqual([['LOAN', 333.334], ['ADVANCE', 300]])
    // dernière échéance = reste dû
    expect(plannedDeductions([loan], { L1: 666.668 }, 4, 2026)[0].amount).toBe(333.332)
    expect(plannedDeductions([loan], { L1: 1000 }, 5, 2026)).toEqual([])
    expect(plannedDeductions([{ ...loan, status: 'CANCELLED' }], {}, 3, 2026)).toEqual([])
    expect(movementRemaining(loan, 400)).toBe(600)
  })

  it("répartition dans la limite du net : avances d'abord, le reste est reporté", () => {
    const planned = plannedDeductions([loan, adv], { L1: 333.334 }, 3, 2026)
    const applied = allocateDeductions(400, planned)
    expect(applied.map(a => [a.kind, a.amount])).toEqual([['ADVANCE', 300], ['LOAN', 100]])
    expect(allocateDeductions(0, planned)).toEqual([])
  })

  it('appliedByMovement / extrasFromLines', () => {
    expect(appliedByMovement([{ movementId: 'L1', amount: '100.5' }, { movementId: 'L1', amount: 1 }, { movementId: null, amount: 5 }])).toEqual({ L1: 101.5 })
    const x = extrasFromLines([
      { kind: 'BONUS', amount: '50', taxable: true, cnss: true, exceptional: false },
      { kind: 'LOAN', amount: '100', taxable: false, cnss: false, exceptional: false },
      { kind: 'ADVANCE', amount: 20, taxable: false, cnss: false, exceptional: false },
    ])
    expect(x).toEqual({ extraBonuses: [{ amount: 50, taxable: true, cnss: true, exceptional: false }], deductions: 120 })
  })

  it('validation zod : prêt / avance et prime annuelle', () => {
    expect(movementCreateSchema.safeParse({ employeeId: 'E', type: 'LOAN', amount: '1 000', startMonth: 1, startYear: 2026 }).success).toBe(false)
    const ok = movementCreateSchema.safeParse({ employeeId: 'E', type: 'LOAN', amount: '1000,500', installments: '10', startMonth: '1', startYear: '2026' })
    expect(ok.success && ok.data.amount).toBe(1000.5)
    expect(bonusCreateSchema.safeParse({ employeeId: 'E', label: 'Rendement', amount: 100, frequency: 'ANNUAL' }).success).toBe(false)
    expect(bonusCreateSchema.safeParse({ employeeId: 'E', label: 'Rendement', amount: 100, frequency: 'ANNUAL', month: 6 }).success).toBe(true)
  })
})

describe('primes récurrentes et 13e mois', () => {
  const bonuses: BonusRecord[] = [
    { id: 'B1', employeeId: 'E', label: 'Prime de rendement', amount: 100, taxable: true, cnss: true, frequency: 'MONTHLY', isActive: true },
    { id: 'B2', employeeId: 'E', label: 'Prime de bilan', amount: 500, taxable: true, cnss: true, frequency: 'ANNUAL', month: 6, isActive: true },
    { id: 'B3', employeeId: 'E', label: 'Indemnité', amount: 30, taxable: false, cnss: false, frequency: 'MONTHLY', isActive: true, startDate: '2026-04-01', endDate: '2026-05-31' },
    { id: 'B4', employeeId: 'E', label: 'Inactive', amount: 30, taxable: true, cnss: true, frequency: 'MONTHLY', isActive: false },
  ]
  it('primes dues selon périodicité et période de validité', () => {
    expect(dueBonuses(bonuses, 3, 2026).map(b => b.bonusId)).toEqual(['B1'])
    expect(dueBonuses(bonuses, 4, 2026).map(b => b.bonusId)).toEqual(['B1', 'B3'])
    const june = dueBonuses(bonuses, 6, 2026)
    expect(june.map(b => b.bonusId)).toEqual(['B1', 'B2'])
    expect(june.find(b => b.bonusId === 'B2')?.exceptional).toBe(true)
  })

  it('mois de présence et 13e mois au prorata', () => {
    expect(monthsOfServiceInYear('2020-01-01', 2026)).toBe(12)
    expect(monthsOfServiceInYear('2026-07-10', 2026)).toBe(6)
    expect(monthsOfServiceInYear('2026-07-20', 2026)).toBe(5)
    expect(monthsOfServiceInYear('2027-01-01', 2026)).toBe(0)
    const s = { ...DEFAULT_HR_SETTINGS, thirteenthEnabled: true, thirteenthMonth: 12 }
    expect(thirteenthMonthBonus(s, { salary: 1200, hireDate: '2026-07-01' }, 12, 2026)?.amount).toBe(600)
    expect(thirteenthMonthBonus(s, { salary: 1200, hireDate: '2020-07-01' }, 11, 2026)).toBeNull()
    expect(thirteenthMonthBonus({ ...s, thirteenthEnabled: false }, { salary: 1200 }, 12, 2026)).toBeNull()
  })

  it('paramètres RH depuis la base (défauts et Decimal)', () => {
    expect(hrSettingsFromRecord(null)).toEqual(DEFAULT_HR_SETTINGS)
    const s = hrSettingsFromRecord({ thirteenthEnabled: true, thirteenthMonth: 7, thirteenthRate: '50', leaveDaysPerMonth: '1.5', payslipLanguage: 'ar' })
    expect(s).toMatchObject({ thirteenthEnabled: true, thirteenthMonth: 7, thirteenthRate: 50, leaveDaysPerMonth: 1.5, payslipLanguage: 'ar' })
  })

  it('bulletin complet : prime + 13e mois au brut, prêt au net, lignes à enregistrer', () => {
    const emp = { employeeNumber: 'M1', salary: 1500, situationFamiliale: 'CHEF_FAMILLE', enfantsCharge: 2, hireDate: '2020-01-01' }
    const r = computeWithMovements(emp, P, {}, {
      settings: { ...DEFAULT_HR_SETTINGS, thirteenthEnabled: true, thirteenthMonth: 12 },
      bonuses: [bonuses[0]],
      movements: [{ id: 'L1', employeeId: 'E', type: 'LOAN', amount: 600, installments: 6, startMonth: 1, startYear: 2026 }],
      appliedElsewhere: { L1: 500 },
    }, 12, 2026)
    expect(r.computation.grossSalary).toBe(3100)
    expect(r.computation.otherDeductions).toBe(100)
    expect(r.lines.map(l => [l.kind, l.amount])).toEqual([['BONUS', 100], ['THIRTEENTH', 1500], ['LOAN', 100]])
    const noDeduction = computeWithMovements(emp, P, {}, { settings: DEFAULT_HR_SETTINGS, bonuses: [], movements: [], appliedElsewhere: {} }, 12, 2026)
    expect(noDeduction.computation.netSalary).toBe(1200.332)
    expect(noDeduction.lines).toEqual([])
    expect(r.deferred).toBe(0)
  })
})

describe('journal de paie et paiements', () => {
  const emp = (no: string, extra: Record<string, unknown> = {}) => ({ employeeNumber: no, firstName: 'Ali', lastName: `Ben ${no}`, ...extra })
  const payslips = [
    { id: 'p2', statut: 'PENDING', salaireBase: 1000, brutGlobal: 1000, cnssSalaire: 96.8, salaireImposable: 903.2, irpp: 50, css: 3, cnssPatronal: 170.7, autresDeductions: 150, netAPayer: 700.2, employee: emp('M2', { modePaie: 'ESPECE', cin: '01234567' }) },
    { id: 'p1', statut: 'PAID', salaireBase: 1500, brutGlobal: 1500, cnssSalaire: 145.2, salaireImposable: 1354.8, irpp: 148.58, css: 5.888, cnssPatronal: 256.05, autresDeductions: 0, netAPayer: 1200.332, employee: emp('M1', { modePaie: 'VIREMENT', compteBancaire: '0800 1000 1234 5678 9012', banque: 'BIAT' }) },
    { id: 'p3', statut: 'CANCELLED', salaireBase: 900, brutGlobal: 900, cnssSalaire: 0, salaireImposable: 0, irpp: 0, css: 0, cnssPatronal: 0, autresDeductions: 0, netAPayer: 900, employee: emp('M3') },
    { id: 'p4', statut: 'PENDING', salaireBase: 800, brutGlobal: 800, cnssSalaire: 77.44, salaireImposable: 722.56, irpp: 0, css: 0, cnssPatronal: 136.56, autresDeductions: 0, netAPayer: 722.56, employee: emp('M10', { modePaie: 'VIREMENT', compteBancaire: '123' }) },
  ]

  it('journal : bulletins annulés exclus, tri par matricule, avances / prêts détaillés, totaux', () => {
    const { rows, totals } = buildPayrollJournal(payslips, [{ payslipId: 'p2', kind: 'ADVANCE', amount: 100 }, { payslipId: 'p2', kind: 'LOAN', amount: '50' }])
    expect(rows.map(r => r.employeeNumber)).toEqual(['M1', 'M2', 'M10'])
    const m2 = rows[1]
    expect([m2.advances, m2.loans, m2.otherDeductions, m2.employerCost]).toEqual([100, 50, 0, 1170.7])
    expect(totals.count).toBe(3)
    expect(totals.gross).toBe(3300)
    expect(totals.net).toBe(2623.092)
    const csv = journalToCsv(rows, totals)
    expect(csv.startsWith('\uFEFFMatricule;')).toBe(true)
    expect(csv).toContain('M1;Ben M1 Ali;;1500,000;1500,000;145,200;1354,800;148,580;5,888;0,000;0,000;0,000;1200,332;256,050;1756,050')
    expect(csv).toContain('TOTAL;3 salarié(s);;')
  })

  it('ordre de virement et état de caisse : répartition par mode, RIB contrôlé', () => {
    const s = splitPayments(payslips)
    expect(s.transfers.map(r => r.employeeNumber)).toEqual(['M1', 'M10'])
    expect(s.transfers[0].rib).toBe('08001000123456789012')
    expect(s.transfers[0].ribValid).toBe(true)
    expect(s.invalidRib).toEqual(['M10 Ben M10 Ali'])
    expect(s.cash.map(r => r.employeeNumber)).toEqual(['M2'])
    expect(s.totals).toEqual({ transfers: 1922.892, cash: 700.2, cheques: 0, all: 2623.092 })
    expect(transferOrderToCsv(s.transfers)).toContain('M1;Ben M1 Ali;;BIAT;08001000123456789012;1200,332')
    expect(cashStatementToCsv(s.cash)).toContain('M2;Ben M2 Ali;01234567;Espèces;700,200;')
  })
})

describe('état des congés', () => {
  it('acquis = mois de service × jours/mois, pris = congés payés approuvés (jours ouvrables)', () => {
    const rows = buildLeaveBalances(
      [
        { id: 'E1', employeeNumber: 'M1', firstName: 'A', lastName: 'B', hireDate: '2019-03-01' },
        { id: 'E2', employeeNumber: 'M2', firstName: 'C', lastName: 'D', hireDate: '2026-07-01' },
      ],
      [
        // lundi 2 → samedi 7 février 2026 = 6 jours ouvrables
        { employeeId: 'E1', type: 'CONGE_PAYE', statut: 'APPROUVE', dateDebut: '2026-02-02', dateFin: '2026-02-07' },
        { employeeId: 'E1', type: 'CONGE_PAYE', statut: 'EN_ATTENTE', dateDebut: '2026-03-02', dateFin: '2026-03-03' },
        { employeeId: 'E1', type: 'MALADIE', statut: 'APPROUVE', dateDebut: '2026-04-01', dateFin: '2026-04-03' },
        // à cheval sur 2025/2026 : seuls les jours de 2026 comptent (jeudi 1er et vendredi 2 janvier)
        { employeeId: 'E2', type: 'CONGE_PAYE', statut: 'APPROUVE', dateDebut: '2025-12-30', dateFin: '2026-01-02' },
      ],
      { year: 2026, uptoMonth: 12, daysPerMonth: 1 },
    )
    expect(rows[0]).toMatchObject({ employeeNumber: 'M1', monthsOfService: 12, acquired: 12, taken: 6, balance: 6 })
    expect(rows[1]).toMatchObject({ employeeNumber: 'M2', monthsOfService: 6, acquired: 6, taken: 2, balance: 4 })
    expect(leaveBalancesToCsv(rows, 2026)).toContain('M1;B A;;12;12;6;6')
  })
})

describe('documents RH', () => {
  const payslips = [
    { mois: 1, annee: 2026, statut: 'PAID', brutGlobal: 1500, cnssSalaire: 145.2, salaireImposable: 1354.8, irpp: 148.58, css: 5.888, netAPayer: 1200.332 },
    { mois: 2, annee: 2026, statut: 'PAID', brutGlobal: 1600, cnssSalaire: 154.88, salaireImposable: 1445.12, irpp: 170, css: 6.5, netAPayer: 1268.62 },
    { mois: 3, annee: 2026, statut: 'CANCELLED', brutGlobal: 9999, cnssSalaire: 0, salaireImposable: 0, irpp: 0, css: 0, netAPayer: 0 },
    { mois: 12, annee: 2025, statut: 'PAID', brutGlobal: 1400, cnssSalaire: 135.52, salaireImposable: 1264.48, irpp: 120, css: 0, netAPayer: 1144.48 },
  ]
  it('certificat de retenue : cumuls IRPP + CSS de l\'année', () => {
    const w = annualWithholding(payslips, 2026)
    expect(w).toMatchObject({ months: 2, gross: 3100, irpp: 318.58, css: 12.388, totalWithheld: 330.968 })
    expect(w.perMonth.map(m => m.month)).toEqual([1, 2])
  })
  it('attestation de salaire : moyenne des derniers bulletins', () => {
    const s = salaryAttestation(payslips, 3)
    expect(s.count).toBe(3)
    expect(s.averageGross).toBe(1500)
    expect(s.months.map(m => `${m.month}/${m.year}`)).toEqual(['12/2025', '1/2026', '2/2026'])
  })
  it('solde de tout compte : prorata, congés non pris, indemnité, prêt restant', () => {
    const r = computeFinalSettlement({
      baseSalary: 1300, hireDate: '2020-01-01', exitDate: '2026-03-14', leaveBalanceDays: 5,
      indemnity: 200, remainingLoans: 300, isHeadOfFamily: false, childrenCount: 0,
    }, P)
    // 1er → 14 mars 2026 : 12 jours ouvrables (2 dimanches)
    expect(r.daysWorked).toBe(12)
    expect(r.proratedSalary).toBe(600)
    expect(r.leaveCompensation).toBe(250)
    expect(r.gross).toBe(1050)
    expect(r.cnss).toBe(82.28) // (600 + 250) × 9,68 %
    expect(r.loansWithheld).toBe(300)
    expect(r.net).toBeCloseTo(1050 - 82.28 - r.irpp - r.css - 300, 3)
  })
  it('textes fr / ar avec en-tête', () => {
    const v = partyVars({ companyName: 'SARL Test', matriculeFiscal: '1234567/A/A/M/000', employeeName: 'Ali Ben Salah', cin: '01234567', hireDate: '2020-01-06' }, 'fr')
    expect(docText('fr', 'work_body', v)).toBe('Nous soussignés, SARL Test, matricule fiscal 1234567/A/A/M/000, attestons que M./Mme Ali Ben Salah, titulaire de la CIN n° 01234567, est employé(e) au sein de notre société depuis le 06/01/2020 en qualité de salarié(e).')
    expect(docText('ar', 'work_body', partyVars({ companyName: 'ش.ذ.م.م', employeeName: 'علي', hireDate: '2020-01-06' }, 'ar'))).toContain('يعمل لدى مؤسستنا منذ 06/01/2020')
    expect(formatDt(1234.5)).toBe('1\u202f234,500')
  })
})

describe('erreurs de migration', () => {
  it('table absente → message explicite avec le nom de la migration', () => {
    expect(hrPlusSchemaError({ code: 'P2021', meta: { table: 'public.PayrollMovement' } })).toMatch(/20261218110000_hr_triodax_parity\.sql/)
    expect(hrPlusSchemaError({ message: 'relation "PaySlipLine" does not exist' })).toMatch(/table absente/)
    expect(hrPlusSchemaError({ code: 'P2002' })).toBeNull()
  })
})
