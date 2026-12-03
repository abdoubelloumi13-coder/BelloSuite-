/**
 * Déclaration annuelle de l'employeur, partie salaires : fichier récapitulatif DECEMP_AA (51 enregistrements de
 * 38 caractères) et annexe I ANXEMP_1_AA_1 (enregistrements E1, L1, T1 de 399 caractères), selon le cahier des
 * charges de la DGI « Dépôt de la déclaration d'employeur », version 2025 (jibaya.tn, EMPCCA_25V3).
 *
 * Règles du cahier des charges : ASCII, zones alphanumériques cadrées à gauche (espaces), numériques cadrées à
 * droite (zéros), montants en millimes sans signe ni séparateur, dates JJMMAAAA, taux 999V99.
 * Seules les retenues sur salaires (code 010) et la contribution sociale de solidarité (code 300) sont remplies ;
 * les autres lignes du récapitulatif sont déposées à zéro avec leur taux.
 */
import { alpha, num, millimes, r3, ddmmyyyy, type FiscalId, type FileIssue } from './common'

/** Les 51 enregistrements du récapitulatif, dans l'ordre : code et contenu de la zone 19 à 23. */
export const DECEMP_LINES: Array<[string, string | null]> = [
  ['010', '00000'], ['170', '02000'], ['300', null], ['021', '01000'], ['022', '01000'], ['023', '01500'], ['024', '01500'],
  ['027', '01000'], ['030', '00300'], ['400', '00500'], ['040', '00500'], ['260', '01000'], ['060', '02000'], ['071', '02000'],
  ['072', '02000'], ['073', '02000'], ['074', '02000'], ['241', '01000'], ['242', '01000'], ['091', '02000'], ['092', '02000'],
  ['093', '02000'], ['094', '02000'], ['100', '01500'], ['110', '01000'], ['121', '00250'], ['122', '00250'], ['123', '01500'],
  ['132', '00100'], ['133', '00050'], ['134', '00050'], ['135', '00150'], ['140', '02500'], ['150', '10000'], ['160', '00000'],
  ['270', '02500'], ['271', '01500'], ['200', '00100'], ['500', '00500'], ['191', '01000'], ['192', '02000'], ['051', '01500'],
  ['052', '01500'], ['220', '02500'], ['250', '00150'], ['251', '00100'], ['280', '02500'], ['290', '00300'], ['600', '00300'],
]

export interface EmployerPayslip { month: number; joursTravailles: number; brut: unknown; imposable: unknown; irpp: unknown; css: unknown; net: unknown }
export interface EmployerEmployee {
  id: string; name: string; cin: string | null; job: string | null; address: string | null
  etatCivil: string; children: number; hireDate: Date | null; payslips: EmployerPayslip[]
}
export interface EmployerInput {
  year: number
  fiscalId: FiscalId | null
  company: { name: string; activity: string; city: string; street: string; postalCode: string }
  employees: EmployerEmployee[]
  act?: 0 | 1 | 2
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const FAMILY: Record<string, number> = { CELIBATAIRE: 1, MARIE: 2, DIVORCE: 3, VEUF: 4 }

function idZone(f: FiscalId, year: number) { return num(f.number, 7) + alpha(f.key, 1) + alpha(f.category, 1) + num(f.establishment, 3) + alpha(year, 4) }

export function employerFilenames(year: number) {
  const yy = String(year % 100).padStart(2, '0')
  return { recap: `DECEMP_${yy}`, annex1: `ANXEMP_1_${yy}_1` }
}

export function buildEmployerDeclaration(input: EmployerInput) {
  const issues: FileIssue[] = []
  const f = input.fiscalId
  if (!f) issues.push({ level: 'error', message: 'Matricule fiscal de l\u2019entreprise manquant ou invalide (ex. 1234567A/A/M/000), à saisir dans le profil de l\u2019entreprise.' })
  else if (f.category === 'E') issues.push({ level: 'error', message: 'La catégorie du matricule ne peut pas être E (établissement secondaire).' })
  if (f && f.establishment !== '000') issues.push({ level: 'warning', message: 'Le numéro d\u2019établissement secondaire doit être 000 : il est forcé à 000 dans le fichier.' })
  const fid: FiscalId | null = f ? { ...f, establishment: '000' } : null

  const yearStart = new Date(input.year, 0, 1), yearEnd = new Date(input.year, 11, 31)
  const rows = input.employees
    .map(e => {
      const ps = e.payslips.filter(p => p.month >= 1 && p.month <= 12)
      const sum = (k: keyof EmployerPayslip) => r3(ps.reduce((s, p) => s + (Number(p[k]) || 0), 0))
      const months = ps.map(p => p.month)
      let start = months.length ? new Date(input.year, Math.min(...months) - 1, 1) : yearStart
      if (e.hireDate && e.hireDate > start && e.hireDate <= yearEnd) start = new Date(e.hireDate.getFullYear(), e.hireDate.getMonth(), e.hireDate.getDate())
      const end = months.length ? new Date(input.year, Math.max(...months), 0) : yearEnd
      return {
        ...e, start, end, days: Math.min(999, ps.reduce((s, p) => s + (Number(p.joursTravailles) || 0), 0)),
        brut: sum('brut'), taxable: sum('imposable'), irpp: sum('irpp'), css: sum('css'), net: sum('net'), count: ps.length,
      }
    })
    .filter(e => e.count > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))

  for (const e of rows) {
    if ((e.cin ?? '').replace(/\D/g, '').length !== 8) issues.push({ level: 'error', who: e.name, message: 'N° de CIN manquant ou invalide (8 chiffres)' })
    if (!e.address) issues.push({ level: 'warning', who: e.name, message: 'Adresse manquante' })
  }
  if (!rows.length) issues.push({ level: 'warning', message: `Aucun bulletin de paie en ${input.year}.` })

  const totals = {
    count: rows.length,
    taxable: r3(rows.reduce((s, e) => s + e.taxable, 0)),
    irpp: r3(rows.reduce((s, e) => s + e.irpp, 0)),
    css: r3(rows.reduce((s, e) => s + e.css, 0)),
    net: r3(rows.reduce((s, e) => s + e.net, 0)),
    brut: r3(rows.reduce((s, e) => s + e.brut, 0)),
  }

  let recap = '', annex1 = ''
  if (fid && !issues.some(i => i.level === 'error')) {
    const id = idZone(fid, input.year)
    // Annexe I
    const head = 'E1' + id + 'An1' + num(input.act ?? 0, 1) + num(rows.length, 6)
      + alpha(input.company.name, 40) + alpha(input.company.activity, 40)
      + alpha(input.company.city, 40) + alpha(input.company.street, 72) + num(0, 4) + num((input.company.postalCode || '').replace(/\D/g, '').slice(0, 4) || 0, 4)
      + ' '.repeat(171)
    const amounts = (e: { taxable: number; irpp: number; css: number; net: number }) =>
      num(millimes(e.taxable), 15) + num(0, 15) + num(millimes(e.taxable), 15) + num(0, 15)
      + num(millimes(e.irpp), 15) + num(0, 15) + num(millimes(e.css), 15) + num(millimes(e.net), 15)
    const body = rows.map((e, i) => 'L1' + id + num(i + 1, 6) + '2' + num((e.cin ?? '').replace(/\D/g, ''), 8) + ' '.repeat(5)
      + alpha(e.name, 40) + alpha(e.job, 40) + alpha(e.address, 120)
      + num(FAMILY[e.etatCivil] ?? 1, 1) + num(Math.min(99, e.children || 0), 2)
      + ddmmyyyy(e.start) + ddmmyyyy(e.end) + num(e.days, 3)
      + amounts(e) + ' '.repeat(19))
    const tail = 'T1' + id + ' '.repeat(242) + amounts(totals) + ' '.repeat(19)
    for (const rec of [head, ...body, tail]) if (rec.length !== 399) throw new Error(`Enregistrement d'annexe de ${rec.length} caractères`)
    annex1 = [head, ...body, tail].join('\r\n') + '\r\n'

    // Récapitulatif
    const lines = ['000' + num(fid.number, 7) + alpha(fid.key, 1) + alpha(fid.category, 1) + '000' + alpha(input.year, 4) + '0111111' + ' '.repeat(12)]
    for (const [code, zone] of DECEMP_LINES) {
      if (code === '300') lines.push(code + ' '.repeat(20) + num(millimes(totals.css), 15))
      else if (code === '010') lines.push(code + num(millimes(totals.taxable), 15) + zone + num(millimes(totals.irpp), 15))
      else lines.push(code + num(0, 15) + zone + num(0, 15))
    }
    lines.push('999' + ' '.repeat(20) + num(millimes(totals.irpp) + millimes(totals.css), 15))
    for (const rec of lines) if (rec.length !== 38) throw new Error(`Enregistrement récapitulatif de ${rec.length} caractères`)
    if (lines.length !== 51) throw new Error(`Récapitulatif de ${lines.length} enregistrements`)
    recap = lines.join('\r\n') + '\r\n'
  }

  return {
    year: input.year,
    filenames: employerFilenames(input.year),
    recap, annex1,
    employees: rows.map(e => ({ id: e.id, name: e.name, cin: e.cin, start: isoDay(e.start), end: isoDay(e.end), days: e.days, brut: e.brut, taxable: e.taxable, irpp: e.irpp, css: e.css, net: e.net })),
    totals, issues,
  }
}
