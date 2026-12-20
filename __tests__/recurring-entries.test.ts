/** Écritures récurrentes : calcul des échéances (logique pure, src/lib/recurring-entries.ts). */
import {
  addMonthsClamped, dayKey, dueOccurrences, MAX_OCCURRENCES_PER_RUN, nextDueDate, occurrenceAt, occurrenceLabel,
  occurrencesUntil, recurringReference, utcDay,
} from '@/lib/recurring-entries'

const keys = (ds: Date[]) => ds.map(dayKey)

describe('dates UTC', () => {
  it('utcDay / dayKey ramènent au jour civil UTC', () => {
    expect(utcDay('2027-03-15T22:30:00Z').toISOString()).toBe('2027-03-15T00:00:00.000Z')
    expect(dayKey(new Date('2027-01-05T10:00:00Z'))).toBe('2027-01-05')
  })

  it('addMonthsClamped borne le jour d’ancrage à la fin du mois', () => {
    expect(dayKey(addMonthsClamped('2027-01-31', 1))).toBe('2027-02-28')
    expect(dayKey(addMonthsClamped('2028-01-31', 1))).toBe('2028-02-29')
    expect(dayKey(addMonthsClamped('2027-01-31', 3))).toBe('2027-04-30')
    expect(dayKey(addMonthsClamped('2027-11-15', 2))).toBe('2028-01-15')
  })
})

describe('occurrences', () => {
  it('ne dérive pas : début au 31 → 31/01, 28/02, 31/03', () => {
    expect(keys([0, 1, 2].map(k => occurrenceAt('2027-01-31', 'MONTHLY', k)))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
  })

  it('trimestriel et annuel', () => {
    expect(keys(occurrencesUntil('2027-01-01', 'QUARTERLY', { until: '2027-12-31' }))).toEqual(['2027-01-01', '2027-04-01', '2027-07-01', '2027-10-01'])
    expect(keys(occurrencesUntil('2026-06-30', 'YEARLY', { until: '2028-06-30' }))).toEqual(['2026-06-30', '2027-06-30', '2028-06-30'])
  })

  it('respecte la date de fin et le maximum', () => {
    expect(keys(occurrencesUntil('2027-01-10', 'MONTHLY', { until: '2027-12-31', end: '2027-03-10' }))).toEqual(['2027-01-10', '2027-02-10', '2027-03-10'])
    expect(occurrencesUntil('2000-01-01', 'MONTHLY', { until: '2027-01-01', max: 5 })).toHaveLength(5)
  })

  it('aucune échéance avant la date de début', () => {
    expect(occurrencesUntil('2027-05-01', 'MONTHLY', { until: '2027-04-30' })).toEqual([])
  })
})

describe('dueOccurrences (idempotence)', () => {
  const r = { startDate: '2027-01-15', frequency: 'MONTHLY' as const }

  it('renvoie les échéances ≤ asOf non encore générées', () => {
    expect(keys(dueOccurrences(r, '2027-04-14'))).toEqual(['2027-01-15', '2027-02-15', '2027-03-15'])
    expect(keys(dueOccurrences(r, '2027-04-15'))).toEqual(['2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15'])
    expect(keys(dueOccurrences(r, '2027-04-15', ['2027-01-15', '2027-03-15']))).toEqual(['2027-02-15', '2027-04-15'])
  })

  it('un second appel avec les échéances faites ne renvoie rien', () => {
    const first = keys(dueOccurrences(r, '2027-06-30'))
    expect(dueOccurrences(r, '2027-06-30', first)).toEqual([])
  })

  it('plafonne le nombre d’échéances par appel', () => {
    expect(dueOccurrences({ startDate: '2000-01-01', frequency: 'MONTHLY' }, '2027-01-01')).toHaveLength(MAX_OCCURRENCES_PER_RUN)
  })
})

describe('nextDueDate', () => {
  it('première échéance non générée, même passée', () => {
    expect(dayKey(nextDueDate({ startDate: '2027-01-15', frequency: 'MONTHLY' })!)).toBe('2027-01-15')
    expect(dayKey(nextDueDate({ startDate: '2027-01-15', frequency: 'MONTHLY' }, ['2027-01-15', '2027-02-15'])!)).toBe('2027-03-15')
  })

  it('null quand la récurrence est terminée', () => {
    expect(nextDueDate({ startDate: '2027-01-15', frequency: 'QUARTERLY', endDate: '2027-05-01' }, ['2027-01-15', '2027-04-15'])).toBeNull()
  })
})

describe('libellés', () => {
  it('occurrenceLabel selon la périodicité', () => {
    expect(occurrenceLabel('Loyer', 'MONTHLY', '2027-01-31')).toBe('Loyer — 01/2027')
    expect(occurrenceLabel('TCL', 'QUARTERLY', '2027-08-01')).toBe('TCL — T3 2027')
    expect(occurrenceLabel('Assurance', 'YEARLY', '2027-03-01')).toBe('Assurance — 2027')
  })

  it('recurringReference trace la récurrence et l’échéance', () => {
    expect(recurringReference('abcdef12-3456-7890', '2027-02-28')).toBe('REC:abcdef12:2027-02-28')
  })
})
