/**
 * Déclarations prêtes à déposer : profil déclaratif (Tenant.settings.declarations), récapitulatif mensuel,
 * CNSS trimestrielle, déclaration de l'employeur (salaires), calendrier fiscal et rappels par e-mail.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { BusinessError } from '@/lib/errors'
import { readProfile, parseFiscalId, type DeclarationProfile } from '@/lib/declarations/common'
import { buildMonthlyDeclaration } from '@/lib/declarations/monthly'
import { buildCnssDeclaration, quarterMonths } from '@/lib/declarations/cnss'
import { buildEmployerDeclaration } from '@/lib/declarations/employer'
import { upcomingDeadlines, reminderStage, deadlinesForYear } from '@/lib/declarations/calendar'
import { DEFAULT_PAYROLL_PARAMS_2026, payrollParamsFromRecord, roundMillime, stateCnssSupportRate } from '@/lib/payroll'
import { getStateCnssSupportStart } from '@/services/hr-plus'
import { getVATDeclaration } from '@/services/accounting'
import { EXCLUDED_SALE_STATUSES, monthRange } from '@/lib/vat-declaration'
import type { ModuleKey } from '@/lib/module-access'
import { loadTenantModuleState } from '@/lib/module-guard'

const has = (enabled: ModuleKey[], m: ModuleKey) => enabled.includes(m)

async function tenantBasics(tenantId: string) {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, matriculeFiscal: true, address: true, city: true, zipCode: true, settings: true } })
  if (!t) throw new BusinessError('Entreprise introuvable', 404)
  return { ...t, profile: readProfile(t.settings) }
}

export async function getDeclarationProfile(tenantId: string) {
  const t = await tenantBasics(tenantId)
  return { profile: t.profile, matriculeFiscal: t.matriculeFiscal, fiscalIdValid: !!parseFiscalId(t.matriculeFiscal, t.profile.legalForm), company: { name: t.name, address: t.address, city: t.city, zipCode: t.zipCode } }
}

export async function saveDeclarationProfile(tenantId: string, patch: Partial<DeclarationProfile>) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`
    const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } })
    const settings = (t?.settings && typeof t.settings === 'object' ? t.settings : {}) as Record<string, unknown>
    const prev = (settings.declarations && typeof settings.declarations === 'object' ? settings.declarations : {}) as Record<string, unknown>
    const next = { ...prev, ...patch }
    const profile = readProfile({ declarations: next })
    await tx.tenant.update({ where: { id: tenantId }, data: { settings: { ...settings, declarations: { ...prev, ...profile } } as Prisma.InputJsonValue } })
    return profile
  })
}

async function payrollRates(tenantId: string) {
  try {
    const rec = await prisma.paieParameters.findUnique({ where: { tenantId } })
    const p = payrollParamsFromRecord(rec as unknown as Record<string, unknown> | null)
    return { employee: p.cnssEmployeeRate, employer: p.cnssEmployerRate, smig: p.smigMonthly }
  } catch {
    return { employee: DEFAULT_PAYROLL_PARAMS_2026.cnssEmployeeRate, employer: DEFAULT_PAYROLL_PARAMS_2026.cnssEmployerRate, smig: DEFAULT_PAYROLL_PARAMS_2026.smigMonthly }
  }
}

// ─── Déclaration mensuelle ──────────────────────────────────────────────────

export async function getMonthlyDeclaration(tenantId: string, month: number, year: number, enabled: ModuleKey[]) {
  const t = await tenantBasics(tenantId)
  const { start, end } = monthRange(month, year)
  const sales = has(enabled, 'commercial') || has(enabled, 'accounting')
  const [vat, withholdings, slips, localSales] = await Promise.all([
    sales ? getVATDeclaration(month, year, tenantId).catch(() => null) : Promise.resolve(null),
    prisma.withholdingTax.findMany({ where: { tenantId, direction: 'DECLARED', periodMonth: month, periodYear: year }, select: { serviceType: true, grossAmount: true, taxAmount: true } }),
    has(enabled, 'hr')
      ? prisma.paySlip.findMany({ where: { tenantId, mois: month, annee: year, statut: { not: 'CANCELLED' } }, select: { brutGlobal: true, irpp: true, css: true } })
      : Promise.resolve([]),
    sales
      ? prisma.invoice.findMany({ where: { tenantId, type: { in: ['INVOICE', 'CREDIT_NOTE'] }, status: { notIn: [...EXCLUDED_SALE_STATUSES] }, date: { gte: start, lte: end } }, select: { type: true, totalTTC: true, vatExemption: true } })
      : Promise.resolve(null),
  ])
  const sum = (xs: Array<Record<string, unknown>>, k: string) => xs.reduce((s, x) => s + (Number(x[k]) || 0), 0)
  const decl = buildMonthlyDeclaration({
    month, year, profile: t.profile,
    vat: vat ? { vatDue: vat.vatDue, vatCredit: vat.vatCredit, fodec: vat.fodec, stamp: vat.stamp, collected: vat.collected.total, deductible: vat.deductible.total, previousCredit: vat.previousCredit } : null,
    withholdings: withholdings.map(w => ({ serviceType: w.serviceType, gross: w.grossAmount, tax: w.taxAmount })),
    payroll: slips.length ? { gross: sum(slips, 'brutGlobal'), irpp: sum(slips, 'irpp'), css: sum(slips, 'css'), count: slips.length } : null,
    localTurnoverTTC: localSales ? localSales.filter(i => i.vatExemption !== 'EXPORT').reduce((s, i) => s + (i.type === 'CREDIT_NOTE' ? -1 : 1) * Number(i.totalTTC), 0) : null,
  })
  const due = deadlinesForYear(month === 12 ? year + 1 : year, t.profile).find(d => d.key === `monthly:${year}-${month}`)
  return { ...decl, deadline: due?.date ?? null, profile: t.profile, payslips: slips.length, certificates: withholdings.length }
}

// ─── CNSS ───────────────────────────────────────────────────────────────────

export async function getCnssDeclaration(tenantId: string, quarter: 1 | 2 | 3 | 4, year: number) {
  const t = await tenantBasics(tenantId)
  const months = quarterMonths(quarter)
  const [slips, rates] = await Promise.all([
    prisma.paySlip.findMany({
      where: { tenantId, annee: year, mois: { in: months }, statut: { not: 'CANCELLED' } },
      select: { mois: true, brutGlobal: true, employee: { select: { id: true, firstName: true, lastName: true, cnssNumber: true, cin: true } } },
    }),
    payrollRates(tenantId),
  ])
  const byEmp = new Map<string, { id: string; name: string; cnssNumber: string | null; cin: string | null; salaries: number[] }>()
  for (const s of slips) {
    const e = s.employee
    const cur = byEmp.get(e.id) ?? { id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), cnssNumber: e.cnssNumber, cin: e.cin, salaries: [0, 0, 0] }
    cur.salaries[months.indexOf(s.mois)] += Number(s.brutGlobal) || 0
    byEmp.set(e.id, cur)
  }
  const decl = buildCnssDeclaration({ employer: t.profile.cnssEmployer, code: t.profile.cnssCode, quarter, year, employees: [...byEmp.values()], employeeRate: rates.employee, employerRate: rates.employer })
  // LF 2027 art. 14 : part patronale prise en charge par l'État (dans la limite du SMIG), à déduire du montant à payer
  const supportStart = await getStateCnssSupportStart(tenantId)
  const stateSupport = roundMillime(slips.reduce((sum, s) => {
    const rate = stateCnssSupportRate(supportStart, year, s.mois)
    return rate > 0 ? sum + Math.min(Number(s.brutGlobal) || 0, rates.smig) * rates.employer / 100 * rate / 100 : sum
  }, 0))
  if (stateSupport > 0) {
    decl.totals = { ...decl.totals, stateSupport, employerDue: roundMillime(decl.totals.employerShare - stateSupport), contributionsDue: roundMillime(decl.totals.contributions - stateSupport) } as typeof decl.totals
  }
  return { ...decl, deadline: deadlinesForYear(quarter === 4 ? year + 1 : year, t.profile).find(d => d.key === `cnss:${year}-Q${quarter}`)?.date ?? null }
}

// ─── Déclaration de l'employeur ─────────────────────────────────────────────

function splitAddress(address: string | null) {
  return { street: (address ?? '').trim() }
}

export async function getEmployerDeclaration(tenantId: string, year: number) {
  const t = await tenantBasics(tenantId)
  const [slips, otherRs] = await Promise.all([
    prisma.paySlip.findMany({
      where: { tenantId, annee: year, statut: { not: 'CANCELLED' } },
      select: {
        mois: true, joursTravailles: true, brutGlobal: true, salaireImposable: true, irpp: true, css: true, netAPayer: true,
        employee: { select: { id: true, firstName: true, lastName: true, cin: true, poste: true, address: true, city: true, etatCivil: true, enfantsCharge: true, hireDate: true } },
      },
    }),
    prisma.withholdingTax.count({ where: { tenantId, direction: 'DECLARED', periodYear: year } }),
  ])
  const byEmp = new Map<string, Parameters<typeof buildEmployerDeclaration>[0]['employees'][number]>()
  for (const s of slips) {
    const e = s.employee
    const cur = byEmp.get(e.id) ?? {
      id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), cin: e.cin, job: e.poste,
      address: [e.address, e.city].filter(Boolean).join(' ') || null, etatCivil: e.etatCivil, children: e.enfantsCharge, hireDate: e.hireDate, payslips: [],
    }
    cur.payslips.push({ month: s.mois, joursTravailles: s.joursTravailles, brut: s.brutGlobal, imposable: s.salaireImposable, irpp: s.irpp, css: s.css, net: s.netAPayer })
    byEmp.set(e.id, cur)
  }
  const decl = buildEmployerDeclaration({
    year,
    fiscalId: parseFiscalId(t.matriculeFiscal, t.profile.legalForm),
    company: { name: t.name, activity: t.profile.activity, city: t.city ?? '', street: splitAddress(t.address).street, postalCode: t.zipCode ?? '' },
    employees: [...byEmp.values()],
  })
  if (otherRs > 0) decl.issues.push({ level: 'warning', message: `${otherRs} retenue(s) sur honoraires, loyers ou marchés en ${year} : l\u2019annexe II n\u2019est pas encore générée, à compléter sur TEJ.` })
  return { ...decl, deadline: deadlinesForYear(year + 1, t.profile).find(d => d.key === `employer:${year}`)?.date ?? null }
}

// ─── Calendrier et rappels ──────────────────────────────────────────────────

export async function getFiscalCalendar(tenantId: string, enabled: ModuleKey[], now = new Date()) {
  const t = await tenantBasics(tenantId)
  const employer = has(enabled, 'hr')
  return { profile: t.profile, company: t.name, upcoming: upcomingDeadlines(now, t.profile, { employer, days: 120 }), year: deadlinesForYear(now.getFullYear(), t.profile, { employer }) }
}

/** Rappels J-7, J-1 et J0 aux administrateurs ; chaque rappel n'est envoyé qu'une fois (clé enregistrée). */
export async function sendFiscalReminders(now: Date, send: (to: string[], subject: string, html: string, text: string) => Promise<{ ok: boolean }>, budgetMs = 20_000) {
  const stop = Date.now() + budgetMs
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')
  const tenants = await prisma.tenant.findMany({ where: { isActive: true }, select: { id: true, name: true, settings: true } })
  const sent: Array<{ tenantId: string; key: string; ok: boolean }> = []
  for (const t of tenants) {
    if (Date.now() > stop) break
    const mods: string[] = (await loadTenantModuleState(t.id)).enabled
    if (!mods.some(m => ['accounting', 'commercial', 'hr'].includes(m))) continue
    const profile = readProfile(t.settings)
    const settings = (t.settings && typeof t.settings === 'object' ? t.settings : {}) as Record<string, unknown>
    const decl = (settings.declarations && typeof settings.declarations === 'object' ? settings.declarations : {}) as Record<string, unknown>
    if (decl.reminders === false) continue
    const done = new Set(Array.isArray(decl.reminded) ? (decl.reminded as string[]) : [])
    const due = upcomingDeadlines(now, profile, { employer: mods.includes('hr'), days: 8 })
      .map(d => ({ d, stage: reminderStage(d.daysLeft) }))
      .filter(x => x.stage && !done.has(`${x.d.key}:${x.stage}`))
    if (!due.length) continue
    try {
      const to = (await prisma.user.findMany({ where: { tenantId: t.id, role: 'ADMIN', isActive: true }, select: { email: true } })).map(u => u.email)
      if (!to.length) continue
      const when = (n: number) => (n === 0 ? 'aujourd\u2019hui' : n === 1 ? 'demain' : `dans ${n} jours`)
      const items = due.map(({ d }) => `${d.title} (${d.period}) : ${when(d.daysLeft)}, le ${new Date(d.date + 'T12:00:00').toLocaleDateString('fr-TN')}`)
      const subject = due.length === 1 ? `Échéance fiscale ${when(due[0].d.daysLeft)} : ${due[0].d.title}` : `${due.length} échéances fiscales à venir`
      const url = `${base}/fr/declarations`
      const text = `${t.name}\n\n${items.map(i => '• ' + i).join('\n')}\n\nPréparer les déclarations : ${url}`
      const html = `<p>${t.name}</p><ul>${items.map(i => `<li>${i.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]!))}</li>`).join('')}</ul><p><a href="${url}">Préparer les déclarations</a></p>`
      const r = await send(to, subject, html, text)
      for (const { d, stage } of due) { done.add(`${d.key}:${stage}`); sent.push({ tenantId: t.id, key: `${d.key}:${stage}`, ok: r.ok }) }
      const keep = [...done].slice(-60)
      await prisma.$transaction(async tx => {
        const cur = await tx.tenant.findUnique({ where: { id: t.id }, select: { settings: true } })
        const s = (cur?.settings && typeof cur.settings === 'object' ? cur.settings : {}) as Record<string, unknown>
        const dd = (s.declarations && typeof s.declarations === 'object' ? s.declarations : {}) as Record<string, unknown>
        await tx.tenant.update({ where: { id: t.id }, data: { settings: { ...s, declarations: { ...dd, reminded: keep } } as Prisma.InputJsonValue } })
      })
    } catch (e) {
      console.error('[fiscal reminders]', t.id, (e as Error)?.message)
    }
  }
  return sent
}
