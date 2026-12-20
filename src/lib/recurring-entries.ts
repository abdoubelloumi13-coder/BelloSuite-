/**
 * Écritures récurrentes — calcul pur des échéances (UTC, jour civil).
 *
 * Les échéances sont toujours recalculées depuis la date de début (et non chaînées d'une échéance
 * à l'autre) : un début au 31 donne 31/01, 28/02 (ou 29), 31/03… sans dérive vers le 28.
 * La génération est idempotente : une échéance déjà générée (clé AAAA-MM-JJ) n'est jamais refaite.
 */
export const RECURRING_FREQUENCIES = ['MONTHLY', 'QUARTERLY', 'YEARLY'] as const
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number]

/** Nombre maximal d'échéances générées par récurrence et par appel (garde-fou). */
export const MAX_OCCURRENCES_PER_RUN = 120

export const monthsStep = (f: RecurringFrequency) => (f === 'MONTHLY' ? 1 : f === 'QUARTERLY' ? 3 : 12)

/** Minuit UTC du jour civil de `d`. */
export function utcDay(d: Date | string): Date {
  const x = new Date(d)
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()))
}

export const dayKey = (d: Date | string) => utcDay(d).toISOString().slice(0, 10)

/** `start` + n mois, jour d'ancrage borné à la fin du mois (31 → 28/29/30). */
export function addMonthsClamped(start: Date | string, n: number): Date {
  const s = utcDay(start)
  const anchor = s.getUTCDate()
  const y = s.getUTCFullYear()
  const m = s.getUTCMonth() + n
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(anchor, lastDay)))
}

/** k-ième échéance (k = 0 : la date de début). */
export const occurrenceAt = (start: Date | string, f: RecurringFrequency, k: number) => addMonthsClamped(start, k * monthsStep(f))

/**
 * Échéances comprises entre `start` et min(`end`, `until`), bornes incluses, au plus `max`.
 */
export function occurrencesUntil(
  start: Date | string,
  f: RecurringFrequency,
  opts: { end?: Date | string | null; until: Date | string; max?: number },
): Date[] {
  const limit = utcDay(opts.until)
  const end = opts.end ? utcDay(opts.end) : null
  const stop = end && end < limit ? end : limit
  const max = opts.max ?? 1000
  const out: Date[] = []
  for (let k = 0; out.length < max; k++) {
    const d = occurrenceAt(start, f, k)
    if (d > stop) break
    out.push(d)
  }
  return out
}

/** Échéances dues à `asOf` qui n'ont pas encore été générées (`done` : clés AAAA-MM-JJ). */
export function dueOccurrences(
  r: { startDate: Date | string; frequency: RecurringFrequency; endDate?: Date | string | null },
  asOf: Date | string,
  done: Iterable<string> = [],
  max = MAX_OCCURRENCES_PER_RUN,
): Date[] {
  const doneSet = new Set(done)
  return occurrencesUntil(r.startDate, r.frequency, { end: r.endDate, until: asOf, max: 5000 })
    .filter(d => !doneSet.has(dayKey(d)))
    .slice(0, max)
}

/**
 * Prochaine échéance à générer : la première échéance non générée (même passée),
 * ou null si la récurrence est terminée (date de fin dépassée).
 */
export function nextDueDate(
  r: { startDate: Date | string; frequency: RecurringFrequency; endDate?: Date | string | null },
  done: Iterable<string> = [],
): Date | null {
  const doneSet = new Set(done)
  const end = r.endDate ? utcDay(r.endDate) : null
  for (let k = 0; k < 5000; k++) {
    const d = occurrenceAt(r.startDate, r.frequency, k)
    if (end && d > end) return null
    if (!doneSet.has(dayKey(d))) return d
  }
  return null
}

/** Référence portée par l'écriture générée (traçabilité). */
export const recurringReference = (recurringId: string, due: Date | string) => `REC:${recurringId.slice(0, 8)}:${dayKey(due)}`

/** Libellé de l'écriture générée : « Loyer — 01/2027 » (mensuel), « T1 2027 » (trimestriel), « 2027 » (annuel). */
export function occurrenceLabel(base: string, f: RecurringFrequency, due: Date | string): string {
  const d = utcDay(due)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + 1
  const suffix = f === 'MONTHLY' ? `${String(m).padStart(2, '0')}/${y}` : f === 'QUARTERLY' ? `T${Math.floor((m - 1) / 3) + 1} ${y}` : `${y}`
  return `${base} — ${suffix}`
}
