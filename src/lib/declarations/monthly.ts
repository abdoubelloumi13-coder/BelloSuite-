/**
 * Récapitulatif de la déclaration mensuelle d'impôts (pur) : les montants à reporter rubrique par rubrique sur
 * la télédéclaration de la DGI (TVA, FODEC, retenues à la source, retenues sur salaires et CSS, TFP, FOPROLOS,
 * TCL, droit de timbre). Les certificats de retenue sont déposés à part sur TEJ (fichier XML existant).
 *
 * TFP et FOPROLOS : sur les salaires bruts du mois, aux taux du profil (TFP 1 % pour les industries
 * manufacturières, 2 % pour les autres ; FOPROLOS 1 %). TCL : 0,2 % du chiffre d'affaires brut local TTC
 * (hors export), sans le minimum par local ni le plafond qui restent à vérifier par l'entreprise.
 */
import { r3, type DeclarationProfile } from './common'

export interface MonthlyVat { vatDue: number; vatCredit: number; fodec: number; stamp: number; collected: number; deductible: number; previousCredit: number }
export interface MonthlyWithholding { serviceType: string; gross: unknown; tax: unknown }
export interface MonthlyPayroll { gross: number; irpp: number; css: number; count: number }

export interface MonthlyLine { key: string; label: string; base: number | null; rate: number | null; amount: number; note?: string }

const SERVICE_LABELS: Record<string, string> = {
  PRESTATION_SERVICE: 'Retenues sur prestations et marchés', HONORAIRES: 'Retenues sur honoraires', LOYERS: 'Retenues sur loyers',
  DIVIDENDES: 'Retenues sur revenus des capitaux mobiliers', INTERETS: 'Retenues sur intérêts', ROYALTIES: 'Retenues sur redevances',
  REMUNERATION: 'Retenues sur rémunérations', AUTRE: 'Autres retenues à la source',
}

export function buildMonthlyDeclaration(input: {
  month: number; year: number; profile: DeclarationProfile
  vat: MonthlyVat | null
  withholdings: MonthlyWithholding[]
  payroll: MonthlyPayroll | null
  localTurnoverTTC: number | null
}) {
  const lines: MonthlyLine[] = []
  const v = input.vat
  if (v) {
    lines.push({ key: 'tva', label: 'TVA due', base: null, rate: null, amount: r3(v.vatDue),
      note: v.vatCredit > 0 ? `Crédit de TVA à reporter : ${v.vatCredit.toFixed(3)} DT` : undefined })
    if (v.fodec > 0) lines.push({ key: 'fodec', label: 'FODEC', base: null, rate: 1, amount: r3(v.fodec) })
    if (v.stamp > 0) lines.push({ key: 'timbre', label: 'Droit de timbre sur factures', base: null, rate: null, amount: r3(v.stamp) })
  }
  const byType = new Map<string, { gross: number; tax: number; count: number }>()
  for (const w of input.withholdings) {
    const k = SERVICE_LABELS[w.serviceType] ? w.serviceType : 'AUTRE'
    const cur = byType.get(k) ?? { gross: 0, tax: 0, count: 0 }
    cur.gross += Number(w.gross) || 0; cur.tax += Number(w.tax) || 0; cur.count++
    byType.set(k, cur)
  }
  for (const [k, x] of byType) lines.push({ key: `rs_${k.toLowerCase()}`, label: SERVICE_LABELS[k], base: r3(x.gross), rate: null, amount: r3(x.tax), note: `${x.count} certificat${x.count > 1 ? 's' : ''} à déposer sur TEJ` })

  const p = input.payroll
  if (p && p.gross > 0) {
    lines.push({ key: 'irpp_salaires', label: 'Retenues sur salaires (IRPP)', base: r3(p.gross), rate: null, amount: r3(p.irpp) })
    if (p.css > 0) lines.push({ key: 'css', label: 'Contribution sociale de solidarité', base: null, rate: null, amount: r3(p.css) })
    if (input.profile.payrollTaxes) {
      lines.push({ key: 'tfp', label: 'Taxe de formation professionnelle (TFP)', base: r3(p.gross), rate: input.profile.tfpRate, amount: r3(p.gross * input.profile.tfpRate / 100) })
      lines.push({ key: 'foprolos', label: 'FOPROLOS', base: r3(p.gross), rate: input.profile.foprolosRate, amount: r3(p.gross * input.profile.foprolosRate / 100) })
    }
  }
  if (input.localTurnoverTTC !== null && input.localTurnoverTTC > 0 && input.profile.tclRate > 0) {
    lines.push({ key: 'tcl', label: 'Taxe sur les établissements (TCL)', base: r3(input.localTurnoverTTC), rate: input.profile.tclRate, amount: r3(input.localTurnoverTTC * input.profile.tclRate / 100) })
  }
  const total = r3(lines.reduce((s, l) => s + l.amount, 0))
  return { month: input.month, year: input.year, lines, total, nil: total === 0 && !(v && v.vatCredit > 0) }
}
