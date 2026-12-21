/**
 * Calendrier fiscal et social tunisien (exercice civil) selon le profil de l'entreprise :
 *  - déclaration mensuelle (TVA, retenues, TFP, FOPROLOS, TCL, timbre) : le 15 du mois suivant pour une personne
 *    physique, le 28 pour une société, le 20 pour une société adhérente à la télédéclaration ;
 *  - déclaration trimestrielle des salaires CNSS : le 15 du mois qui suit le trimestre ;
 *  - déclaration de l'employeur : le 30 avril ;
 *  - IS : le 25 mars (sociétés) ; acomptes provisionnels : le 28 juin, septembre et décembre (sociétés),
 *    le 25 (personnes physiques).
 * Une échéance qui tombe un samedi, un dimanche ou un jour férié à date fixe est reportée au jour ouvrable suivant.
 * Les fêtes religieuses (dates lunaires) ne sont pas connues à l'avance : l'agenda publié par la DGI fait foi.
 */
import type { DeclarationProfile } from './common'

export type DeadlineKind = 'monthly' | 'cnss' | 'employer' | 'is' | 'acompte' | 'amnesty'
export interface Deadline {
  key: string
  kind: DeadlineKind
  date: string
  legalDate: string
  title: string
  period: string
  /** Lien vers l'écran qui prépare la déclaration. */
  href: string
}

/** Jours fériés civils à date fixe (mois-jour). */
const FIXED_HOLIDAYS = new Set(['01-01', '03-20', '04-09', '05-01', '07-25', '08-13', '10-15', '12-17'])
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const isOff = (d: Date) => d.getDay() === 0 || d.getDay() === 6 || FIXED_HOLIDAYS.has(iso(d).slice(5))

/** Report au premier jour ouvrable. */
export function nextWorkingDay(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  while (isOff(r)) r.setDate(r.getDate() + 1)
  return r
}

function make(kind: DeadlineKind, legal: Date, title: string, period: string, key: string, href: string): Deadline {
  return { key, kind, legalDate: iso(legal), date: iso(nextWorkingDay(legal)), title, period, href }
}

/** Échéances de l'année civile `year` (les déclarations mensuelles de janvier portent sur décembre précédent). */
export function deadlinesForYear(year: number, p: Pick<DeclarationProfile, 'legalForm' | 'teledeclaration'>, opts: { employer?: boolean } = {}): Deadline[] {
  const out: Deadline[] = []
  const pm = p.legalForm === 'PM'
  const monthlyDay = pm ? (p.teledeclaration ? 20 : 28) : 15
  const employer = opts.employer !== false
  for (let m = 0; m < 12; m++) {
    const period = new Date(year, m - 1, 1)
    out.push(make('monthly', new Date(year, m, monthlyDay), 'Déclaration mensuelle (TVA, retenues, TFP, FOPROLOS, TCL)',
      `${MONTHS[period.getMonth()]} ${period.getFullYear()}`, `monthly:${period.getFullYear()}-${period.getMonth() + 1}`, '/declarations?tab=monthly'))
  }
  if (employer) {
    for (const [m, q, y] of [[0, 4, year - 1], [3, 1, year], [6, 2, year], [9, 3, year]] as const) {
      out.push(make('cnss', new Date(year, m, 15), 'Déclaration trimestrielle des salaires CNSS', `${q}e trimestre ${y}`, `cnss:${y}-Q${q}`, '/declarations?tab=cnss'))
    }
    out.push(make('employer', new Date(year, 3, 30), 'Déclaration de l\u2019employeur', `année ${year - 1}`, `employer:${year - 1}`, '/declarations?tab=employer'))
  }
  if (pm) out.push(make('is', new Date(year, 2, 25), 'Déclaration annuelle de l\u2019impôt sur les sociétés', `exercice ${year - 1}`, `is:${year - 1}`, '/accounting/statements'))
  for (const [m, i] of [[5, 1], [8, 2], [11, 3]] as const) {
    out.push(make('acompte', new Date(year, m, pm ? 28 : 25), `${i === 1 ? '1er' : `${i}e`} acompte provisionnel`, `exercice ${year}`, `acompte:${year}-${i}`, '/accounting/statements'))
  }
  // LF 2027 (loi n° 2026-22), art. 82 : abandon des pénalités sous conditions, échéances de l'année 2027
  if (year === 2027) {
    out.push(make('amnesty', new Date(2027, 5, 30), 'Amnistie fiscale : payer ou signer un échéancier pour les dettes fiscales (abandon des pénalités, LF 2027 art. 82)',
      'dettes prises en charge avant le 1er janvier 2027', 'amnesty:2027-debts', '/declarations?tab=monthly'))
    out.push(make('amnesty', new Date(2027, 8, 30), 'Amnistie fiscale : déposer sans pénalités les déclarations en retard échues avant le 31/10/2026 (LF 2027 art. 82)',
      'déclarations échues avant le 31 octobre 2026', 'amnesty:2027-late-returns', '/declarations?tab=monthly'))
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** Prochaines échéances à partir d'aujourd'hui, sur `days` jours. */
export function upcomingDeadlines(now: Date, p: Pick<DeclarationProfile, 'legalForm' | 'teledeclaration'>, opts: { employer?: boolean; days?: number } = {}) {
  const today = iso(now)
  const limit = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + (opts.days ?? 90)))
  return [...deadlinesForYear(now.getFullYear(), p, opts), ...deadlinesForYear(now.getFullYear() + 1, p, opts)]
    .filter(d => d.date >= today && d.date <= limit)
    .map(d => ({ ...d, daysLeft: Math.round((new Date(d.date + 'T12:00:00').getTime() - new Date(today + 'T12:00:00').getTime()) / 86_400_000) }))
}

/** Rappel dû aujourd'hui (7 jours avant, puis la veille et le jour même), ou null. */
export function reminderStage(daysLeft: number): 'J-7' | 'J-1' | 'J0' | null {
  if (daysLeft === 7) return 'J-7'
  if (daysLeft === 1) return 'J-1'
  if (daysLeft === 0) return 'J0'
  return null
}

/** Fichier iCalendar des échéances (une alarme 3 jours avant). */
export function deadlinesIcs(deadlines: Deadline[], companyName: string): string {
  const esc = (s: string) => s.replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const ev = deadlines.map(d => {
    const day = d.date.replace(/-/g, '')
    const next = new Date(d.date + 'T12:00:00'); next.setDate(next.getDate() + 1)
    return [
      'BEGIN:VEVENT', `UID:${d.key}@bellosuite`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${iso(next).replace(/-/g, '')}`,
      `SUMMARY:${esc(`${d.title} — ${d.period}`)}`, `DESCRIPTION:${esc(`${companyName} : échéance légale ${d.legalDate}`)}`,
      'BEGIN:VALARM', 'TRIGGER:-P3D', 'ACTION:DISPLAY', `DESCRIPTION:${esc(d.title)}`, 'END:VALARM', 'END:VEVENT',
    ].join('\r\n')
  })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BelloSuite//Calendrier fiscal//FR', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n'
}
