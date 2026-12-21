import { parseFiscalId, readProfile, alpha, num } from '@/lib/declarations/common'
import { buildCnssDeclaration, cnssFilename } from '@/lib/declarations/cnss'
import { buildEmployerDeclaration, DECEMP_LINES } from '@/lib/declarations/employer'
import { deadlinesForYear, nextWorkingDay, upcomingDeadlines, reminderStage, deadlinesIcs } from '@/lib/declarations/calendar'
import { buildMonthlyDeclaration } from '@/lib/declarations/monthly'

describe('déclarations : outils', () => {
  it('matricule fiscal', () => {
    expect(parseFiscalId('1234567A/A/M/000')).toEqual({ number: '1234567', key: 'A', vatCode: 'A', category: 'M', establishment: '000' })
    expect(parseFiscalId('1234567/B', 'PP')).toMatchObject({ key: 'B', category: 'P', establishment: '000' })
    expect(parseFiscalId('12345')).toBeNull()
  })
  it('zones fixes', () => {
    expect(alpha('Société Élan', 8)).toBe('SOCIETE ')
    expect(num(42, 5)).toBe('00042')
    expect(() => num(123456, 5)).toThrow()
  })
  it('profil par défaut', () => {
    expect(readProfile({})).toMatchObject({ legalForm: 'PM', teledeclaration: false, cnssCode: '0000', tfpRate: 2, reminders: true })
  })
})

describe('CNSS trimestrielle', () => {
  const emp = (i: number) => ({ id: `e${i}`, name: `Salarié ${String(i).padStart(2, '0')}`, cnssNumber: '1234567801', cin: '01234567', salaries: [1000, 1000.5, 1000] })
  it('fichier de 122 caractères, 12 lignes par page', () => {
    const d = buildCnssDeclaration({ employer: '0012345672', code: '0', quarter: 3, year: 2026, employees: Array.from({ length: 13 }, (_, i) => emp(i + 1)), employeeRate: 9.68, employerRate: 17.07 })
    const lines = d.content.replace(/\r\n$/, '').split('\r\n')
    expect(lines).toHaveLength(13)
    expect(lines.every(l => l.length === 122)).toBe(true)
    expect(lines[0].slice(0, 24)).toBe('0012345672' + '0000' + '3' + '2026' + '001' + '01')
    expect(lines[12].slice(19, 24)).toBe('00201')
    expect(lines[0].slice(94, 102)).toBe('01234567')
    expect(lines[0].slice(102, 112)).toBe('0003000500')
    expect(d.totals.salaries).toBe(39006.5)
    expect(d.filename).toBe('DS00123456720000.32026')
    expect(cnssFilename('12345672', '6', 1, 2010)).toBe('DS00123456720006.12010')
  })
  it('bloque sans numéros', () => {
    const d = buildCnssDeclaration({ employer: '', code: '0000', quarter: 1, year: 2026, employees: [{ id: 'x', name: 'A', cnssNumber: null, cin: '1', salaries: [100] }], employeeRate: 9.68, employerRate: 17.07 })
    expect(d.content).toBe('')
    expect(d.issues.filter(i => i.level === 'error')).toHaveLength(3)
  })
})

describe('déclaration de l\u2019employeur', () => {
  const input = {
    year: 2025,
    fiscalId: parseFiscalId('1234567A/A/M/000'),
    company: { name: 'Bello SARL', activity: 'Commerce', city: 'Tunis', street: 'Rue de Marseille', postalCode: '1000' },
    employees: [{
      id: 'e1', name: 'Ali Ben Salah', cin: '01234567', job: 'Comptable', address: 'Ariana', etatCivil: 'MARIE', children: 2, hireDate: new Date(2025, 2, 10),
      payslips: [3, 4].map(m => ({ month: m, joursTravailles: 26, brut: 2000, imposable: 1806.4, irpp: 250.123, css: 9.032, net: 1547.245 })),
    }],
  }
  it('récapitulatif 51 × 38 et annexe I 399 caractères', () => {
    const d = buildEmployerDeclaration(input)
    expect(d.issues.filter(i => i.level === 'error')).toEqual([])
    const recap = d.recap.replace(/\r\n$/, '').split('\r\n')
    expect(recap).toHaveLength(51)
    expect(DECEMP_LINES).toHaveLength(49)
    expect(recap.every(l => l.length === 38)).toBe(true)
    expect(recap[0]).toBe('0001234567AM0002025' + '0111111' + ' '.repeat(12))
    expect(recap[1]).toBe('010' + '000000003612800' + '00000' + '000000000500246')
    expect(recap[3]).toBe('300' + ' '.repeat(20) + '000000000018064')
    expect(recap[50]).toBe('999' + ' '.repeat(20) + '000000000518310')
    const anx = d.annex1.replace(/\r\n$/, '').split('\r\n')
    expect(anx.map(l => l.slice(0, 2))).toEqual(['E1', 'L1', 'T1'])
    expect(anx.every(l => l.length === 399)).toBe(true)
    expect(anx[0].slice(18, 28)).toBe('An10000001')
    const l1 = anx[1]
    expect(l1.slice(24, 38)).toBe('201234567     ')
    expect(l1.slice(238, 260)).toBe('2' + '02' + '10032025' + '30042025' + '052')
    expect(l1.slice(260, 275)).toBe('000000003612800')
    expect(anx[2].slice(365, 380)).toBe('000000003094490')
    expect(d.filenames).toEqual({ recap: 'DECEMP_25', annex1: 'ANXEMP_1_25_1' })
  })
  it('matricule manquant : pas de fichier', () => {
    const d = buildEmployerDeclaration({ ...input, fiscalId: null })
    expect(d.recap).toBe('')
    expect(d.issues[0].level).toBe('error')
  })
})

describe('calendrier fiscal', () => {
  it('reports week-end et fériés', () => {
    expect(nextWorkingDay(new Date(2026, 10, 28)).getDate()).toBe(30) // samedi 28 nov. 2026 → lundi 30
    expect(nextWorkingDay(new Date(2026, 4, 1)).getDate()).toBe(4)   // 1er mai 2026 (vendredi férié) → lundi 4
  })
  it('échéances société et personne physique', () => {
    const pm = deadlinesForYear(2026, { legalForm: 'PM', teledeclaration: false })
    expect(pm.find(d => d.key === 'monthly:2026-10')).toMatchObject({ legalDate: '2026-11-28', date: '2026-11-30' })
    expect(pm.find(d => d.key === 'cnss:2026-Q3')).toMatchObject({ legalDate: '2026-10-15', date: '2026-10-16' })
    expect(pm.find(d => d.key === 'employer:2025')).toMatchObject({ date: '2026-04-30' })
    expect(pm.find(d => d.key === 'acompte:2026-3')).toMatchObject({ legalDate: '2026-12-28' })
    const tele = deadlinesForYear(2026, { legalForm: 'PM', teledeclaration: true })
    expect(tele.find(d => d.key === 'monthly:2026-11')?.legalDate).toBe('2026-12-20')
    const pp = deadlinesForYear(2026, { legalForm: 'PP', teledeclaration: false }, { employer: false })
    expect(pp.some(d => d.kind === 'cnss' || d.kind === 'is')).toBe(false)
    expect(pp.find(d => d.key === 'monthly:2026-11')?.legalDate).toBe('2026-12-15')
  })
  it('prochaines échéances et rappels', () => {
    const up = upcomingDeadlines(new Date(2026, 11, 3, 9), { legalForm: 'PM', teledeclaration: false }, { days: 30 })
    expect(up[0]).toMatchObject({ key: 'monthly:2026-11', daysLeft: 25 })
    expect(up.some(d => d.key === 'cnss:2026-Q4')).toBe(false)
    expect([7, 1, 0, 3].map(reminderStage)).toEqual(['J-7', 'J-1', 'J0', null])
    expect(deadlinesIcs(up, 'Bello')).toContain('DTSTART;VALUE=DATE:20261228')
  })
})

describe('déclaration mensuelle', () => {
  it('rubriques et total', () => {
    const d = buildMonthlyDeclaration({
      month: 11, year: 2026, profile: readProfile({}),
      vat: { vatDue: 1900, vatCredit: 0, fodec: 10, stamp: 5, collected: 2500, deductible: 600, previousCredit: 0 },
      withholdings: [{ serviceType: 'HONORAIRES', gross: 1000, tax: 30 }, { serviceType: 'HONORAIRES', gross: 500, tax: 15 }],
      payroll: { gross: 10000, irpp: 900, css: 50, count: 5 },
      localTurnoverTTC: 20000,
    })
    expect(d.lines.map(l => [l.key, l.amount])).toEqual([
      ['tva', 1900], ['fodec', 10], ['timbre', 5], ['rs_honoraires', 45], ['irpp_salaires', 900], ['css', 50], ['tfp', 200], ['foprolos', 100], ['tcl', 40],
    ])
    expect(d.total).toBe(3250)
    expect(d.nil).toBe(false)
  })
})

describe('LF 2027 art. 82 : échéances de l\u2019amnistie', () => {
  it('ajoute les deux échéances de 2027 et seulement en 2027', () => {
    const y27 = deadlinesForYear(2027, { legalForm: 'PM', teledeclaration: false }).filter(d => d.kind === 'amnesty')
    expect(y27.map(d => d.date)).toEqual(['2027-06-30', '2027-09-30'])
    expect(deadlinesForYear(2026, { legalForm: 'PM', teledeclaration: false }).some(d => d.kind === 'amnesty')).toBe(false)
  })
})
