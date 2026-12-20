import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { getCompanyProfile } from '@/lib/company-profile'
import { hrPlusSchemaError } from '@/lib/payroll-movements'
import { buildLeaveBalances } from '@/lib/hr-leave'
import { isHeadOfFamily } from '@/lib/payroll-payslip'
import {
  DOCUMENT_TYPES, MONTH_NAMES, annualWithholding, computeFinalSettlement, docText, formatDate, formatDt, todayTunis, partyVars,
  salaryAttestation, type DocLang, type DocumentType,
} from '@/lib/hr-documents'
import { getHrSettingsSafe, hrPlusErrorResponse, loadPayrollParams, movementsWithRemaining } from '@/services/hr-plus'

/**
 * GET /api/hr/documents?employeeId=&type=work|salary|withholding|settlement&lang=fr|ar
 *   [&year=] (certificat de retenue)  [&lastN=3] (attestation de salaire)
 *   [&exitDate=AAAA-MM-JJ&indemnity=&indemnityTaxable=1] (solde de tout compte)
 * Renvoie le document prêt à imprimer : titre, paragraphes, tableau éventuel, formule finale, signatures.
 * Les textes viennent de lib/hr-documents (langue du document indépendante de la langue de l'interface).
 */
interface DocTable { headers: string[]; rows: string[][]; footer?: string[] | null }

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied

  const employeeId = sp.get('employeeId')
  const type = sp.get('type') as DocumentType | null
  const lang: DocLang = sp.get('lang') === 'ar' ? 'ar' : 'fr'
  if (!employeeId) return NextResponse.json({ error: 'Salarié requis' }, { status: 400 })
  if (!type || !DOCUMENT_TYPES.includes(type)) return NextResponse.json({ error: 'Type de document invalide (work, salary, withholding, settlement)' }, { status: 400 })
  const now = new Date()
  const y = parseInt(sp.get('year') || '', 10)
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.getFullYear()

  try {
    const employee = await prisma.employee.findFirst({
      where: { id: employeeId, tenantId: ctx.tenantId },
      select: {
        id: true, employeeNumber: true, firstName: true, lastName: true, cin: true, cnssNumber: true, departement: true,
        poste: true, hireDate: true, salary: true, situationFamiliale: true, enfantsCharge: true, isActive: true,
      },
    })
    if (!employee) return NextResponse.json({ error: 'Salarié introuvable' }, { status: 404 })
    const company = await getCompanyProfile(ctx.tenantId).catch(() => null)
    const companyAddress = company ? [company.address, [company.zipCode, company.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null

    let exitDate: Date | null = null
    if (type === 'settlement') {
      const raw = sp.get('exitDate')
      exitDate = raw ? new Date(raw) : now
      if (Number.isNaN(exitDate.getTime())) return NextResponse.json({ error: 'Date de sortie invalide' }, { status: 400 })
      if (exitDate < new Date(employee.hireDate)) return NextResponse.json({ error: "La date de sortie précède la date d'embauche" }, { status: 400 })
    }

    const vars = partyVars({
      companyName: company?.name ?? '—',
      matriculeFiscal: company?.matriculeFiscal,
      companyAddress,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      cin: employee.cin,
      cnssNumber: employee.cnssNumber,
      position: employee.poste,
      department: employee.departement,
      hireDate: employee.hireDate,
      exitDate,
    }, lang)
    const M = (m: number) => MONTH_NAMES[lang][m - 1] ?? String(m)
    const money = (v: unknown) => formatDt(v, lang)

    let title = ''
    const paragraphs: string[] = []
    let table: DocTable | null = null
    let closing = docText(lang, 'closing')
    const signatures = [docText(lang, 'employer_sign')]
    const notes: string[] = []
    const warnings: string[] = []
    let extra: Record<string, unknown> = {}

    if (type === 'work') {
      title = docText(lang, 'work_title')
      paragraphs.push(docText(lang, employee.isActive ? 'work_body' : 'work_body_exit', vars))
    } else if (type === 'salary') {
      const lastN = Math.min(12, Math.max(1, parseInt(sp.get('lastN') || '3', 10) || 3))
      const payslips = await prisma.paySlip.findMany({
        where: { tenantId: ctx.tenantId, employeeId: employee.id, statut: { not: 'CANCELLED' } },
        orderBy: [{ annee: 'desc' }, { mois: 'desc' }],
        take: lastN,
      })
      const att = salaryAttestation(payslips, lastN)
      title = docText(lang, 'salary_title')
      paragraphs.push(docText(lang, 'salary_body', { ...vars, base: money(employee.salary), count: att.count, avgGross: money(att.averageGross), avgNet: money(att.averageNet) }))
      if (att.count) {
        table = {
          headers: [docText(lang, 'month'), docText(lang, 'gross'), docText(lang, 'net')],
          rows: att.months.map(m => [`${M(m.month)} ${m.year}`, money(m.gross), money(m.net)]),
        }
      } else {
        warnings.push('Aucun bulletin de paie : les moyennes sont à 0.')
      }
    } else if (type === 'withholding') {
      const payslips = await prisma.paySlip.findMany({ where: { tenantId: ctx.tenantId, employeeId: employee.id, annee: year } })
      const w = annualWithholding(payslips, year)
      title = docText(lang, 'withholding_title', { year })
      paragraphs.push(docText(lang, 'withholding_body', { ...vars, year }))
      table = {
        headers: ['month', 'gross', 'taxable', 'irpp', 'css', 'net'].map(k => docText(lang, k)),
        rows: w.perMonth.map(r => [M(r.month), money(r.gross), money(r.taxable), money(r.irpp), money(r.css), money(r.net)]),
        footer: [docText(lang, 'total'), money(w.gross), money(w.taxable), money(w.irpp), money(w.css), money(w.net)],
      }
      paragraphs.push(`${docText(lang, 'cnss')} : ${money(w.cnss)} — ${docText(lang, 'total_withheld')} : ${money(w.totalWithheld)}`)
      if (!w.months) warnings.push(`Aucun bulletin de paie pour ${year}.`)
      closing = ''
    } else {
      // Solde de tout compte
      const exit = exitDate as Date
      const exitYear = exit.getUTCFullYear()
      const { settings, available } = await getHrSettingsSafe(ctx.tenantId)
      if (!available) warnings.push('Paramètres RH absents (migration 20261218110000) : 1 jour de congé acquis par mois retenu.')
      const absences = await prisma.absence.findMany({
        where: {
          tenantId: ctx.tenantId, employeeId: employee.id, type: 'CONGE_PAYE', statut: 'APPROUVE',
          dateDebut: { lt: new Date(Date.UTC(exitYear + 1, 0, 1)) }, dateFin: { gte: new Date(Date.UTC(exitYear, 0, 1)) },
        },
        select: { employeeId: true, type: true, statut: true, dateDebut: true, dateFin: true },
      })
      const [leave] = buildLeaveBalances([employee], absences, { year: exitYear, uptoMonth: exit.getUTCMonth() + 1, daysPerMonth: settings.leaveDaysPerMonth })
      let remainingLoans = 0
      try {
        const movements = await movementsWithRemaining(ctx.tenantId, { employeeId: employee.id })
        remainingLoans = movements.filter(m => m.status === 'ACTIVE').reduce((s, m) => s + m.remaining, 0)
      } catch (e) {
        const schema = hrPlusSchemaError(e)
        if (!schema) throw e
        warnings.push('Prêts et avances non pris en compte : ' + schema)
      }
      const params = await loadPayrollParams(ctx.tenantId)
      const ind = Number((sp.get('indemnity') || '0').replace(',', '.'))
      const s = computeFinalSettlement({
        baseSalary: Number(employee.salary),
        hireDate: employee.hireDate,
        exitDate: exit,
        leaveBalanceDays: leave?.balance ?? 0,
        indemnity: Number.isFinite(ind) ? ind : 0,
        indemnityTaxable: sp.get('indemnityTaxable') === '1',
        remainingLoans,
        isHeadOfFamily: isHeadOfFamily({ situationFamiliale: employee.situationFamiliale }),
        childrenCount: employee.enfantsCharge,
      }, params)
      title = docText(lang, 'settlement_title')
      paragraphs.push(docText(lang, 'settlement_body', { ...vars, net: money(s.net), exit: s.exitDate }))
      const rows: string[][] = [
        [docText(lang, 'prorated', { days: s.daysWorked }), money(s.proratedSalary)],
        [docText(lang, 'leave', { days: s.leaveDays }), money(s.leaveCompensation)],
      ]
      if (s.indemnity > 0) rows.push([docText(lang, 'indemnity'), money(s.indemnity)])
      rows.push([docText(lang, 'gross'), money(s.gross)])
      rows.push([docText(lang, 'cnss'), `-${money(s.cnss)}`])
      rows.push([docText(lang, 'irpp'), `-${money(s.irpp)}`])
      rows.push([docText(lang, 'css'), `-${money(s.css)}`])
      if (s.loansWithheld > 0) rows.push([docText(lang, 'loans'), `-${money(s.loansWithheld)}`])
      table = { headers: [docText(lang, 'label'), docText(lang, 'amount')], rows, footer: [docText(lang, 'net_to_pay'), money(s.net)] }
      if (s.loansNotWithheld > 0) notes.push(docText(lang, 'loans_left', { v: money(s.loansNotWithheld) }))
      notes.push(docText(lang, 'estimate'))
      closing = docText(lang, 'closing_settlement')
      signatures.push(docText(lang, 'employee_sign'))
      extra = { settlement: s, leaveBalanceDays: leave?.balance ?? 0, remainingLoans }
    }

    return NextResponse.json({
      type, lang, dir: lang === 'ar' ? 'rtl' : 'ltr', company, title, paragraphs, table, closing, notes, warnings, signatures,
      doneAt: docText(lang, 'done_at', { city: company?.city || '……', date: todayTunis(now) }),
      employee: { id: employee.id, employeeNumber: employee.employeeNumber, name: vars.name },
      year,
      ...extra,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Date de sortie invalide') return NextResponse.json({ error: err.message }, { status: 400 })
    return hrPlusErrorResponse(err, 'Génération du document impossible')
  }
}
