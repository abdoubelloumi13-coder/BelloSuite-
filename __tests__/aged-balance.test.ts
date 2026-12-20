/** Balance âgée : tranches, regroupement par tiers, CSV (logique pure, src/lib/aged-balance.ts). */
import { agedBalanceToCsv, bucketFor, buildAgedBalance, daysLate, invoiceNumberFromPaymentEntry, type AgedDocInput } from '@/lib/aged-balance'

const doc = (p: Partial<AgedDocInput>): AgedDocInput => ({ partyId: 'c1', partyName: 'Alpha', number: 'F1', date: '2027-01-01', dueDate: null, amount: 100, ...p })

describe('tranches', () => {
  it('daysLate en jours civils', () => {
    expect(daysLate('2027-01-01', '2027-01-31T23:00:00Z')).toBe(30)
    expect(daysLate('2027-02-10', '2027-02-01')).toBe(-9)
  })

  it('bucketFor : bornes incluses', () => {
    expect([0, -5, 1, 30, 31, 60, 61, 90, 91, 400].map(bucketFor)).toEqual(
      ['notDue', 'notDue', 'd0_30', 'd0_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90plus', 'd90plus'],
    )
  })
})

describe('buildAgedBalance', () => {
  const asOf = '2027-04-30'
  const docs: AgedDocInput[] = [
    doc({ number: 'F1', dueDate: '2027-05-15', amount: 100 }), // non échu
    doc({ number: 'F2', dueDate: '2027-04-10', amount: 200.1234 }), // 20 j
    doc({ number: 'F3', date: '2027-01-01', dueDate: null, amount: 50 }), // sans échéance → date : 119 j
    doc({ partyId: 'c2', partyName: 'Beta', number: 'F4', dueDate: '2027-02-28', amount: 1000 }), // 61 j
    doc({ partyId: 'c2', partyName: 'Beta', number: 'AV1', dueDate: '2027-04-30', amount: -100 }), // avoir non imputé
    doc({ number: 'F5', amount: 0.0004 }), // ignoré
  ]
  const b = buildAgedBalance(docs, asOf)

  it('répartit par tranche et par tiers, trié par total décroissant', () => {
    expect(b.asOf).toBe('2027-04-30')
    expect(b.documentCount).toBe(5)
    expect(b.parties.map(p => p.partyName)).toEqual(['Beta', 'Alpha'])
    const alpha = b.parties[1]
    expect(alpha.buckets).toEqual({ notDue: 100, d0_30: 200.123, d31_60: 0, d61_90: 0, d90plus: 50 })
    expect(alpha.total).toBe(350.123)
    expect(b.parties[0].buckets).toMatchObject({ notDue: -100, d61_90: 1000 })
  })

  it('totaux cohérents avec la somme des tranches', () => {
    expect(b.totals.total).toBe(1250.123)
    expect(b.totals.buckets.d61_90).toBe(1000)
    const sum = Object.values(b.totals.buckets).reduce((s, v) => s + v, 0)
    expect(Math.round(sum * 1000) / 1000).toBe(b.totals.total)
  })

  it('documents triés par échéance avec retard et échéance effective', () => {
    const alpha = b.parties[1]
    expect(alpha.documents.map(d => d.number)).toEqual(['F3', 'F2', 'F1'])
    expect(alpha.documents[0]).toMatchObject({ dueDateEffective: '2027-01-01', daysLate: 119, bucket: 'd90plus' })
    expect(alpha.documents[2]).toMatchObject({ daysLate: 0, bucket: 'notDue' })
  })

  it('export CSV : en-tête, détail, sous-totaux, total, format Excel', () => {
    const csv = agedBalanceToCsv(b, { kind: 'clients' })
    expect(csv.startsWith('\uFEFFClient;Pièce;Date;Échéance;Jours de retard;Non échu;0-30 j;31-60 j;61-90 j;> 90 j;Total\r\n')).toBe(true)
    expect(csv).toContain('Alpha;F2;01/01/2027;10/04/2027;20;;200,123;;;;200,123')
    expect(csv).toContain('Alpha — total;;;;;100,000;200,123;0,000;0,000;50,000;350,123')
    expect(csv).toContain('TOTAL au 30/04/2027')
    const summary = agedBalanceToCsv(b, { kind: 'suppliers', detail: false })
    expect(summary.startsWith('\uFEFFFournisseur;')).toBe(true)
    expect(summary).not.toContain(';F2;')
    expect(summary).toContain('\r\nAlpha;')
  })
})

describe('invoiceNumberFromPaymentEntry', () => {
  const numbers = new Set(['FA-2027-001', 'FA-2027-002-2'])
  it('rattache PAY-<n°> et PAY-<n°>-k', () => {
    expect(invoiceNumberFromPaymentEntry('PAY-FA-2027-001', numbers)).toBe('FA-2027-001')
    expect(invoiceNumberFromPaymentEntry('PAY-FA-2027-001-3', numbers)).toBe('FA-2027-001')
    expect(invoiceNumberFromPaymentEntry('PAY-FA-2027-002-2', numbers)).toBe('FA-2027-002-2')
  })
  it('null hors règlement ou facture inconnue', () => {
    expect(invoiceNumberFromPaymentEntry('VT-2027-001', numbers)).toBeNull()
    expect(invoiceNumberFromPaymentEntry('PAY-FA-2027-999', numbers)).toBeNull()
  })
})
