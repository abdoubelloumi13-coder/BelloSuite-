/**
 * Déclaration trimestrielle des salaires CNSS : fichier de télédéclaration au format
 * « Trace d'enregistrement du support magnétique des télédéclarations de salaires, nouvelle version 2012 »
 * (services.cnss.tn/FileControl/Desc_File_cnss_2012.pdf). Un enregistrement de 122 caractères par assuré :
 *
 *   N° employeur (matricule 8 + clé 2) | code d'exploitation 4 | trimestre 1 | année 4 | n° page 3 | n° ligne 2 |
 *   n° assuré (matricule 8 + clé 2) | identité 60 | n° CIN 8 | salaire du trimestre en millimes 10 | zone vierge 10
 *
 * 12 lignes par page, pages et lignes consécutives. Nom du fichier : DS + employeur(10) + code(4) + '.' + T + AAAA.
 * Le salaire déclaré est l'assiette des cotisations, c'est-à-dire le brut du bulletin (BelloSuite calcule la CNSS sur le brut).
 */
import { alpha, num, millimes, r3, type FileIssue } from './common'

export interface CnssEmployee {
  id: string
  name: string
  cnssNumber: string | null
  cin: string | null
  /** Bruts des bulletins du trimestre. */
  salaries: number[]
}

export interface CnssInput {
  employer: string
  code: string
  quarter: 1 | 2 | 3 | 4
  year: number
  employees: CnssEmployee[]
  /** Taux salarial et patronal (%), pour l'état récapitulatif. */
  employeeRate: number
  employerRate: number
}

export const quarterMonths = (q: number) => [3 * q - 2, 3 * q - 1, 3 * q]

export function cnssFilename(employer: string, code: string, quarter: number, year: number) {
  return `DS${employer.replace(/\D/g, '').padStart(10, '0')}${code.padStart(4, '0')}.${quarter}${year}`
}

export function buildCnssDeclaration(input: CnssInput) {
  const issues: FileIssue[] = []
  const employer = input.employer.replace(/\D/g, '')
  if (employer.length !== 10) issues.push({ level: 'error', message: 'N° employeur CNSS manquant ou invalide (8 chiffres + clé de 2 chiffres), à saisir dans les paramètres.' })
  const code = (input.code || '0000').replace(/\D/g, '').padStart(4, '0').slice(0, 4)

  const rows = input.employees
    .map(e => ({ ...e, total: r3(e.salaries.reduce((s, x) => s + (Number(x) || 0), 0)) }))
    .filter(e => e.total > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))

  for (const e of rows) {
    const cnss = (e.cnssNumber ?? '').replace(/\D/g, '')
    const cin = (e.cin ?? '').replace(/\D/g, '')
    if (cnss.length !== 10) issues.push({ level: 'error', who: e.name, message: 'N° d\u2019assuré CNSS manquant ou invalide (10 chiffres)' })
    if (cin.length !== 8) issues.push({ level: 'error', who: e.name, message: 'N° de CIN manquant ou invalide (8 chiffres)' })
    if (millimes(e.total) > 9_999_999_999) issues.push({ level: 'error', who: e.name, message: 'Salaire trop élevé pour la zone' })
  }

  const lines: string[] = []
  if (!issues.some(i => i.level === 'error')) {
    rows.forEach((e, i) => {
      const page = Math.floor(i / 12) + 1, line = (i % 12) + 1
      const rec = num(employer, 10) + num(code, 4) + num(input.quarter, 1) + num(input.year, 4)
        + num(page, 3) + num(line, 2)
        + num((e.cnssNumber ?? '').replace(/\D/g, ''), 10)
        + alpha(e.name, 60)
        + num((e.cin ?? '').replace(/\D/g, ''), 8)
        + num(millimes(e.total), 10)
        + ' '.repeat(10)
      if (rec.length !== 122) throw new Error(`Enregistrement CNSS de ${rec.length} caractères`)
      lines.push(rec)
    })
  }

  const totalSalaries = r3(rows.reduce((s, e) => s + e.total, 0))
  const employeeShare = r3(totalSalaries * input.employeeRate / 100)
  const employerShare = r3(totalSalaries * input.employerRate / 100)
  if (!rows.length) issues.push({ level: 'warning', message: `Aucun bulletin de paie sur le ${input.quarter}e trimestre ${input.year}.` })

  return {
    quarter: input.quarter, year: input.year,
    filename: cnssFilename(employer || '0', code, input.quarter, input.year),
    content: lines.length ? lines.join('\r\n') + '\r\n' : '',
    employees: rows.map((e, i) => ({ id: e.id, name: e.name, cnssNumber: e.cnssNumber, cin: e.cin, page: Math.floor(i / 12) + 1, line: (i % 12) + 1, months: e.salaries.map(r3), total: e.total })),
    totals: { count: rows.length, salaries: totalSalaries, employeeShare, employerShare, contributions: r3(employeeShare + employerShare), employeeRate: input.employeeRate, employerRate: input.employerRate },
    issues,
  }
}
