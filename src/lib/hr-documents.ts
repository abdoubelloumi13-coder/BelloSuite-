/**
 * Documents RH (fonctions pures) : attestation de travail, attestation de salaire, certificat de retenue
 * d'impôt annuel (IRPP + CSS), solde de tout compte ; libellés du bulletin de paie en français / arabe.
 *
 * Les textes des documents ne passent pas par messages/*.json : la langue du document est choisie
 * indépendamment de la langue de l'interface (un document arabe peut être imprimé depuis l'interface française).
 */
import { computePayslip, roundMillime, type PayrollParams } from '@/lib/payroll'
import { countAbsenceDays, PAYROLL_DAYS_PER_MONTH } from '@/lib/hr-attendance'

export type DocLang = 'fr' | 'ar'
export const DOCUMENT_TYPES = ['work', 'salary', 'withholding', 'settlement'] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

const n = (v: unknown) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

export const MONTH_NAMES: Record<DocLang, string[]> = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  ar: ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
}

/** Montant en dinars, 3 décimales (1 234,500). */
export function formatDt(v: unknown, lang: DocLang = 'fr'): string {
  const x = roundMillime(n(v))
  const [int, dec] = Math.abs(x).toFixed(3).split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'fr' ? '\u202f' : ' ')
  return `${x < 0 ? '-' : ''}${grouped},${dec}`
}

/** Date JJ/MM/AAAA (UTC). */
/** Date du jour à Tunis (jj/mm/aaaa) : « Fait à …, le … » ne doit pas suivre l'heure UTC du serveur. */
export function todayTunis(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(now)
  const get = (k: string) => parts.find(p => p.type === k)?.value ?? ''
  return `${get('day')}/${get('month')}/${get('year')}`
}

export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return '—'
  const x = new Date(d)
  if (Number.isNaN(x.getTime())) return '—'
  return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`
}

// ─── Agrégats ───────────────────────────────────────────────────────────

export interface DocPayslip {
  mois: number
  annee: number
  statut?: string | null
  salaireBase?: unknown
  brutGlobal: unknown
  cnssSalaire: unknown
  salaireImposable: unknown
  irpp: unknown
  css?: unknown
  netAPayer: unknown
}

export interface AnnualWithholding {
  year: number
  months: number
  gross: number
  cnss: number
  taxable: number
  irpp: number
  css: number
  totalWithheld: number
  net: number
  perMonth: Array<{ month: number; gross: number; taxable: number; irpp: number; css: number; net: number }>
}

/** Certificat de retenue : cumuls de l'année (bulletins annulés exclus). */
export function annualWithholding(payslips: DocPayslip[], year: number): AnnualWithholding {
  const rows = payslips.filter(p => p.annee === year && p.statut !== 'CANCELLED').sort((a, b) => a.mois - b.mois)
  const sum = (f: (p: DocPayslip) => unknown) => roundMillime(rows.reduce((s, p) => s + n(f(p)), 0))
  const irpp = sum(p => p.irpp)
  const css = sum(p => p.css)
  return {
    year,
    months: rows.length,
    gross: sum(p => p.brutGlobal),
    cnss: sum(p => p.cnssSalaire),
    taxable: sum(p => p.salaireImposable),
    irpp,
    css,
    totalWithheld: roundMillime(irpp + css),
    net: sum(p => p.netAPayer),
    perMonth: rows.map(p => ({ month: p.mois, gross: roundMillime(n(p.brutGlobal)), taxable: roundMillime(n(p.salaireImposable)), irpp: roundMillime(n(p.irpp)), css: roundMillime(n(p.css)), net: roundMillime(n(p.netAPayer)) })),
  }
}

/** Attestation de salaire : moyenne des N derniers bulletins (non annulés). */
export function salaryAttestation(payslips: DocPayslip[], lastN = 3) {
  const rows = payslips
    .filter(p => p.statut !== 'CANCELLED')
    .sort((a, b) => (b.annee - a.annee) || (b.mois - a.mois))
    .slice(0, Math.max(1, lastN))
  const count = rows.length
  const avg = (f: (p: DocPayslip) => unknown) => (count ? roundMillime(rows.reduce((s, p) => s + n(f(p)), 0) / count) : 0)
  return {
    count,
    averageGross: avg(p => p.brutGlobal),
    averageNet: avg(p => p.netAPayer),
    months: rows.map(p => ({ month: p.mois, year: p.annee, gross: roundMillime(n(p.brutGlobal)), net: roundMillime(n(p.netAPayer)) })).reverse(),
  }
}

// ─── Solde de tout compte ───────────────────────────────────────────────

export interface SettlementInput {
  baseSalary: number
  hireDate?: Date | string | null
  exitDate: Date | string
  /** Solde de congés non pris (jours ouvrables) ; négatif → 0 */
  leaveBalanceDays: number
  /** Indemnité de fin de contrat / licenciement saisie (hors CNSS et hors IRPP par défaut) */
  indemnity?: number
  indemnityTaxable?: boolean
  /** Reste dû des prêts et avances, retenu dans la limite du net */
  remainingLoans?: number
  isHeadOfFamily: boolean
  childrenCount: number
}

export interface SettlementResult {
  exitDate: string
  daysWorked: number
  proratedSalary: number
  leaveDays: number
  leaveCompensation: number
  indemnity: number
  gross: number
  cnss: number
  taxable: number
  irpp: number
  css: number
  loansWithheld: number
  loansNotWithheld: number
  net: number
}

/**
 * Solde de tout compte (estimation à faire valider) :
 *  - salaire du mois de sortie au prorata des jours ouvrables travaillés (hors dimanches, base 26 j) ;
 *  - indemnité compensatrice de congés non pris = jours × salaire / 26 (soumise CNSS et IRPP, non annualisée) ;
 *  - indemnité saisie (hors CNSS ; imposable si indiqué) ;
 *  - CNSS / IRPP / CSS par le moteur de paie, puis retenue du reste dû des prêts dans la limite du net.
 */
export function computeFinalSettlement(input: SettlementInput, params: PayrollParams): SettlementResult {
  const exit = new Date(input.exitDate)
  if (Number.isNaN(exit.getTime())) throw new Error('Date de sortie invalide')
  const base = Math.max(0, n(input.baseSalary))
  const monthStart = new Date(Date.UTC(exit.getUTCFullYear(), exit.getUTCMonth(), 1))
  const hire = input.hireDate ? new Date(input.hireDate) : null
  const from = hire && !Number.isNaN(hire.getTime()) && hire > monthStart ? hire : monthStart
  const daysWorked = Math.min(PAYROLL_DAYS_PER_MONTH, countAbsenceDays(from, exit)?.joursOuvrables ?? 0)
  const daily = base / PAYROLL_DAYS_PER_MONTH
  const proratedSalary = roundMillime(daily * daysWorked)
  const leaveDays = Math.max(0, roundMillime(n(input.leaveBalanceDays)))
  const leaveCompensation = roundMillime(daily * leaveDays)
  const indemnity = roundMillime(Math.max(0, n(input.indemnity)))

  const c = computePayslip({
    baseSalary: proratedSalary,
    isHeadOfFamily: input.isHeadOfFamily,
    childrenCount: input.childrenCount,
    extraBonuses: [
      { amount: leaveCompensation, taxable: true, cnss: true, exceptional: true },
      { amount: indemnity, taxable: !!input.indemnityTaxable, cnss: false, exceptional: true },
    ],
  }, params)
  const remaining = roundMillime(Math.max(0, n(input.remainingLoans)))
  const loansWithheld = roundMillime(Math.min(remaining, Math.max(0, c.netSalary)))
  return {
    exitDate: formatDate(exit),
    daysWorked,
    proratedSalary,
    leaveDays,
    leaveCompensation,
    indemnity,
    gross: c.grossSalary,
    cnss: c.cnssEmployee,
    taxable: c.taxableMonthly,
    irpp: c.irpp,
    css: c.css,
    loansWithheld,
    loansNotWithheld: roundMillime(remaining - loansWithheld),
    net: roundMillime(c.netSalary - loansWithheld),
  }
}

// ─── Textes des documents ───────────────────────────────────────────────

export interface DocParty {
  companyName: string
  matriculeFiscal?: string | null
  companyAddress?: string | null
  employeeName: string
  cin?: string | null
  cnssNumber?: string | null
  position?: string | null
  department?: string | null
  hireDate?: Date | string | null
  exitDate?: Date | string | null
}

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))

export const DOC_TEXT: Record<DocLang, Record<string, string>> = {
  fr: {
    work_title: 'Attestation de travail',
    work_body: 'Nous soussignés, {company}{mf}{address}, attestons que M./Mme {name}{cin} est employé(e) au sein de notre société depuis le {hire} en qualité de {position}{dept}.',
    work_body_exit: 'Nous soussignés, {company}{mf}{address}, attestons que M./Mme {name}{cin} a été employé(e) au sein de notre société du {hire} au {exit} en qualité de {position}{dept}.',
    salary_title: 'Attestation de salaire',
    salary_body: 'Nous soussignés, {company}{mf}{address}, attestons que M./Mme {name}{cin} employé(e) depuis le {hire} en qualité de {position}, perçoit un salaire de base mensuel brut de {base} DT. Sur ses {count} derniers bulletins de paie disponibles, sa rémunération brute moyenne est de {avgGross} DT et son salaire net moyen de {avgNet} DT.',
    withholding_title: "Certificat de retenue d'impôt sur le revenu — traitements et salaires — année {year}",
    withholding_body: "Nous soussignés, {company}{mf}{address}, certifions avoir retenu à la source, sur les traitements et salaires versés à M./Mme {name}{cin} au titre de l'année {year}, l'impôt sur le revenu (IRPP) et la contribution sociale de solidarité (CSS) détaillés ci-dessous.",
    settlement_title: 'Reçu pour solde de tout compte',
    settlement_body: "Je soussigné(e) M./Mme {name}{cin} reconnais avoir reçu de {company} la somme nette de {net} DT pour solde de tout compte, en paiement des salaires, accessoires et indemnités dus au titre de l'exécution et de la cessation de mon contrat de travail au {exit}, selon le détail ci-dessous.",
    closing: "La présente attestation est délivrée à l'intéressé(e), à sa demande, pour servir et valoir ce que de droit.",
    closing_settlement: 'Fait en deux exemplaires, dont un remis au salarié.',
    done_at: 'Fait à {city}, le {date}',
    employer_sign: "Cachet et signature de l'employeur",
    employee_sign: 'Signature du salarié (précédée de la mention « Lu et approuvé »)',
    mf: ', matricule fiscal {v}',
    address: ', sise {v}',
    cin: ', titulaire de la CIN n° {v},',
    dept: ', département {v}',
    month: 'Mois', gross: 'Salaire brut', cnss: 'Retenue CNSS', taxable: 'Revenu imposable', irpp: 'IRPP retenu', css: 'CSS retenue',
    net: 'Net', total: 'Total', total_withheld: 'Total des retenues (IRPP + CSS)',
    prorated: 'Salaire du mois au prorata ({days} jours ouvrables)', leave: 'Indemnité de congés non pris ({days} jours)',
    indemnity: 'Indemnité de fin de contrat', loans: 'Retenue prêts / avances restant dus', amount: 'Montant (DT)', label: 'Libellé',
    net_to_pay: 'Net à payer', loans_left: 'Reste dû non retenu : {v} DT',
    estimate: 'Montants calculés par BelloSuite à titre indicatif : à vérifier selon le contrat et la convention collective.',
    position_default: 'salarié(e)',
  },
  ar: {
    work_title: 'شهادة عمل',
    work_body: 'نشهد نحن الممضين أسفله، {company}{mf}{address}، أنّ السيد(ة) {name}{cin} يعمل لدى مؤسستنا منذ {hire} بصفة {position}{dept}.',
    work_body_exit: 'نشهد نحن الممضين أسفله، {company}{mf}{address}، أنّ السيد(ة) {name}{cin} اشتغل لدى مؤسستنا من {hire} إلى {exit} بصفة {position}{dept}.',
    salary_title: 'شهادة في الأجر',
    salary_body: 'نشهد نحن الممضين أسفله، {company}{mf}{address}، أنّ السيد(ة) {name}{cin} العامل(ة) لدينا منذ {hire} بصفة {position}، يتقاضى أجرًا أساسيًا شهريًا خامًا قدره {base} د.ت. وقد بلغ معدّل أجره الخام خلال آخر {count} بطاقات خلاص متوفرة {avgGross} د.ت ومعدّل أجره الصافي {avgNet} د.ت.',
    withholding_title: 'شهادة في الخصم من المورد بعنوان الضريبة على الدخل — أجور ومرتبات — سنة {year}',
    withholding_body: 'نشهد نحن الممضين أسفله، {company}{mf}{address}، أنّنا قمنا بالخصم من المورد على الأجور والمرتبات المدفوعة إلى السيد(ة) {name}{cin} بعنوان سنة {year}، بعنوان الضريبة على دخل الأشخاص الطبيعيين والمساهمة الاجتماعية التضامنية، المبالغ المفصّلة أسفله.',
    settlement_title: 'وصل تصفية كلّ حساب',
    settlement_body: 'أنا الممضي(ة) أسفله السيد(ة) {name}{cin} أُقرّ بأنّي تسلّمت من {company} مبلغًا صافيًا قدره {net} د.ت تصفيةً لكلّ حساب، خلاصًا للأجور والمنح والتعويضات المستحقّة بعنوان تنفيذ عقد شغلي وانتهائه بتاريخ {exit}، حسب التفصيل أسفله.',
    closing: 'سُلّمت هذه الشهادة للمعني(ة) بالأمر بطلب منه(ا) للإدلاء بها عند الاقتضاء.',
    closing_settlement: 'حُرّر في نظيرين، سُلّم أحدهما إلى الأجير.',
    done_at: 'حُرّر بـ{city} في {date}',
    employer_sign: 'ختم وإمضاء المؤجر',
    employee_sign: 'إمضاء الأجير (مسبوقًا بعبارة «قرأت ووافقت»)',
    mf: '، المعرّف الجبائي {v}',
    address: '، الكائن مقرّها بـ{v}',
    cin: '، صاحب(ة) بطاقة التعريف الوطنية عدد {v}،',
    dept: '، قسم {v}',
    month: 'الشهر', gross: 'الأجر الخام', cnss: 'مساهمة الضمان الاجتماعي', taxable: 'الدخل الخاضع للضريبة', irpp: 'الضريبة على الدخل المخصومة', css: 'المساهمة الاجتماعية التضامنية المخصومة',
    net: 'الصافي', total: 'المجموع', total_withheld: 'مجموع المبالغ المخصومة (الضريبة على الدخل + المساهمة التضامنية)',
    prorated: 'أجر الشهر بالتناسب ({days} يوم عمل)', leave: 'منحة تعويضية عن العطل غير المستهلكة ({days} يومًا)',
    indemnity: 'منحة نهاية العقد', loans: 'اقتطاع بقية القروض والتسبقات', amount: 'المبلغ (د.ت)', label: 'البيان',
    net_to_pay: 'الصافي للدفع', loans_left: 'المبلغ المتبقّي غير المقتطع: {v} د.ت',
    estimate: 'مبالغ محتسبة آليًا من قبل BelloSuite على سبيل الإرشاد: يتعيّن التثبّت منها حسب العقد والاتفاقية المشتركة.',
    position_default: 'أجير(ة)',
  },
}

/** Variables communes (avec les compléments facultatifs déjà formatés dans la langue). */
export function partyVars(p: DocParty, lang: DocLang): Record<string, string> {
  const T = DOC_TEXT[lang]
  const opt = (key: string, v?: string | null) => (v && v.trim() ? fill(T[key], { v: v.trim() }) : '')
  return {
    company: p.companyName,
    mf: opt('mf', p.matriculeFiscal),
    address: opt('address', p.companyAddress),
    name: p.employeeName,
    cin: opt('cin', p.cin),
    position: p.position?.trim() || T.position_default,
    dept: opt('dept', p.department),
    hire: formatDate(p.hireDate),
    exit: formatDate(p.exitDate),
  }
}

export function docText(lang: DocLang, key: string, vars: Record<string, string | number> = {}): string {
  return fill(DOC_TEXT[lang][key] ?? DOC_TEXT.fr[key] ?? key, vars)
}

// ─── Bulletin de paie : libellés français / arabe ───────────────────────

export const PAYSLIP_LABELS: Record<DocLang, Record<string, string>> = {
  fr: {
    title: 'Bulletin de paie', period: 'Période', employee: 'Salarié', number: 'Matricule', cin: 'CIN', cnss_no: 'N° CNSS',
    department: 'Département', position: 'Poste', hire_date: "Date d'embauche", days: 'Jours travaillés', reference: 'Référence',
    label: 'Libellé', base_col: 'Base', amount: 'Montant (DT)', earnings: 'Éléments de rémunération', deductions: 'Retenues',
    base_salary: 'Salaire de base', overtime: 'Heures supplémentaires', seniority: "Prime d'ancienneté", transport: 'Prime de transport',
    meal: 'Prime de panier', other_bonuses: 'Autres primes', thirteenth: '13e mois', absences: 'Retenue absences', delays: 'Retenue retards',
    gross: 'Salaire brut', cnss: 'CNSS salarié', taxable: 'Salaire imposable', irpp: 'IRPP', css: 'CSS (contribution sociale de solidarité)',
    advance: 'Avance sur salaire', loan: 'Remboursement de prêt', other_deductions: 'Autres retenues', net: 'Net à payer',
    employer_cnss: 'CNSS patronale', employer_cost: 'Coût employeur', not_taxable: 'non imposable', not_cnss: 'hors CNSS',
    employee_sign: 'Signature du salarié', employer_sign: "Cachet de l'employeur", mf: 'MF', payment: 'Mode de paiement',
    VIREMENT: 'Virement', CHEQUE: 'Chèque', ESPECE: 'Espèces',
  },
  ar: {
    title: 'بطاقة خلاص', period: 'الفترة', employee: 'الأجير', number: 'المعرّف', cin: 'بطاقة التعريف', cnss_no: 'رقم الضمان الاجتماعي',
    department: 'القسم', position: 'الخطة', hire_date: 'تاريخ الانتداب', days: 'أيام العمل', reference: 'المرجع',
    label: 'البيان', base_col: 'الأساس', amount: 'المبلغ (د.ت)', earnings: 'عناصر الأجر', deductions: 'الاقتطاعات',
    base_salary: 'الأجر الأساسي', overtime: 'الساعات الإضافية', seniority: 'منحة الأقدمية', transport: 'منحة النقل',
    meal: 'منحة الأكلة', other_bonuses: 'منح أخرى', thirteenth: 'الشهر الثالث عشر', absences: 'اقتطاع الغيابات', delays: 'اقتطاع التأخير',
    gross: 'الأجر الخام', cnss: 'مساهمة الأجير في الضمان الاجتماعي', taxable: 'الأجر الخاضع للضريبة', irpp: 'الضريبة على دخل الأشخاص الطبيعيين', css: 'المساهمة الاجتماعية التضامنية',
    advance: 'تسبقة على الأجر', loan: 'قسط قرض', other_deductions: 'اقتطاعات أخرى', net: 'الصافي للدفع',
    employer_cnss: 'مساهمة المؤجر في الضمان الاجتماعي', employer_cost: 'الكلفة الجملية للمؤجر', not_taxable: 'غير خاضعة للضريبة', not_cnss: 'غير خاضعة للضمان الاجتماعي',
    employee_sign: 'إمضاء الأجير', employer_sign: 'ختم المؤجر', mf: 'المعرّف الجبائي', payment: 'طريقة الخلاص',
    VIREMENT: 'تحويل بنكي', CHEQUE: 'صك', ESPECE: 'نقدًا',
  },
}
