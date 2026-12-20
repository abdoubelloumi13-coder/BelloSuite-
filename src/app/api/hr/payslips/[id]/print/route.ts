import { NextRequest, NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api-auth'
import { requireAccess } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { getCompanyProfile } from '@/lib/company-profile'
import { roundMillime } from '@/lib/payroll'
import { MONTH_NAMES, PAYSLIP_LABELS, formatDate, type DocLang } from '@/lib/hr-documents'
import { getHrSettingsSafe, getPayslipLinesSafe, hrPlusErrorResponse } from '@/services/hr-plus'

/**
 * GET /api/hr/payslips/[id]/print?lang=fr|ar
 * Données du bulletin imprimable : en-tête entreprise, salarié, gains (colonnes + lignes BONUS / 13e mois),
 * retenues (CNSS, IRPP, CSS, absences, retards, avances, prêts, autres), totaux, libellés dans la langue choisie.
 * Langue par défaut : paramètre RH « langue du bulletin » (fr si la migration 20261218110000 manque).
 */
const n = (v: unknown) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

interface PrintRow { key: string; label: string; amount: number; base?: string | null; note?: string | null }

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sp = new URL(req.url).searchParams
  const ctx = await requireTenant(req, sp.get('tenantId'))
  if (ctx instanceof NextResponse) return ctx
  const denied = requireAccess(ctx, 'hr:read')
  if (denied) return denied
  try {
    const { id } = await params
    const payslip = await prisma.paySlip.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        employee: {
          select: {
            id: true, employeeNumber: true, firstName: true, lastName: true, cin: true, cnssNumber: true,
            departement: true, poste: true, hireDate: true, modePaie: true, banque: true, compteBancaire: true,
          },
        },
      },
    })
    if (!payslip) return NextResponse.json({ error: 'Bulletin de paie introuvable' }, { status: 404 })

    const { settings } = await getHrSettingsSafe(ctx.tenantId)
    const q = sp.get('lang')
    const lang: DocLang = q === 'ar' || q === 'fr' ? q : settings.payslipLanguage
    const L = PAYSLIP_LABELS[lang]
    const [lines, company] = await Promise.all([
      getPayslipLinesSafe(ctx.tenantId, payslip.id),
      getCompanyProfile(ctx.tenantId).catch(() => null),
    ])

    const p = payslip as unknown as Record<string, unknown>
    const earnings: PrintRow[] = [{ key: 'base_salary', label: L.base_salary, amount: roundMillime(n(p.salaireBase)), base: `${n(p.joursTravailles) || 26} j` }]
    const addE = (key: string, field: string, base?: string | null) => {
      const v = roundMillime(n(p[field]))
      if (v > 0) earnings.push({ key, label: L[key], amount: v, base: base ?? null })
    }
    addE('overtime', 'heuresSupMontant', n(p.heuresSupQte) > 0 ? `${n(p.heuresSupQte)} h` : null)
    addE('seniority', 'primeAnciennete')
    addE('transport', 'primeTransport')
    addE('meal', 'primePanier')
    addE('other_bonuses', 'autresPrimes')

    const deductions: PrintRow[] = []
    let movementTotal = 0
    for (const l of lines) {
      const amount = roundMillime(n(l.amount))
      if (amount <= 0) continue
      if (l.kind === 'BONUS' || l.kind === 'THIRTEENTH') {
        const notes = [!l.taxable ? L.not_taxable : '', !l.cnss ? L.not_cnss : ''].filter(Boolean).join(', ')
        earnings.push({ key: l.kind === 'THIRTEENTH' ? 'thirteenth' : 'bonus', label: l.kind === 'THIRTEENTH' ? L.thirteenth : l.label, amount, note: notes || null })
      } else if (l.kind === 'ADVANCE' || l.kind === 'LOAN') {
        movementTotal += amount
        const generic = l.kind === 'ADVANCE' ? L.advance : L.loan
        const custom = l.label && l.label !== 'Avance sur salaire' && l.label !== 'Remboursement de prêt' ? l.label : null
        deductions.push({ key: l.kind === 'ADVANCE' ? 'advance' : 'loan', label: generic, amount, note: custom })
      }
    }
    const before: PrintRow[] = []
    const addD = (key: string, field: string) => {
      const v = roundMillime(n(p[field]))
      if (v > 0) before.push({ key, label: L[key], amount: v })
    }
    addD('absences', 'deductionAbsences')
    addD('delays', 'deductionRetards')
    before.push({ key: 'cnss', label: L.cnss, amount: roundMillime(n(p.cnssSalaire)) })
    before.push({ key: 'irpp', label: L.irpp, amount: roundMillime(n(p.irpp)) })
    before.push({ key: 'css', label: L.css, amount: roundMillime(n(p.css)) })
    const other = roundMillime(n(p.autresDeductions) - movementTotal)
    if (other > 0) deductions.push({ key: 'other_deductions', label: L.other_deductions, amount: other })

    const gross = roundMillime(n(p.brutGlobal))
    const employerCnss = roundMillime(n(p.cnssPatronal))
    const e = payslip.employee
    return NextResponse.json({
      id: payslip.id,
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      labels: L,
      company,
      reference: payslip.reference,
      period: `${MONTH_NAMES[lang][payslip.mois - 1] ?? payslip.mois} ${payslip.annee}`,
      month: payslip.mois,
      year: payslip.annee,
      statut: payslip.statut,
      employee: {
        employeeNumber: e.employeeNumber,
        name: `${e.firstName} ${e.lastName}`.trim(),
        cin: e.cin, cnssNumber: e.cnssNumber, department: e.departement, position: e.poste,
        hireDate: formatDate(e.hireDate),
        paymentMode: L[e.modePaie] ?? e.modePaie,
        bank: e.banque,
        rib: e.compteBancaire,
      },
      joursTravailles: n(p.joursTravailles),
      earnings,
      deductions: [...before, ...deductions],
      totals: {
        gross,
        taxable: roundMillime(n(p.salaireImposable)),
        net: roundMillime(n(p.netAPayer)),
        employerCnss,
        employerCost: roundMillime(gross + employerCnss),
      },
      lines: lines.map(l => ({ id: l.id, kind: l.kind, label: l.label, amount: roundMillime(n(l.amount)), taxable: l.taxable, cnss: l.cnss, exceptional: l.exceptional })),
    })
  } catch (err) {
    return hrPlusErrorResponse(err, 'Bulletin imprimable indisponible')
  }
}
